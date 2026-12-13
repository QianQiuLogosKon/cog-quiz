/* 端到端测试：真的起一个 HTTP 服务 + 两个浏览器上下文（模拟两台设备），
   验证「注册 → 做题 → 同步 → 另一台设备登录 → 看到同一份进度」。
   用的是本机缓存的 Chromium，不需要装新东西。
   用法：node test-e2e.mjs */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';

const require = createRequire(import.meta.url);
const { chromium } = require('C:\\Users\\qq\\AppData\\Local\\npm-cache\\_npx\\e41f203b7505f1fb\\node_modules\\playwright-core');
const CHROME = 'C:\\Users\\qq\\AppData\\Local\\ms-playwright\\chromium-1223\\chrome-win64\\chrome.exe';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json', '.png': 'image/png' };

/* ---------------- 假的 Supabase：只实现 4 个 RPC ---------------- */
const accounts = new Map();
const tokenIndex = new Map();

function rpc(fn, body) {
  const fail = msg => { throw new Error(msg); };
  if (fn === 'quiz_signup') {
    const u = String(body.p_username || '').trim(), p = String(body.p_password || '');
    if (u.length < 2) fail('用户名只能用 2–20 个中文、字母、数字或下划线');
    if (p.length < 6) fail('密码长度要在 6–64 位之间');
    if (accounts.has(u.toLowerCase())) fail('用户名已被注册');
    const acc = { username: u, pass: p, token: crypto.randomUUID(), rev: 0, data: {}, updated_at: 0 };
    accounts.set(u.toLowerCase(), acc);
    tokenIndex.set(acc.token, acc);
    return { username: acc.username, token: acc.token, rev: 0, data: {} };
  }
  if (fn === 'quiz_login') {
    const acc = accounts.get(String(body.p_username || '').trim().toLowerCase());
    if (!acc || acc.pass !== body.p_password) {
      if (acc) acc.fails = (acc.fails || 0) + 1;
      // 和真 SQL 一致：登录失败正常返回 error，而不是抛异常（否则失败计数会被回滚）
      return { error: '用户名或密码不对' };
    }
    return { username: acc.username, token: acc.token, rev: acc.rev, data: acc.data };
  }
  const acc = tokenIndex.get(body.p_token);
  if (!acc) fail('登录已失效，请重新登录');
  if (fn === 'quiz_pull') return { username: acc.username, rev: acc.rev, data: acc.data };
  if (fn === 'quiz_push') {
    if (body.p_rev !== acc.rev) fail('进度版本冲突，需要先拉取最新进度');
    acc.rev += 1;
    acc.data = body.p_data;
    acc.updated_at = body.p_t;
    return { rev: acc.rev };
  }
  fail('未知函数');
}

const server = http.createServer((req, res) => {
  const cors = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': '*',
    'Access-Control-Allow-Methods': 'GET,POST,OPTIONS'
  };
  if (req.method === 'OPTIONS') { res.writeHead(204, cors); res.end(); return; }

  const url = new URL(req.url, 'http://127.0.0.1');

  if (url.pathname.startsWith('/rest/v1/rpc/')) {
    let raw = '';
    req.on('data', c => (raw += c));
    req.on('end', () => {
      const fn = url.pathname.split('/').pop();
      try {
        const out = rpc(fn, raw ? JSON.parse(raw) : {});
        res.writeHead(200, { ...cors, 'Content-Type': 'application/json' });
        res.end(JSON.stringify(out));
      } catch (e) {
        res.writeHead(400, { ...cors, 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ code: 'P0001', message: e.message }));
      }
    });
    return;
  }

  let file = url.pathname === '/' ? '/index.html' : url.pathname;
  const full = path.join(ROOT, decodeURIComponent(file));
  if (!full.startsWith(ROOT) || !fs.existsSync(full) || fs.statSync(full).isDirectory()) {
    res.writeHead(404); res.end('not found'); return;
  }
  let body = fs.readFileSync(full);
  if (file === '/index.html') {
    // 源码里已经填了真实 Supabase 地址，这里必须整段换掉，否则会连到真库
    body = body.toString('utf8')
      .replace(/const SYNC_URL='[^']*';/, `const SYNC_URL='http://127.0.0.1:${server.address().port}';`)
      .replace(/const SYNC_KEY='[^']*';/, "const SYNC_KEY='test-anon-key';");
  }
  res.writeHead(200, { ...cors, 'Content-Type': MIME[path.extname(full)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
  res.end(body);
});

function serve() {
  return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve(server.address().port)));
}

let pass = 0;
function ok(name) { pass++; console.log('  ok   ' + name); }

async function homeStats(page) {
  return page.evaluate(() => Array.from(document.querySelectorAll('.stats b')).map(b => b.textContent));
}

