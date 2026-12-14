/* 认知刷题 · 进度合并 + 账号接口
 *
 * 不依赖任何第三方库：只用 fetch 调 Supabase 的 PostgREST RPC。
 * 服务端建表和函数见 supabase/schema.sql。
 * 账号是“用户名 + 密码”，不收邮箱、不收手机号，密码用 bcrypt 存在服务端，前端拿不到。
 */
(function (global) {
  'use strict';

  const ACCOUNT_KEY = 'cogquiz-account';

  /* ---------------- 小工具 ---------------- */

  function toNum(v) {
    const n = Number(v);
    return Number.isFinite(n) ? n : 0;
  }
  function isObj(v) {
    return !!v && typeof v === 'object' && !Array.isArray(v);
  }
  function storage() {
    try {
      if (typeof localStorage !== 'undefined') return localStorage;
    } catch (e) {}
    return null;
  }

  /* ---------------- 合并两份进度 ----------------
   * 两台设备各刷了一半再同步，不能整包覆盖，要按题合并：
   *   st    每题取两边较大的答题次数 / 答对次数，连对次数跟着次数多的那条走
   *   wrong 每题按「最后加入时间 wrongAt / 最后移出时间 wrongOff」谁晚听谁，留下的错题次数取较大值
   *   es    背会记录取并集
   *   pos   每种筛选刷到的位置取较大值
   *   f/shuffle 跟随较新的那一份
   *   t     取较大值
   * 不修改传入的两个对象。
   */
  function merge(local, remote) {
    const a = isObj(local) ? local : {};
    const b = isObj(remote) ? remote : {};
    const aNewer = toNum(a.t) >= toNum(b.t);
    const newer = aNewer ? a : b;
    const older = aNewer ? b : a;

    const st = {};
    const A = isObj(a.st) ? a.st : {};
    const B = isObj(b.st) ? b.st : {};
    Object.keys(A).concat(Object.keys(B)).forEach(function (id) {
      if (!id) return;
      const x = isObj(A[id]) ? A[id] : null;
      const y = isObj(B[id]) ? B[id] : null;
      if (!x && !y) return;
      const n = Math.max(toNum(x && x.n), toNum(y && y.n));
      const c = Math.min(n, Math.max(toNum(x && x.c), toNum(y && y.c)));
      const src = toNum(x && x.n) >= toNum(y && y.n) ? (x || y) : (y || x);
      st[id] = { n: n, c: c, k: toNum(src && src.k) };
    });

    // 错题本：每题比较「最后一次加入」和「最后一次移出」的时间，晚的那个说了算。
    // 这样一台设备移出的题，不会被另一台设备上的旧记录加回来。
    // 旧数据没有时间戳，当作很早以前加入的（时间 0），任何一次移出都比它新。
    const wrong = {}, wrongAt = {}, wrongOff = {};
    const WA = isObj(a.wrong) ? a.wrong : {};
    const WB = isObj(b.wrong) ? b.wrong : {};
    const TA = isObj(a.wrongAt) ? a.wrongAt : {};
    const TB = isObj(b.wrongAt) ? b.wrongAt : {};
    const OA = isObj(a.wrongOff) ? a.wrongOff : {};
    const OB = isObj(b.wrongOff) ? b.wrongOff : {};
    Object.keys(WA).concat(Object.keys(WB), Object.keys(OA), Object.keys(OB)).forEach(function (id) {
      if (!id || wrong[id] || wrongOff[id]) return;
      const inA = toNum(WA[id]) > 0, inB = toNum(WB[id]) > 0;
      const addT = Math.max(inA ? toNum(TA[id]) : 0, inB ? toNum(TB[id]) : 0);
      const offT = Math.max(toNum(OA[id]), toNum(OB[id]));
      if ((inA || inB) && (addT > offT || offT === 0)) {
        wrong[id] = Math.max(toNum(WA[id]), toNum(WB[id]));
        if (addT > 0) wrongAt[id] = addT;
      } else if (offT > 0) {
        wrongOff[id] = offT;
      }
    });

    const es = {};
    [a.es, b.es].forEach(function (m) {
      if (!isObj(m)) return;
      Object.keys(m).forEach(function (id) {
        if (id && m[id]) es[id] = 1;
      });
    });

    const pos = {};
    const PA = isObj(a.pos) ? a.pos : {};
    const PB = isObj(b.pos) ? b.pos : {};
    Object.keys(PA).concat(Object.keys(PB)).forEach(function (k) {
      if (!k) return;
      pos[k] = Math.max(toNum(PA[k]), toNum(PB[k]));
    });

    function pickFilter(first, second) {
      const list = [first, second];
      for (let i = 0; i < list.length; i++) {
        const s = list[i];
        if (isObj(s) && isObj(s.f) && Array.isArray(s.f.ch) && Array.isArray(s.f.ty)) {
          return { ch: s.f.ch.slice(), ty: s.f.ty.slice(), past: !!s.f.past };
        }
      }
      return { ch: [], ty: [], past: false };
    }

    const shuffle = newer.shuffle !== undefined ? !!newer.shuffle : !!older.shuffle;

    return {
      st: st,
      wrong: wrong,
      wrongAt: wrongAt,
      wrongOff: wrongOff,
      es: es,
      pos: pos,
      f: pickFilter(newer, older),
      shuffle: shuffle,
      t: Math.max(toNum(a.t), toNum(b.t))
    };
  }

  /* ---------------- 后端接口（Supabase RPC） ---------------- */

  function createApi(cfg, fetchImpl) {
    if (!cfg || !cfg.url || !cfg.key) throw new Error('同步服务地址或 key 没填');
    const f = fetchImpl || (typeof fetch !== 'undefined' ? fetch.bind(global) : null);
    if (!f) throw new Error('当前环境不支持 fetch');

    const base = String(cfg.url).replace(/\/+$/, '').replace(/\/rest\/v1$/, '');
    const headers = { apikey: cfg.key, 'Content-Type': 'application/json' };
    // 老的 anon key 是 JWT（eyJ 开头），Supabase 的网关还要在 Authorization 里再带一次；
    // 新的 publishable key（sb_publishable_…）不是 JWT，放 apikey 就够了，
    // 再塞进 Authorization 反而会被当成坏 JWT 拒掉。
    if (/^eyJ/.test(String(cfg.key))) headers.Authorization = 'Bearer ' + cfg.key;

    async function rpc(fn, body, opts) {
      const res = await f(base + '/rest/v1/rpc/' + fn, Object.assign({
        method: 'POST',
        headers: headers,
        body: JSON.stringify(body || {})
      }, opts || {}));

      const text = await res.text();
      let data = null;
      if (text) {
        try { data = JSON.parse(text); } catch (e) { data = null; }
      }
      if (!res.ok) {
        const msg = (data && (data.message || data.hint || data.error_description)) ||
          ('同步服务返回 ' + res.status);
        const err = new Error(msg);
        err.status = res.status;
        err.code = data && data.code;
        err.conflict = /版本冲突/.test(msg);
        err.expired = /登录已失效/.test(msg);
        throw err;
      }
      return data;
    }

    function check(r) {
      // 登录失败是正常返回（这样才能把“失败次数+1”落库），这里统一转成异常
      if (r && r.error) {
        const err = new Error(r.error);
        err.auth = true;
        throw err;
      }
      return r;
    }

    return {
      signup: function (u, p) { return rpc('quiz_signup', { p_username: u, p_password: p }); },
      login: function (u, p) {
        return rpc('quiz_login', { p_username: u, p_password: p }).then(check);
      },
      pull: function (token) { return rpc('quiz_pull', { p_token: token }); },
      push: function (token, data, t, rev, opts) {
        return rpc('quiz_push', { p_token: token, p_data: data, p_t: t, p_rev: rev }, opts);
      }
    };
  }

  /* ---------------- 演示模式：不连服务器，只在内存/本地模拟 ----------------
   * 地址后面加 ?demo=1 打开，用来预览登录和同步的样子。
   * 数据存在单独的 localStorage 里，不会碰真实账号和真实进度。
   */
  function createDemoApi() {
    const KEY = 'cogquiz-demo';
    const s = storage();
    function read() {
      try { return JSON.parse((s && s.getItem(KEY)) || '{}') || {}; } catch (e) { return {}; }
    }
    function write(v) {
      try { s && s.setItem(KEY, JSON.stringify(v)); } catch (e) {}
    }
    function delay(v) {
      return new Promise(function (ok) { setTimeout(function () { ok(v); }, 260); });
    }
    function fail(msg) {
      const e = new Error(msg);
      e.conflict = /版本冲突/.test(msg);
      e.expired = /登录已失效/.test(msg);
      return Promise.reject(e);
    }

    return {
      signup: function (u, p) {
        const db = read();
        const k = String(u).toLowerCase();
        if (db[k]) return fail('用户名已被注册');
        db[k] = { username: u, pass: p, token: 'demo-' + k, rev: 0, data: {}, at: 0 };
        write(db);
        return delay({ username: u, token: 'demo-' + k, rev: 0, data: {} });
      },
      login: function (u, p) {
        const db = read();
        const r = db[String(u).toLowerCase()];
        if (!r || r.pass !== p) return fail('用户名或密码不对');
        return delay({ username: r.username, token: r.token, rev: r.rev, data: r.data });
      },
      pull: function (token) {
        const db = read();
        const r = Object.keys(db).map(function (k) { return db[k]; })
          .filter(function (x) { return x.token === token; })[0];
        if (!r) return fail('登录已失效，请重新登录');
        return delay({ username: r.username, rev: r.rev, data: r.data, updated_at: r.at });
      },
      push: function (token, data, t, rev) {
        const db = read();
        const k = Object.keys(db).filter(function (x) { return db[x].token === token; })[0];
        if (!k) return fail('登录已失效，请重新登录');
        if (db[k].rev !== rev) return fail('进度版本冲突');
        db[k].rev += 1;
        db[k].data = data;
        db[k].at = t || Date.now();
        write(db);
        return delay({ rev: db[k].rev });
      }
    };
  }

  /* ---------------- 本机记住登录状态 ---------------- */

  const account = {
    load: function (key) {
      const s = storage();
      if (!s) return null;
      try {
        const v = JSON.parse(s.getItem(key || ACCOUNT_KEY) || 'null');
        if (!v || typeof v.u !== 'string' || typeof v.token !== 'string' || !v.token) return null;
        return { u: v.u, token: v.token, rev: toNum(v.rev), at: toNum(v.at) };
      } catch (e) {
        return null;
      }
    },
    save: function (a, key) {
      const s = storage();
      if (!s) return;
      try { s.setItem(key || ACCOUNT_KEY, JSON.stringify(a)); } catch (e) {}
    },
    clear: function (key) {
      const s = storage();
      if (!s) return;
      try { s.removeItem(key || ACCOUNT_KEY); } catch (e) {}
    }
  };

  function configured(cfg) {
    return !!(cfg && cfg.url && cfg.key);
  }

  global.QuizSync = {
    merge: merge,
    createApi: createApi,
    createDemoApi: createDemoApi,
    account: account,
    configured: configured
  };
})(typeof window !== 'undefined' ? window : globalThis);
