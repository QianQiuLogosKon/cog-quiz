# 认知基础 刷题

《认知基础》期末复习用的刷题网页：判断、单选、不定项、填空，答完立即看解析；自动统计正确率，错题本里的题连续答对两次移出，蒙对或误触对的题也能手动加入错题本；有模拟考和简答背诵卡片。

打开：https://qianqiulogoskon.github.io/cog-quiz/

手机上用 Chrome / Edge 打开，菜单里选「添加到主屏幕」，之后可以从桌面打开、离线使用。

## 进度存在哪

默认只存在当前浏览器的 `localStorage`（key `cogquiz-v1`），换浏览器、换设备、清缓存就没了。

## 账号同步（可选，用户名 + 密码）

填上 Supabase 地址和 anon key 之后，可以用自取的用户名和密码登录，进度跟着账号走，换手机、换浏览器都能接着刷。不收邮箱、不收手机号。

1. 在 supabase.com 建一个免费项目；
2. 打开 SQL Editor，把 `supabase/schema.sql` 整段粘贴执行一次；
3. Project Settings → API 里复制 Project URL 和 Publishable key，填到 `index.html` 顶部的 `SYNC_URL` / `SYNC_KEY`（当前项目已填好：`fsdfxdllbephkcmnttlt`）；
4. 重新 `python build_single.py` 并部署。

账号体系是怎么做的：

- 服务端只有 `quiz_accounts` 一张表，对 anon 完全封闭（RLS 开启且无策略，权限也收回），前端只能调 4 个函数：注册、登录、拉取、推送。
- 密码用 bcrypt 哈希存在服务端，前端和浏览器都拿不到哈希；连续输错 8 次锁一分钟。
- 没有邮箱验证，所以密码忘了找不回来；用户名不区分大小写，2–20 个字，可以用中文。
- 推送带 `rev` 版本号，两台设备同时改不会互相覆盖：冲突时客户端会先拉最新进度合并，再重试。
- 合并规则：每题答题次数/答对次数取两边较大值，错题取较大值，背会记录取并集，顺序进度取较大值，筛选条件跟较新的那份。
- 预览：地址后面加 `?demo=1`，不连服务器也能体验登录、合并的效果（数据存在另一个 key 里，不会碰真实进度）。

## 改题、构建

题目在 `data/` 里，按章节分文件。改完跑：

```
python build_single.py
```

会在上一层目录生成 `认知基础刷题-单文件版.html`。

测试（不需要浏览器，也不需要服务器）：

```
node test-sync.mjs    # 合并规则、接口拼装、本地登录状态
node test-page.mjs    # 页面加载、账号卡片、拉取→合并→推送 全链路
node test-e2e.mjs     # 起假服务 + 两个浏览器上下文，模拟两台设备同步
node test-live.mjs    # 连真实 Supabase + 真浏览器（会建一个“同步测试”账号，跑完删掉）
```
