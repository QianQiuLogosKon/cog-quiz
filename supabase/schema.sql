-- ============================================================
-- 认知基础刷题 · 账号与进度同步（Supabase / PostgreSQL）
--
-- 用法：Supabase 控制台 → SQL Editor → New query → 整段粘贴执行一次。
--
-- 设计：账号只有「用户名 + 密码」，不收邮箱、不收手机号。
--   · 密码用 pgcrypto 的 bcrypt 哈希后存库，前端和浏览器都拿不到明文/哈希；
--   · quiz_accounts 表对 anon 完全不可见（RLS 开启且无策略 + 收回权限），
--     只能通过下面 4 个函数读写；
--   · 每次写入带 rev 版本号，两台设备同时改不会互相覆盖，客户端会拉取后合并再重试。
-- ============================================================

create extension if not exists pgcrypto with schema extensions;

create table if not exists public.quiz_accounts (
  id            uuid primary key default gen_random_uuid(),
  username      text not null,
  pass_hash     text not null,
  token         uuid not null default gen_random_uuid(),
  data          jsonb not null default '{}'::jsonb,
  rev           integer not null default 0,
  updated_at    bigint not null default 0,
  fails         integer not null default 0,
  locked_until  timestamptz,
  created_at    timestamptz not null default now(),
  synced_at     timestamptz not null default now(),
  constraint quiz_accounts_name_len check (char_length(username) between 2 and 20)
);

-- 用户名不区分大小写，且不能重名
create unique index if not exists quiz_accounts_name_key on public.quiz_accounts (lower(username));
create unique index if not exists quiz_accounts_token_key on public.quiz_accounts (token);


-- ---------------- 注册 ----------------
create or replace function public.quiz_signup(p_username text, p_password text)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_name text := btrim(coalesce(p_username, ''));
  v_row  public.quiz_accounts;
begin
  if v_name !~ '^[A-Za-z0-9_一-龥]{2,20}$' then
    raise exception '用户名只能用 2–20 个中文、字母、数字或下划线';
  end if;
  if char_length(coalesce(p_password, '')) < 6 or char_length(p_password) > 64 then
    raise exception '密码长度要在 6–64 位之间';
  end if;

  begin
    insert into public.quiz_accounts (username, pass_hash)
    values (v_name, extensions.crypt(p_password, extensions.gen_salt('bf', 10)))
    returning * into v_row;
  exception when unique_violation then
    raise exception '用户名已被注册';
  end;

  return jsonb_build_object(
    'username', v_row.username,
    'token', v_row.token,
    'rev', v_row.rev,
    'data', v_row.data,
    'updated_at', v_row.updated_at
  );
end;
$$;


-- ---------------- 登录 ----------------
create or replace function public.quiz_login(p_username text, p_password text)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_name text := btrim(coalesce(p_username, ''));
  v_row  public.quiz_accounts;
begin
  select * into v_row from public.quiz_accounts where lower(username) = lower(v_name);
  if not found then
    raise exception '用户名或密码不对';
  end if;

  if v_row.locked_until is not null and v_row.locked_until > now() then
    raise exception '尝试次数太多，请等一分钟再试';
  end if;

  if v_row.pass_hash is distinct from extensions.crypt(p_password, v_row.pass_hash) then
    -- 注意：这里不能用 raise exception，异常会把下面的失败计数一起回滚掉，
    -- 锁定就永远不生效。改成正常返回一个带 error 的对象，由前端识别。
    update public.quiz_accounts
       set fails = fails + 1,
           locked_until = case when fails + 1 >= 8
                               then now() + interval '60 seconds'
                               else locked_until end
     where id = v_row.id;
    return jsonb_build_object('error', '用户名或密码不对');
  end if;

  update public.quiz_accounts
     set fails = 0, locked_until = null
   where id = v_row.id;

  return jsonb_build_object(
    'username', v_row.username,
    'token', v_row.token,
    'rev', v_row.rev,
    'data', v_row.data,
    'updated_at', v_row.updated_at
  );
end;
$$;


-- ---------------- 拉取进度 ----------------
create or replace function public.quiz_pull(p_token uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_row public.quiz_accounts;
begin
  select * into v_row from public.quiz_accounts where token = p_token;
  if not found then
    raise exception '登录已失效，请重新登录';
  end if;
  return jsonb_build_object(
    'username', v_row.username,
    'rev', v_row.rev,
    'data', v_row.data,
    'updated_at', v_row.updated_at
  );
end;
$$;


-- ---------------- 写入进度（带版本号，防止覆盖另一台设备的记录） ----------------
create or replace function public.quiz_push(p_token uuid, p_data jsonb, p_t bigint, p_rev integer)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_row public.quiz_accounts;
  v_rev integer;
begin
  select * into v_row from public.quiz_accounts where token = p_token for update;
  if not found then
    raise exception '登录已失效，请重新登录';
  end if;

  if p_data is null or jsonb_typeof(p_data) <> 'object' then
    raise exception '进度数据格式不对';
  end if;
  if length(p_data::text) > 2 * 1024 * 1024 then
    raise exception '进度数据太大';
  end if;

  if p_rev is distinct from v_row.rev then
    raise exception '进度版本冲突，需要先拉取最新进度';
  end if;

  update public.quiz_accounts
     set data = p_data,
         rev = v_row.rev + 1,
         updated_at = greatest(coalesce(p_t, 0), v_row.updated_at),
         synced_at = now()
   where id = v_row.id
   returning rev into v_rev;

  return jsonb_build_object('rev', v_rev);
end;
$$;


-- ---------------- 权限：表对前端完全关闭，只开 4 个函数 ----------------
alter table public.quiz_accounts enable row level security;

revoke all on public.quiz_accounts from public;
revoke all on public.quiz_accounts from anon, authenticated;

revoke all on function public.quiz_signup(text, text) from public;
revoke all on function public.quiz_login(text, text) from public;
revoke all on function public.quiz_pull(uuid) from public;
revoke all on function public.quiz_push(uuid, jsonb, bigint, integer) from public;

grant execute on function public.quiz_signup(text, text) to anon;
grant execute on function public.quiz_login(text, text) to anon;
grant execute on function public.quiz_pull(uuid) to anon;
grant execute on function public.quiz_push(uuid, jsonb, bigint, integer) to anon;
