/* 不连服务器也能测：直接用 Node 跑 sync.js 里的合并和接口拼装逻辑。
   用法：node test-sync.mjs */
import fs from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';

const code = fs.readFileSync(new URL('./sync.js', import.meta.url), 'utf8');

function load(extra = {}) {
  const mem = new Map();
  const sandbox = {
    console,
    setTimeout,
    clearTimeout,
    localStorage: {
      getItem: k => (mem.has(k) ? mem.get(k) : null),
      setItem: (k, v) => mem.set(k, String(v)),
      removeItem: k => mem.delete(k)
    },
    ...extra
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(code, sandbox);
  return { Q: sandbox.QuizSync, mem };
}

let pass = 0;
function test(name, fn) {
  try {
    fn();
    pass++;
    console.log('  ok   ' + name);
  } catch (e) {
    console.error('  FAIL ' + name);
    console.error(e);
    process.exitCode = 1;
  }
}

const { Q } = load();

/* ---------- merge ---------- */
console.log('merge');

test('同一道题：答题次数取两边较大的，答对次数也取较大', () => {
  const local = { st: { a: { n: 1, c: 1, k: 1 } }, t: 100 };
  const remote = { st: { a: { n: 3, c: 2, k: 0 } }, t: 200 };
  const m = Q.merge(local, remote);
  assert.equal(m.st.a.n, 3);
  assert.equal(m.st.a.c, 2);
});

test('两台设备各刷不同的题：两边都保留', () => {
  const m = Q.merge(
    { st: { a: { n: 2, c: 2, k: 2 } }, t: 10 },
    { st: { b: { n: 1, c: 0, k: 0 } }, t: 20 }
  );
  assert.deepEqual(Object.keys(m.st).sort(), ['a', 'b']);
});

test('答对次数不会超过答题次数', () => {
  const m = Q.merge(
    { st: { a: { n: 2, c: 2, k: 2 } }, t: 10 },
    { st: { a: { n: 9, c: 1, k: 0 } }, t: 20 }
  );
  assert.ok(m.st.a.c <= m.st.a.n, JSON.stringify(m.st.a));
});

test('错题本取较大的错误次数，两边并集', () => {
  const m = Q.merge({ wrong: { a: 1 }, t: 1 }, { wrong: { a: 3, b: 1 }, t: 2 });
  assert.equal(m.wrong.a, 3);
  assert.equal(m.wrong.b, 1);
});

test('错题次数为 0 的条目不会写进合并结果', () => {
  const m = Q.merge({ wrong: { a: 0 }, t: 1 }, { wrong: {}, t: 2 });
  assert.equal(m.wrong.a, undefined);
});

test('一台设备移出的错题，不会被另一台设备的旧记录加回来', () => {
  const phone = { wrong: {}, wrongOff: { a: 500 }, t: 500 };            // 手机上 500 时刻移出
  const laptop = { wrong: { a: 2 }, wrongAt: { a: 100 }, t: 100 };       // 电脑上还留着 100 时刻加入的记录
  for (const m of [Q.merge(phone, laptop), Q.merge(laptop, phone)]) {
    assert.equal(m.wrong.a, undefined, JSON.stringify(m));
    assert.equal(m.wrongOff.a, 500);
  }
});

test('移出之后又重新加入：以最后一次加入为准，留在错题本', () => {
  const phone = { wrong: {}, wrongOff: { a: 500 }, t: 500 };
  const laptop = { wrong: { a: 1 }, wrongAt: { a: 900 }, t: 900 };
  for (const m of [Q.merge(phone, laptop), Q.merge(laptop, phone)]) {
    assert.equal(m.wrong.a, 1);
    assert.equal(m.wrongAt.a, 900);
    assert.equal(m.wrongOff.a, undefined);
  }
});

test('旧数据没有加入时间：没人移出就保留，有人移出就移出', () => {
  assert.equal(Q.merge({ wrong: { a: 1 }, t: 1 }, { t: 2 }).wrong.a, 1);
  assert.equal(Q.merge({ wrong: { a: 1 }, t: 1 }, { wrongOff: { a: 3 }, t: 3 }).wrong.a, undefined);
});

test('合并结果总带着 wrongAt / wrongOff，坏数据也不报错', () => {
  const m = Q.merge({ wrong: 'x', wrongAt: 5, wrongOff: null }, null);
  assert.deepEqual(Object.keys(m.wrongAt), []);
  assert.deepEqual(Object.keys(m.wrongOff), []);
});

test('简答“背会了”取并集', () => {
  const m = Q.merge({ es: { e1: 1 }, t: 1 }, { es: { e2: 1 }, t: 2 });
  assert.deepEqual(Object.keys(m.es).sort(), ['e1', 'e2']);
});

test('顺序刷题位置：每种筛选取较大值', () => {
  const m = Q.merge(
    { pos: { '1|judge|0': 5 }, t: 1 },
    { pos: { '1|judge|0': 9, '2|judge|0': 3 }, t: 2 }
  );
  assert.equal(m.pos['1|judge|0'], 9);
  assert.equal(m.pos['2|judge|0'], 3);
});

test('筛选条件和乱序开关跟随较新的那份', () => {
  const m = Q.merge(
    { f: { ch: [1], ty: ['judge'], past: true }, shuffle: false, t: 100 },
    { f: { ch: [2, 3], ty: ['single'], past: false }, shuffle: true, t: 200 }
  );
  assert.deepEqual(m.f.ch, [2, 3]);
  assert.deepEqual(m.f.ty, ['single']);
  assert.equal(m.f.past, false);
  assert.equal(m.shuffle, true);
});

test('时间戳取较大值', () => {
  assert.equal(Q.merge({ t: 5 }, { t: 42 }).t, 42);
});

test('网络来的空对象不会把本地进度清空', () => {
  const local = { st: { a: { n: 2, c: 1, k: 0 } }, wrong: { a: 1 }, es: { e: 1 }, t: 7 };
  const m = Q.merge(local, {});
  assert.equal(m.st.a.n, 2);
  assert.equal(m.wrong.a, 1);
  assert.equal(m.es.e, 1);
  assert.equal(m.t, 7);
});

test('不修改传入的两个对象', () => {
  const local = { st: { a: { n: 1, c: 1, k: 1 } }, wrong: { a: 1 }, t: 1 };
  const remote = { st: { a: { n: 5, c: 2, k: 0 } }, wrong: { b: 2 }, t: 2 };
  const before = JSON.stringify([local, remote]);
  Q.merge(local, remote);
  assert.equal(JSON.stringify([local, remote]), before);
});

test('垃圾数据不炸：传入 null / 字符串 / 缺字段', () => {
  assert.doesNotThrow(() => Q.merge(null, undefined));
  assert.doesNotThrow(() => Q.merge('x', 42));
  assert.deepEqual(Object.keys(Q.merge(null, null).st), []);
});

/* ---------- 接口 ---------- */
console.log('接口');

function fakeFetch(reply) {
  const calls = [];
  const fn = async (url, init) => {
    calls.push({ url, init });
    const r = typeof reply === 'function' ? reply(url, init) : reply;
    return { ok: r.ok !== false, status: r.status || 200, text: async () => JSON.stringify(r.body) };
  };
  fn.calls = calls;
  return fn;
}

test('没填地址或 key 就报错', () => {
  assert.throws(() => Q.createApi({}));
  assert.throws(() => Q.createApi({ url: 'https://x.supabase.co' }));
  assert.equal(Q.configured({ url: 'https://x', key: 'k' }), true);
  assert.equal(Q.configured({ url: '', key: 'k' }), false);
});

test('注册：打到 quiz_signup，带上 apikey 和 Bearer（JWT 型的老 key）', async () => {
  const f = fakeFetch({ body: { username: '小明', token: 'tk', rev: 0, data: {} } });
  const jwt = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJyb2xlIjoiYW5vbiJ9.x';
  const api = Q.createApi({ url: 'https://abc.supabase.co/', key: jwt }, f);
  const r = await api.signup('小明', 'secret1');
  assert.equal(f.calls[0].url, 'https://abc.supabase.co/rest/v1/rpc/quiz_signup');
  assert.equal(f.calls[0].init.headers.apikey, jwt);
  assert.equal(f.calls[0].init.headers.Authorization, 'Bearer ' + jwt);
  assert.deepEqual(JSON.parse(f.calls[0].init.body), { p_username: '小明', p_password: 'secret1' });
  assert.equal(r.token, 'tk');
});

test('新版 publishable key 只放 apikey，不塞进 Authorization', async () => {
  const f = fakeFetch({ body: { username: '小明', rev: 0, data: {} } });
  const api = Q.createApi({ url: 'https://abc.supabase.co', key: 'sb_publishable_abc123' }, f);
  await api.pull('tk');
  assert.equal(f.calls[0].init.headers.apikey, 'sb_publishable_abc123');
  assert.equal(f.calls[0].init.headers.Authorization, undefined);
});

test('地址末尾带了 /rest/v1/ 也能用（控制台复制出来就是这种）', async () => {
  const f = fakeFetch({ body: { rev: 1, data: {} } });
  const api = Q.createApi({ url: 'https://abc.supabase.co/rest/v1/', key: 'k' }, f);
  await api.pull('tk');
  assert.equal(f.calls[0].url, 'https://abc.supabase.co/rest/v1/rpc/quiz_pull');
});

test('推送：带上 data / t / rev', async () => {
  const f = fakeFetch({ body: { rev: 4 } });
  const api = Q.createApi({ url: 'https://abc.supabase.co', key: 'k' }, f);
  const r = await api.push('tk', { st: {} }, 123, 3);
  assert.equal(f.calls[0].url, 'https://abc.supabase.co/rest/v1/rpc/quiz_push');
  assert.deepEqual(JSON.parse(f.calls[0].init.body), { p_token: 'tk', p_data: { st: {} }, p_t: 123, p_rev: 3 });
  assert.equal(r.rev, 4);
});

test('keepalive 能透传给 fetch（关页面时补一次同步用）', async () => {
  const f = fakeFetch({ body: { rev: 1 } });
  const api = Q.createApi({ url: 'https://abc.supabase.co', key: 'k' }, f);
  await api.push('tk', {}, 1, 0, { keepalive: true });
  assert.equal(f.calls[0].init.keepalive, true);
});

test('服务端报错原样带出来，并标出版本冲突和登录失效', async () => {
  const conflict = fakeFetch({ ok: false, status: 400, body: { code: 'P0001', message: '进度版本冲突，需要先拉取最新进度' } });
  const api1 = Q.createApi({ url: 'https://a.supabase.co', key: 'k' }, conflict);
  await assert.rejects(() => api1.push('tk', {}, 1, 0), e => {
    assert.equal(e.conflict, true);
    assert.match(e.message, /版本冲突/);
    return true;
  });

  const expired = fakeFetch({ ok: false, status: 400, body: { code: 'P0001', message: '登录已失效，请重新登录' } });
  const api2 = Q.createApi({ url: 'https://a.supabase.co', key: 'k' }, expired);
  await assert.rejects(() => api2.pull('tk'), e => e.expired === true);
});

test('登录失败返回 200 + {error} 时也当作失败（服务端要保住失败计数）', async () => {
  const f = fakeFetch({ body: { error: '用户名或密码不对' } });
  const api = Q.createApi({ url: 'https://a.supabase.co', key: 'k' }, f);
  await assert.rejects(() => api.login('小明', 'wrong'), e => {
    assert.match(e.message, /密码不对/);
    assert.equal(e.auth, true);
    return true;
  });
});

test('非 JSON 的错误响应也能给出可读信息', async () => {
  const f = async () => ({ ok: false, status: 502, text: async () => '<html>bad gateway</html>' });
  const api = Q.createApi({ url: 'https://a.supabase.co', key: 'k' }, f);
  await assert.rejects(() => api.pull('tk'), e => /502/.test(e.message));
});

/* ---------- 本机登录状态 ---------- */
console.log('本机登录状态');

test('存、读、清', () => {
  const { Q: q2, mem } = load();
  assert.equal(q2.account.load(), null);
  q2.account.save({ u: '小明', token: 'tk', rev: 2 });
  assert.equal(mem.get('cogquiz-account'), JSON.stringify({ u: '小明', token: 'tk', rev: 2 }));
  const a = q2.account.load();
  assert.equal(a.u, '小明');
  assert.equal(a.rev, 2);
  q2.account.clear();
  assert.equal(q2.account.load(), null);
});

test('坏掉的本地数据当作没登录', () => {
  const { Q: q3, mem } = load();
  mem.set('cogquiz-account', '{oops');
  assert.equal(q3.account.load(), null);
  mem.set('cogquiz-account', JSON.stringify({ u: 'x' }));
  assert.equal(q3.account.load(), null);
  mem.set('cogquiz-account', JSON.stringify({ u: 'x', token: '', rev: 1 }));
  assert.equal(q3.account.load(), null);
});

test('演示模式：注册后能登录、能同步、版本冲突能识别', async () => {
  const { Q: q4 } = load();
  const api = q4.createDemoApi();
  const a = await api.signup('测试', '123456');
  assert.equal(a.username, '测试');
  await assert.rejects(() => api.signup('测试', '123456'), e => /已被注册/.test(e.message));
  const b = await api.login('测试', '123456');
  assert.equal(b.token, a.token);
  await assert.rejects(() => api.login('测试', 'wrong1'), e => /密码不对/.test(e.message));
  const p0 = await api.pull(b.token);
  assert.equal(p0.rev, 0);
  const w = await api.push(b.token, { t: 1 }, 1, 0);
  assert.equal(w.rev, 1);
  await assert.rejects(() => api.push(b.token, {}, 2, 0), e => e.conflict === true);
});

console.log(`\n${pass} 项通过` + (process.exitCode ? '，有失败' : ''));
