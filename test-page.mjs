/* 页面加载冒烟测试：用假的 DOM 把 index.html 里的脚本跑一遍，
   确认没有语法/引用错误，账号卡片在“未配置 / 已配置 / 已登录 / 演示模式”下都渲染正确。
   用法：node test-page.mjs */
import fs from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';

const here = new URL('.', import.meta.url);
const html = fs.readFileSync(new URL('./index.html', here), 'utf8');
// 源码里可能已经填了真实地址，所以两种变体都从当前源码派生，不假设它是空的
const configured = html;
const unconfigured = html
  .replace(/const SYNC_URL='[^']*';/, "const SYNC_URL='';")
  .replace(/const SYNC_KEY='[^']*';/, "const SYNC_KEY='';");

function extract(src) {
  const scripts = [];
  const re = /<script src="((?:data\/)?[^"/]+\.js)"><\/script>/g;
  let m;
  while ((m = re.exec(src))) scripts.push(m[1]);
  const inline = src.match(/<script>\n([\s\S]*?)\n<\/script>/);
  return { scripts, inline: inline ? inline[1] : '' };
}

function el() {
  return {
    innerHTML: '', className: '', value: '', dataset: {}, disabled: false,
    classList: { add() {}, remove() {}, contains() { return false; } },
    addEventListener() {}, removeEventListener() {}, appendChild() {}, remove() {},
    focus() {}, querySelector() { return null; }, querySelectorAll() { return []; },
    closest() { return null; }
  };
}

function json(o) {
  return { ok: true, status: 200, text: async () => JSON.stringify(o) };
}

function fakeFetch(calls) {
  return async (url, init) => {
    const fn = String(url).split('/rpc/')[1];
    const body = JSON.parse((init && init.body) || '{}');
    calls.push({ fn, body, init });
    if (fn === 'quiz_pull') return json({ username: '小明', rev: 1, data: { st: { a: { n: 2, c: 2, k: 2 } }, t: 5 } });
    if (fn === 'quiz_push') return json({ rev: 2 });
    if (fn === 'quiz_login') return json({ username: '小明', token: 'tk', rev: 1, data: {} });
    if (fn === 'quiz_signup') return json({ username: '小明', token: 'tk', rev: 0, data: {} });
    return json({});
  };
}

function boot(source, opts = {}) {
  const { scripts, inline } = extract(source);
  const app = el();
  const calls = [];
  const doc = {
    visibilityState: 'visible',
    body: el(),
    getElementById: id => (id === 'app' ? app : null),
    createElement: () => el(),
    addEventListener() {},
    querySelector() { return null; }
  };
  const mem = new Map();
  if (opts.account) mem.set('cogquiz-account', JSON.stringify(opts.account));
  if (opts.progress) mem.set('cogquiz-v1', JSON.stringify(opts.progress));
  const localStorage = {
    getItem(k) { return mem.has(k) ? mem.get(k) : null; },
    setItem(k, v) { mem.set(k, String(v)); },
    removeItem(k) { mem.delete(k); }
  };
  const sandbox = {
    console, setTimeout, clearTimeout, URLSearchParams, Date, JSON, Math, Promise,
    fetch: opts.fetch || fakeFetch(calls),
    document: doc,
    localStorage,
    location: { search: opts.search || '', protocol: 'http:', hostname: 'localhost' },
    navigator: {},
    matchMedia: () => ({ matches: false })
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  sandbox.window.addEventListener = () => {};
  vm.createContext(sandbox);

  for (const s of scripts) {
    const code = s === 'sync.js'
      ? fs.readFileSync(new URL('./sync.js', here), 'utf8')
      : fs.readFileSync(new URL('./' + s, here), 'utf8');
    vm.runInContext(code, sandbox, { filename: s });
  }
  vm.runInContext(inline, sandbox, { filename: 'index.html#inline' });
  return { app, sandbox, calls, mem };
}

let pass = 0;
async function test(name, fn) {
  try { await fn(); pass++; console.log('  ok   ' + name); }
  catch (e) { console.error('  FAIL ' + name); console.error(e); process.exitCode = 1; }
}

console.log('页面加载');

await test('未填同步配置：能正常跑，账号卡片提示“未开通”', () => {
  const { app } = boot(unconfigured);
  assert.match(app.innerHTML, /账号同步/);
  assert.match(app.innerHTML, /未开通/);
  assert.doesNotMatch(app.innerHTML, /undefined<\/b>/);
});

await test('首页原有内容没被破坏：统计、章节、错题本入口都在', () => {
  const { app } = boot(unconfigured);
  assert.match(app.innerHTML, /做过的题/);
  assert.match(app.innerHTML, /错题本/);
  assert.match(app.innerHTML, /简答背诵/);
  assert.match(app.innerHTML, /各章情况/);
});

await test('填了同步配置：显示登录入口', () => {
  const { app } = boot(configured);
  assert.match(app.innerHTML, /未登录/);
  assert.match(app.innerHTML, /登录 \/ 注册/);
});

await test('本机已有登录状态：显示用户名和“立即同步”，并真的去拉了进度', () => {
  const { app, calls } = boot(configured, { account: { u: '小明', token: 'tk', rev: 1 } });
  assert.match(app.innerHTML, /小明/);
  assert.match(app.innerHTML, /立即同步/);
  assert.ok(calls.some(c => c.fn === 'quiz_pull'), '应该调用了 quiz_pull');
});

await test('演示模式：不连服务器也能看到登录入口', () => {
  const { app } = boot(html, { search: '?demo=1' });
  assert.match(app.innerHTML, /演示/);
  assert.match(app.innerHTML, /登录 \/ 注册/);
});

await test('已登录设备：拉取云端进度 → 与本地合并 → 再推送合并结果', async () => {
  const local = {
    st: { a: { n: 1, c: 1, k: 1 }, b: { n: 1, c: 0, k: 0 } },
    wrong: { b: 1 },
    es: { e1: 1 },
    t: 100
  };
  const { calls, mem } = boot(configured, {
    account: { u: '小明', token: 'tk', rev: 1 },
    progress: local
  });
  await new Promise(r => setTimeout(r, 80));

  const pull = calls.find(c => c.fn === 'quiz_pull');
  assert.ok(pull, '应该先拉取');
  const push = calls.find(c => c.fn === 'quiz_push');
  assert.ok(push, '合并后应该推送');
  assert.equal(push.body.p_rev, 1);

  const data = push.body.p_data;
  assert.equal(data.st.a.n, 2, '远端 a 的 2 次和本地 1 次合并成 2 次');
  assert.equal(data.st.b.n, 1, '本地独有的 b 不能被云端空进度冲掉');
  assert.equal(data.wrong.b, 1, '本地错题要保留');
  assert.equal(data.es.e1, 1, '本地背会记录要保留');
  assert.equal(data.t, 100, '时间戳取两边较大值');

  const saved = JSON.parse(mem.get('cogquiz-account'));
  assert.equal(saved.rev, 2, '推送成功后版本号要更新，下次才不会冲突');
});

console.log(`\n${pass} 项通过` + (process.exitCode ? '，有失败' : ''));
