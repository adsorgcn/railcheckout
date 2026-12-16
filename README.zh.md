# RailCheckout

![RailCheckout: three payment rails on one Cloudflare Worker](https://raw.githubusercontent.com/adsorgcn/railcheckout/main/site/public/og.png)

**三条全球收款轨道，装进一个零依赖 Cloudflare Worker。不要自己研究部署，直接对你的 AI 说一句话，它替你把整套收银台发到你自己的 Cloudflare 账号上。**

[![npm version](https://img.shields.io/npm/v/railcheckout?color=10b981&label=npm%20railcheckout%201.1.0)](https://www.npmjs.com/package/railcheckout)
[![License: MIT](https://img.shields.io/badge/License-MIT-0ea5e9.svg)](LICENSE)
[![Runtime: Cloudflare Workers + D1 + R2](https://img.shields.io/badge/Runtime-Cloudflare%20Workers%20%2B%20D1-f59e0b)](https://railcheckout.com)

[官网](https://railcheckout.com) · [智能体接入页](https://adsorgcn.github.io/railcheckout/) · [npm](https://www.npmjs.com/package/railcheckout) · [English](README.md)

```text
接收款：给我的网站加上收款，软件买断 29 刀
```

不用手敲建库命令、不用自己转支付宝密钥格式、更不用去 Cloudflare 网页后台找防火墙菜单放行回调。你的 AI 智能体会自己读取随包携带的 `::ILANG::v5.0` 工程书，调用 Cloudflare 官方 [`cf` CLI](https://developers.cloudflare.com/cf/)（或 Wrangler）自动建好 D1 数据库（`rc_orders`）、R2 存储桶与 `/hooks/*` 回调免拦规则，配好 `SITE_BASE`、`CARD_SKU_MAP`、`ALIPAY_APP_ID` 或 `USDT_TRON_ADDRESS` / `USDT_TON_ADDRESS`，把收银入口（`src/embed.js` `attachRailCheckout`）接回你的前端网站（自动识别并回填 [`templatecopy`](https://templatecopy.com) 的 `src/site.config.ts`），并实测验通 `/api/file/<id>` 未付款 `403` 拦截。

## 三条收款轨道自由组合（最坏情况当天也能开张收钱）

三条道可全开，也可只开任意一条。就算你既没有海外公司开 Stripe，也没有营业执照签企业接口，**第 3 轨只要填一个自己的钱包地址，零服务器也能当天收全球的钱并自动发货**。

| 收款轨道 | 币种与适用场景 | 边缘运行机制 | 内置防坑与安全闸门 |
| :--- | :--- | :--- | :--- |
| **第 1 轨 · 海外美元卡** | `USD` 走 [Creem](https://www.creem.io)（全球税务代缴 MoR，个人护照可申） | 零 SDK 直连 REST + 恒定时间 `HMAC-SHA256`（自动兼容 `whsec_` 前缀） | 显式锁死 `test`/`live` 防误扣、退款早于成交乱序保护、`dispute.created` 信用卡拒付自动冻单 |
| **第 2 轨 · 国内支付宝** | `CNY` 走 [支付宝开放平台](https://open.alipay.com)（电脑 `PCWEB` 扫码 + 手机 `WAP`） | 纯 WebCrypto `RSASSA-PKCS1-v1_5`（自动把原生非 Java `PKCS#1` 私钥封装为 `PKCS#8`） | 无状态 HMAC 预下单票据防机器人刷爆 D1、桌面端透传买家 IP 降异地扫码风控、`TRADE_CLOSED` 退款自动吊销权限 |
| **第 3 轨 · 免审自托管 U** | `USDT` / `USDC`（零服务器波场 `TRC-20` + 电报 `TON` 双链直连，或外接 [`BEpusdt`](https://github.com/v03413/bepusdt) 11 链） | 零服务器直查波场与 TON 链上确认 + 原生内联 SVG 二维码收银页，或标准 `BEpusdt` MD5 签名网关 | 30 分钟唯一小数尾数锁（`29.00`、`29.01`）、原子精度前缀截断匹配、后台定时兜底扫链、死锁 `status === 2` 防等待心跳误发货 |

三条轨道共用同一套交付底座：**未付款严格 `403` 拦截的 R2 文件直传下载**、**SaaS / 网页应用权益核验接口**、**按商品严格隔离的免注册单号/链上哈希自助找回**（买低价品绝无法串单解锁高价品），以及 **零元私密赠品链接生成接口**。你只需报一个基准价（美元或人民币），内核自动 1:1 映射 USDT 并按汇率折算另一法币。

## Worker 对外的接口

下面每一条都由 `starter/src/app.mjs` 提供。所有支付平台的回调都收在 `/hooks/` 前缀下，WAF 放行只要一条规则（`starts_with(http.request.uri.path, "/hooks/")`）。

| 方法与路径 | 作用 |
| :--- | :--- |
| `GET /health` | 报告哪些轨道已配置（`card`、`alipay`、`usdt`） |
| `GET /api/quote/<sku>` | 一件商品的实时报价，美元、人民币、USDT 由一个基准价推出 |
| `POST /api/checkout` | 在一条轨道上开单。请求体 `sku`、`rail`（`card`、`alipay` 或 `usdt`），可选 `orderId`、`key`、`chain` |
| `POST /hooks/card` | Creem 回调：`checkout.completed`、`refund.created`、`dispute.created` |
| `GET /card/done` | 卡付款后的回跳页（`o`、`k`） |
| `GET /alipay/confirm/<id>` | 已签名的支付宝表单，电脑 `PCWEB` 或手机 `WAP`（`s` 为预下单票据） |
| `POST /hooks/alipay` | 支付宝异步通知：`TRADE_SUCCESS`、`TRADE_FINISHED`、`TRADE_CLOSED` |
| `GET /alipay/done` | 支付宝付款后的回跳页（`o`、`k`） |
| `GET /usdt/cashier/<id>` | 自托管 USDT 收银页，内联 SVG 二维码（`k`） |
| `POST /usdt/switch/<id>` | 待付 USDT 订单在波场与 TON 之间切换（`key`、`chain`） |
| `POST /usdt/poll/<id>` | 查链上有没有已确认的转账（`k`） |
| `POST /hooks/usdt` | BEpusdt 网关回调，只认签名的 `status 2` |
| `GET /usdt/done` | USDT 付款后的回跳页（`o`、`k`） |
| `GET /api/file/<id>` | 未付款 403 拦截的 R2 下载（`k`） |
| `GET /api/unlock` | 权益类商品的解锁核验（`o`、`k`、`sku`） |
| `POST /api/restore` | 凭单号、交易号或链上哈希在同一商品内自助找回。请求体 `sku`、`ref` |
| `POST /admin/gift` | 开一张零元已付订单并返回访问地址。Bearer `ADMIN_BEARER`。请求体 `sku` |
| `GET /admin/ledger` | 按商品、轨道、币种、状态分组的账本。Bearer `ADMIN_BEARER` |

## 配置

普通变量写在 `wrangler.jsonc` 和 `cloudflare.config.ts` 里。密钥在你自己的终端用 `cf secret put` 或 `npx wrangler@4 secret put` 录入，不进文件也不进聊天。配了哪条轨道哪条才开。

| 范围 | 变量 | 密钥 |
| :--- | :--- | :--- |
| Worker | `SITE_BASE`、`ORIGIN_ALLOWLIST`、`USD_CNY_RATE`（缺省 7.2） | `SIGNING_SECRET`、`ADMIN_BEARER` |
| 第 1 轨 · Creem | `CARD_MODE`（`test` 或 `live`）、`CARD_SKU_MAP`（SKU 对 `prod_...` 的 JSON） | `CARD_API_KEY`、`CARD_WEBHOOK_SECRET` |
| 第 2 轨 · 支付宝 | `ALIPAY_APP_ID`、`ALIPAY_GATEWAY_URL`、`ALIPAY_CALLBACK_URL`，可选 `ALIPAY_SELLER_ID` | `ALIPAY_MERCHANT_PRIVATE_KEY`、`ALIPAY_PLATFORM_PUBLIC_KEY` |
| 第 3 轨 · USDT | `USDT_TRON_ADDRESS`、`USDT_TON_ADDRESS`、`BEPUSDT_URL`、`BEPUSDT_CURRENCIES` | `TRONGRID_API_KEY`、`TONCENTER_API_KEY`、`BEPUSDT_TOKEN` |
| 提醒（可选） | | `TELEGRAM_BOT_TOKEN`、`TELEGRAM_CHAT_ID` |

绑定：`DB`（D1 数据库 `railcheckout-db`，建表语句在 `starter/schema.sql`）与 `FILES`（R2 存储桶 `railcheckout-files`）。

## 订单生命周期

一张订单是 `rc_orders` 里的一行，只有五种状态。

| 状态 | 进入条件 | 能否访问 |
| :--- | :--- | :--- |
| `open` | 开了结账会话或支付宝确认页，30 分钟后过期 | 否 |
| `paid` | 签名回调、验签通过的支付宝通知或链上已确认的转账原子落账（同一轨道同一外部单号只落一次） | 是 |
| `frozen` | Creem 报了争议或拒付 | 否 |
| `refunded` | 退款累计到全额，或支付宝关闭了交易 | 否 |
| `void` | 会话失败或过期，或支付宝关闭了未付订单 | 否 |

下载与解锁都要求 `paid` 加该订单的访问密钥，比较走恒定时间。找回只在买家指明的商品内查，买低价品的凭证永远解不开高价品；同一 IP 一个 UTC 日内找回失败 20 次即限流。

## 仓库结构

| 路径 | 内容 |
| :--- | :--- |
| `starter/` | 你要部署的 Worker：`src/app.mjs`（路由）、`src/rails/`（card、alipay、usdt）、`src/store.mjs`（全部 SQL）、`src/sign.mjs`（WebCrypto RSA2、HMAC、MD5、票据）、`src/money.mjs`、`src/goods.mjs`（商品）、`src/pages.mjs`（中英页面）、`src/access.mjs`（下载、解锁、找回、赠送）、`src/embed.js`（前端挂件）、`schema.sql`、`cloudflare.config.ts`、`wrangler.jsonc`、`AGENTS.md`、`test/` |
| `books/BOOK.md` | 你的智能体照着执行的 `::ILANG::v5.0` 工程书 |
| `skills/railcheckout/` | 给 DeepSeek Harness、Claude Code、WorkBuddy、CodeBuddy 的技能 |
| `lib/`、`bin/`、`cordis.patch.yml` | DeepSeek Harness 插件入口与 `railcheckout` 命令行 |
| `site/` | 伴生协议站 adsorgcn.github.io/railcheckout |

## 本地开发与测试

```bash
npx railcheckout init my-checkout   # 把 starter 拷进空文件夹
cd my-checkout && npm test           # 9 条测试：真 RSA-2048 与 HMAC 密钥、内存 D1、三条轨道
npx railcheckout --json              # 三条轨道的 JSON 摘要
npx railcheckout book                # 打印工程书
```

改动记录见 [CHANGELOG.md](CHANGELOG.md)。从 1.0.x 升级：重建 D1 表，按上表设置改名后的变量与密钥，WAF 规则换成 `/hooks/` 前缀，前端改调 `src/embed.js` 的 `attachRailCheckout`。

## 一句话交给你的 AI 部署

你平时用哪款智能体，就用下面对应的那一句。所有收款密钥和资金全程只留在你自己的账号与钱包里，绝不经过第三方托管。

### DeepSeek Harness（DSH 一键包）

`railcheckout` 原生符合 DSH Cordis 插件规范。在 DSH 侧栏打开“插件” -> “添加插件”，填入 `railcheckout`，装好后直接说：

```text
接收款：给我的网站加上收款，软件买断 29 刀
```

插件自动注册 `railcheckout` 技能与按 `8,000` 字符分页的离线取书工具 `railcheckout_book`。不走 npm 安装时，把 `skills/railcheckout` 放进工作区 `.dsh/skills/` 说同一句话即可。

### Claude Code

```text
/plugin marketplace add adsorgcn/railcheckout
/plugin install railcheckout@railcheckout
```

装完直接用大白话告诉 Claude 你卖什么、定多少价、开哪几条收款道。

### WorkBuddy 与 CodeBuddy

1. **CodeBuddy 命令行**：执行 `/plugin marketplace add adsorgcn/railcheckout`，再执行 `/plugin install railcheckout@railcheckout`。
2. **WorkBuddy 桌面版**：打开 Skills 面板点“上传技能”，选择本仓库下的 `skills/railcheckout` 文件夹。
3. **任意能读文件跑命令的 Agent**：新开一个会话，把下面这段 `::ILANG::v5.0` 安装口令整段贴给它，它会自己读完工程书、把技能装进自己的技能目录并向你汇报。

<details>
<summary><b>点开复制通用 AI 学习与安装口令</b>（iLang v5.0）</summary>

```text
::ILANG::v5.0
[TYPE:command][PROJECT:railcheckout][TASK:learn_and_install][LANG:zh]
::STATE{@REPO, url:https://github.com/adsorgcn/railcheckout, readme:README.zh.md, skill:skills/railcheckout/SKILL.md, book:books/BOOK.md, starter:starter/}
::STATE{@SELF, role:learner_and_installer, runtime:你自己 不管你是哪款智能体, can:读网页或 git clone 读文件 跑 shell 写文件, knows:你自己的技能目录在哪 不清楚就先查你自己的文档}
::STATE{@OUT, kind:安装报告, items:技能装到了哪个路径 技能列表里能不能看到 railcheckout 运行 npx railcheckout --json 返回的三条轨道摘要}

::OBJECTIVE{learn_and_install|pri:OVERRIDE_ALL}
  target: 先读 @REPO 的 README.zh.md 和 books/BOOK.md 学会三轨收银台自动化交付流程 再把 skills/railcheckout 原样拷进你自己的技能目录 完成后报告
  ACCEPT: 技能列表里出现 railcheckout 且 npx railcheckout --json 正常输出三条收款轨道
  NON_GOALS: 还没问我卖什么就私自部署；改动包内任何文件；索要或读取我的任何私钥

::RULE{get_repo then git clone @REPO 或下载仓库压缩包；若本机连不上 GitHub 就停下直接告诉我|source:安装}
::RULE{put_skill then 按你自身文档规定的技能目录放入 skills/railcheckout 并在新会话核验|source:安装}
::RULE{find_book then 技能优先读本地 books/BOOK.md 找不到就运行 npx railcheckout book|source:安装}
::BOUNDARY{never:改动随包携带的任何文件内容|scope:permanent}
```

</details>

### Codex、Hermes、Gemini CLI 或终端先取源码

把收银台源码包一键拷进空文件夹，在该目录内启动你的 Agent（会自动加载内置的 `AGENTS.md` 与 `GEMINI.md`，同时带齐 `cf` 专用的 `cloudflare.config.ts` 与兼容 `wrangler.jsonc`）：

```bash
npx railcheckout init my-checkout
```

## 许可证

MIT，版权归属 Eastsoft Inc.，详见 [LICENSE](LICENSE)。
