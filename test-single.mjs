/* 验证单文件版：不依赖任何外部 js，双击/直接打开也能正常刷题。
   用法：node test-single.mjs */
import path from 'node:path';
import assert from 'node:assert/strict';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium } = require('C:\\Users\\qq\\AppData\\Local\\npm-cache\\_npx\\e41f203b7505f1fb\\node_modules\\playwright-core');
const CHROME = 'C:\\Users\\qq\\AppData\\Local\\ms-playwright\\chromium-1223\\chrome-win64\\chrome.exe';

const here = path.dirname(fileURLToPath(import.meta.url));
const file = path.join(here, '..', '认知基础刷题-单文件版.html');

const browser = await chromium.launch({ executablePath: CHROME, headless: true, args: ['--no-sandbox'] });
let pass = 0;
const ok = n => { pass++; console.log('  ok   ' + n); };

try {
  const page = await (await browser.newContext({ viewport: { width: 430, height: 900 } })).newPage();
  page.setDefaultTimeout(15000);
  const errors = [];
  page.on('pageerror', e => errors.push(String(e)));

  await page.goto(pathToFileURL(file).href);
  await page.waitForSelector('button[data-go="seq"]');

  const text = await page.textContent('#app');
  assert.match(text, /认知基础 刷题/);
  assert.match(text, /各章情况/);
  assert.equal(errors.length, 0, '页面不应该有 JS 报错：' + errors.join('; '));
  ok('单文件版能独立打开，首页正常');

  await page.click('button[data-go="seq"]');
  await page.waitForSelector('.opt');
  await page.click('.opt');
  await page.waitForSelector('.fb');
  const fb = await page.textContent('.fb');
  assert.match(fb, /正确答案/);
  ok('题目和解析确实被内联进去了，作答有反馈');

  await page.click('button[data-q="home"]');
  await page.waitForFunction(() => document.querySelector('.stats b').textContent === '1');
  ok('答题统计正常');

  assert.equal(await page.locator('script[src]').count(), 0);
  ok('没有任何外部 <script src> 依赖');

  console.log(`\n${pass} 项通过`);
} finally {
  await browser.close();
}