async function main() {
  const port = await serve();
  const base = `http://127.0.0.1:${port}/`;
  const browser = await chromium.launch({ executablePath: CHROME, headless: true, args: ['--no-sandbox'] });

  try {
    /* ---------- 设备 A ---------- */
    const a = await (await browser.newContext({ viewport: { width: 430, height: 900 } })).newPage();
    a.setDefaultTimeout(15000);
    await a.goto(base);
    await a.waitForSelector('button[data-acc="in"]');

    await a.click('button[data-acc="in"]');
    await a.fill('#acc-u', '小测');
    await a.fill('#acc-p', '123456');
    await a.click('button[data-acc="signup"]');
    await a.waitForFunction(() => document.querySelector('#app').innerText.includes('已同步到账号'));
    ok('设备 A 注册成功，进度已推到服务端');

    const tokenA = await a.evaluate(() => JSON.parse(localStorage.getItem('cogquiz-account')).token);
    assert.ok(tokenA);

    await a.click('button[data-go="seq"]');
    await a.waitForSelector('.opt');
    const question = await a.evaluate(() => document.querySelector('.q').textContent);
    await a.click('.opt');
    await a.waitForSelector('.fb');
    await a.click('button[data-q="home"]');
    await a.waitForFunction(() => {
      const b = document.querySelector('.stats b');
      return b && b.textContent === '1';
    });
    ok('设备 A 做了一道题，统计变成 1 题');

    await a.click('button[data-acc="sync"]');
    await a.waitForFunction(() => document.querySelector('#app').innerText.includes('已同步到账号'));
    const pushed = accounts.get('小测').data;
    assert.equal(Object.keys(pushed.st).length, 1, '服务端应该收到 1 条答题记录');
    ok('设备 A 的答题记录确认写进了服务端');

    const shotA = path.join(os.tmpdir(), 'cogquiz-e2e-a.png');
    await a.screenshot({ path: shotA, fullPage: true });

    /* ---------- 设备 B：全新浏览器，不共享 localStorage ---------- */
    const b = await (await browser.newContext({ viewport: { width: 430, height: 900 } })).newPage();
    b.setDefaultTimeout(15000);
    await b.goto(base);
    const before = await homeStats(b);
    assert.equal(before[0], '0', '新设备一开始应该是 0 题');
    ok('设备 B 初始进度为 0（确认没共用本地存储）');

    await b.click('button[data-acc="in"]');
    await b.fill('#acc-u', '小测');
    await b.fill('#acc-p', '123456');
    await b.click('button[data-acc="login"]');
    await b.waitForFunction(() => document.querySelector('#app').innerText.includes('已同步到账号'));
    await b.waitForFunction(() => {
      const el = document.querySelector('.stats b');
      return el && el.textContent === '1';
    });
    ok('设备 B 登录同一账号后，直接看到 A 做的 1 题');

    const shotB = path.join(os.tmpdir(), 'cogquiz-e2e-b.png');
    await b.screenshot({ path: shotB, fullPage: true });

    /* ---------- 密码错误 ---------- */
    const c = await (await browser.newContext()).newPage();
    c.setDefaultTimeout(15000);
    await c.goto(base);
    await c.click('button[data-acc="in"]');
    await c.fill('#acc-u', '小测');
    await c.fill('#acc-p', 'wrong-pass');
    await c.click('button[data-acc="login"]');
    await c.waitForFunction(() => document.querySelector('#acc-err').textContent.length > 0);
    const err = await c.textContent('#acc-err');
    assert.match(err, /密码不对/);
    ok('密码错误有提示，且不会登录');

    /* ---------- 游客进度：登录框要能看出本机已有记录 ---------- */
    const dctx = await browser.newContext();
    await dctx.addInitScript(() => {
      localStorage.setItem('cogquiz-v1', JSON.stringify({
        st: { '1j01': { n: 1, c: 1, k: 1 } },
        wrong: {}, es: {}, pos: {}, t: 1
      }));
    });
    const d = await dctx.newPage();
    d.setDefaultTimeout(15000);
    await d.goto(base);
    await d.click('button[data-acc="in"]');
    await d.waitForSelector('.modal');
    const hint = await d.textContent('.modal');
    assert.match(hint, /已经有 1 题记录/);
    assert.match(hint, /合并进账号/);
    ok('浏览器里有游客进度时，登录框会明说会合并');

    console.log(`\n${pass} 项通过`);
    console.log('截图：' + shotA);
    console.log('截图：' + shotB);
    console.log('题目样本：' + question.slice(0, 30));
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch(e => {
  console.error(e);
  process.exitCode = 1;
});
