/* 真实环境测试：连你真正的 Supabase 项目，用真浏览器、真 CORS。
   会往库里写一个测试账号（同步测试），跑完记得用 SQL 删掉。
   用法：node test-live.mjs */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium } = require('C:\\Users\\qq\\AppData\\Local\\npm-cache\\_npx\\e41f203b7505f1fb\\node_modules\\playwright-core');
const CHROME = 'C:\\Users\\qq\\AppData\\Local\\ms-playwright\\chromium-1223\\chrome-win64\\chrome.exe';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json', '.png': 'image/png' };

const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1');
  const file = url.pathname === '/' ? '/index.html' : url.pathname;
  const full = path.join(ROOT, decodeURIComponent(file));
  if (!full.startsWith(ROOT) || !fs.existsSync(full) || fs.statSync(full).isDirectory()) {
    res.writeHead(404); res.end('not found'); return;
  }
  res.writeHead(200, {
    'Content-Type': MIME[path.extname(full)] || 'application/octet-stream',
    'Cache-Control': 'no-store'
  });
  res.end(fs.readFileSync(full));
});

const port = await new Promise(r => server.listen(0, '127.0.0.1', () => r(server.address().port)));
const base = `http://127.0.0.1:${port}/`;

const U = '同步测试', P = 'test123456';
const browser = await chromium.launch({ executablePath: CHROME, headless: true, args: ['--no-sandbox'] });
let pass = 0;
const ok = n => { pass++; console.log('  ok   ' + n); };

try {
  /* ---------- 设备 A ---------- */
  const ctxA = await browser.newContext({ viewport: { width: 430, height: 900 } });
  const a = await ctxA.newPage();
  a.setDefaultTimeout(30000);
  const errors = [];
  a.on('pageerror', e => errors.push(String(e)));

  await a.goto(base);
  await a.waitForSelector('button[data-acc="in"]');
  ok('页面加载后账号卡片是"未登录"（说明配置生效了）');

  await a.click('button[data-acc="in"]');
  await a.fill('#acc-u', U);
  await a.fill('#acc-p', P);
  await a.click('button[data-acc="login"]');
  await a.waitForFunction(() => document.querySelector('#app').innerText.includes('已同步到账号'), null, { timeout: 30000 });
  ok('真实 Supabase 登录成功（CORS、apikey、RPC 全通）');

  const statsAfterLogin = await a.evaluate(() => document.querySelector('.stats b').textContent);
  assert.ok(Number(statsAfterLogin) >= 1, '应该拉到之前 API 测试写进去的那道题');
  ok('拉到了账号里已有的进度：做过的题 ' + statsAfterLogin);

  const before = Number(statsAfterLogin);
  await a.click('button[data-go="undone"]');
  await a.waitForSelector('.opt');
  await a.click('.opt');
  await a.waitForSelector('.fb');
  await a.click('button[data-q="home"]');
  await a.waitForFunction(n => Number(document.querySelector('.stats b').textContent) === n, before + 1);
  ok('又做了一道题，统计 +1');

  await a.click('button[data-acc="sync"]');
  await a.waitForTimeout(2500);
  const shot = path.join(os.tmpdir(), 'cogquiz-live-a.png');
  await a.screenshot({ path: shot, fullPage: true });

  /* ---------- 设备 B：全新浏览器 ---------- */
  const b = await (await browser.newContext({ viewport: { width: 430, height: 900 } })).newPage();
  b.setDefaultTimeout(30000);
  await b.goto(base);
  await b.click('button[data-acc="in"]');
  await b.fill('#acc-u', U);
  await b.fill('#acc-p', P);
  await b.click('button[data-acc="login"]');
  await b.waitForFunction(n => Number(document.querySelector('.stats b').textContent) === n, before + 1, { timeout: 30000 });
  ok('另一台"设备"登录后直接看到 ' + (before + 1) + ' 题 —— 跨设备同步成立');

  const shotB = path.join(os.tmpdir(), 'cogquiz-live-b.png');
  await b.screenshot({ path: shotB, fullPage: true });

  assert.deepEqual(errors, [], '页面不应该有 JS 报错：' + errors.join('; '));
  ok('全程没有 JS 报错');

  console.log(`\n${pass} 项通过`);
  console.log('截图 A: ' + shot);
  console.log('截图 B: ' + shotB);
  console.log('清理测试账号的 SQL: delete from public.quiz_accounts where username = \'同步测试\';');
} finally {
  await browser.close();
  server.close();
}
