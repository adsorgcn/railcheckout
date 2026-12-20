# RailCheckout

![RailCheckout: three payment rails on one Cloudflare Worker](https://raw.githubusercontent.com/adsorgcn/railcheckout/main/site/public/og.png)

**Three payment rails, one zero-dependency Cloudflare Worker. Tell your AI one sentence and it deploys the entire checkout to your own Cloudflare account.**

[![npm version](https://img.shields.io/npm/v/railcheckout?color=10b981&label=npm%20railcheckout%201.1.0)](https://www.npmjs.com/package/railcheckout)
[![License: MIT](https://img.shields.io/badge/License-MIT-0ea5e9.svg)](LICENSE)
[![iLang in use](https://ilang.ai/api/pulse-badge)](https://ilang.ai/pulse/)
[![Runtime: Cloudflare Workers + D1 + R2](https://img.shields.io/badge/Runtime-Cloudflare%20Workers%20%2B%20D1-f59e0b)](https://railcheckout.com)

[Website](https://railcheckout.com) · [Agent Quickstart](https://adsorgcn.github.io/railcheckout/) · [npm](https://www.npmjs.com/package/railcheckout) · [简体中文](README.zh.md)

```text
Add checkout to my site: sell my macOS app for $29.
```

You do not configure D1 databases, write SQL migrations, wrap RSA keys, or click through Cloudflare WAF menus by hand. Your coding agent reads the bundled `::ILANG::v5.0` engineering book, runs Cloudflare's [`cf` CLI](https://developers.cloudflare.com/cf/) (or Wrangler), sets up your chosen payment rails (`SITE_BASE`, `CARD_SKU_MAP`, `ALIPAY_APP_ID`, or `USDT_TRON_ADDRESS` / `USDT_TON_ADDRESS`), exempts `/hooks/*` webhook routes from Bot Fight Mode, wires your frontend pay buttons (`attachRailCheckout` in `src/embed.js`, including [`templatecopy`](https://templatecopy.com) `src/site.config.ts` sites), and verifies `403` download protection (`/api/file/<id>`) end to end.

## Three Payment Rails in One Worker

Enable all three rails together or turn on just one. Even without a US company, a Stripe account, or a business license, **Rail 3 works on day one with nothing more than a wallet address**.

| Rail | Currency & Coverage | How It Runs on Cloudflare Workers | Built-In Production Guards |
| :--- | :--- | :--- | :--- |
| **Rail 1 · Global Cards** | `USD` via [Creem](https://www.creem.io) (Merchant of Record, global VAT/GST handled) | Zero-SDK REST + constant-time `HMAC-SHA256` (`whsec_` tolerant) | Explicit `test`/`live` mode lock, out-of-order refund race guard, automatic `dispute.created` chargeback freeze |
| **Rail 2 · China CNY** | `CNY` via [Alipay Open Platform](https://open.alipay.com) (Desktop `PCWEB` QR + Mobile `WAP`) | Pure WebCrypto `RSASSA-PKCS1-v1_5` with automatic `PKCS#1` to `PKCS#8` DER wrapping | Stateless pre-order HMAC ticket (zero D1 bot spam), client IP risk passthrough, `TRADE_CLOSED` full-refund revocation |
| **Rail 3 · Unstoppable USDT** | `USDT` / `USDC` Self-Custody (Zero-VPS `Tron TRC-20` + `Telegram TON`, or 11-chain [`BEpusdt`](https://github.com/v03413/bepusdt)) | Zero-VPS direct on-chain verification + inline SVG QR cashier, or signed `BEpusdt` MD5 gateway | 30-min atomic decimal lock (`29.00`, `29.01`), prefix truncation matching, background Cron sweep, `status === 2` strict settlement |

Every rail shares the same fulfillment layer: **HTTP `403`-gated R2 file downloads**, **SaaS entitlement verification**, **product-isolated receipt / txHash order recovery** (a receipt for one product can never unlock another SKU), and **zero-cost admin gift links**. You state **one price** in one sentence; the Worker maps `USDT` 1:1 and converts `CNY` by exchange rate automatically unless you set a custom regional price.

## What the Worker Exposes

Every path below is served by `starter/src/app.mjs`. Callbacks from the payment providers all live under `/hooks/`, so one WAF skip rule (`starts_with(http.request.uri.path, "/hooks/")`) covers them.

| Method and path | What it does |
| :--- | :--- |
| `GET /health` | Reports which rails are configured (`card`, `alipay`, `usdt`) |
| `GET /api/quote/<sku>` | Live price of one SKU in USD, CNY and USDT, derived from the single base price |
| `POST /api/checkout` | Opens a session on one rail. Body: `sku`, `rail` (`card`, `alipay` or `usdt`), optional `orderId`, `key`, `chain` |
| `POST /hooks/card` | Creem webhook: `checkout.completed`, `refund.created`, `dispute.created` |
| `GET /card/done` | Return page after a card payment (`o`, `k`) |
| `GET /alipay/confirm/<id>` | Signed Alipay form, desktop `PCWEB` or mobile `WAP` (`s` = pre-order ticket) |
| `POST /hooks/alipay` | Alipay async notify: `TRADE_SUCCESS`, `TRADE_FINISHED`, `TRADE_CLOSED` |
| `GET /alipay/done` | Return page after an Alipay payment (`o`, `k`) |
| `GET /usdt/cashier/<id>` | Self-custody USDT cashier with inline SVG QR (`k`) |
| `POST /usdt/switch/<id>` | Switch a pending USDT order between Tron and TON (`key`, `chain`) |
| `POST /usdt/poll/<id>` | Check the chain for a confirmed transfer (`k`) |
| `POST /hooks/usdt` | BEpusdt gateway notify, settles only on signed `status 2` |
| `GET /usdt/done` | Return page after a USDT payment (`o`, `k`) |
| `GET /api/file/<id>` | 403-gated R2 download (`k`) |
| `GET /api/unlock` | Entitlement check for a paid pass (`o`, `k`, `sku`) |
| `POST /api/restore` | Self-service recovery by receipt, trade number or tx hash within one SKU. Body: `sku`, `ref` |
| `POST /admin/gift` | Issues a zero-amount paid order and its access URL. Bearer `ADMIN_BEARER`. Body: `sku` |
| `GET /admin/ledger` | Orders grouped by SKU, rail, currency and state. Bearer `ADMIN_BEARER` |

## Configuration

Plain variables go into `wrangler.jsonc` and `cloudflare.config.ts`. Secrets are set from your own terminal with `cf secret put` or `npx wrangler@4 secret put` and never enter a file or a chat. Only the rails you configure turn on.

| Scope | Variables | Secrets |
| :--- | :--- | :--- |
| Worker | `SITE_BASE`, `ORIGIN_ALLOWLIST`, `USD_CNY_RATE` (default 7.2) | `SIGNING_SECRET`, `ADMIN_BEARER` |
| Rail 1 · Creem | `CARD_MODE` (`test` or `live`), `CARD_SKU_MAP` (SKU to `prod_...` JSON) | `CARD_API_KEY`, `CARD_WEBHOOK_SECRET` |
| Rail 2 · Alipay | `ALIPAY_APP_ID`, `ALIPAY_GATEWAY_URL`, `ALIPAY_CALLBACK_URL`, optional `ALIPAY_SELLER_ID` | `ALIPAY_MERCHANT_PRIVATE_KEY`, `ALIPAY_PLATFORM_PUBLIC_KEY` |
| Rail 3 · USDT | `USDT_TRON_ADDRESS`, `USDT_TON_ADDRESS`, `BEPUSDT_URL`, `BEPUSDT_CURRENCIES` | `TRONGRID_API_KEY`, `TONCENTER_API_KEY`, `BEPUSDT_TOKEN` |
| Alerts (optional) | | `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID` |

Bindings: `DB` (D1 database `railcheckout-db`, schema in `starter/schema.sql`) and `FILES` (R2 bucket `railcheckout-files`).

## Order Lifecycle

An order is a row in `rc_orders` with one of five states.

| State | Entered when | Access |
| :--- | :--- | :--- |
| `open` | A checkout session or Alipay confirmation was created; expires after 30 minutes | No |
| `paid` | A signed webhook, a verified Alipay notify or a confirmed on-chain transfer settled it atomically (one provider reference per rail, never twice) | Yes |
| `frozen` | Creem reported a dispute or chargeback | No |
| `refunded` | Refunds reached the full amount, or Alipay closed the trade | No |
| `void` | The session failed or expired, or Alipay closed an unpaid order | No |

Downloads and entitlement checks require `paid` plus the order's access key, compared in constant time. Recovery searches only the SKU the buyer names, so a receipt for a cheap item can never unlock an expensive one, and an IP that misses 20 times in a UTC day is throttled.

## Repository Layout

| Path | Contents |
| :--- | :--- |
| `starter/` | The Worker you deploy: `src/app.mjs` (router), `src/rails/` (card, alipay, usdt), `src/store.mjs` (all SQL), `src/sign.mjs` (WebCrypto RSA2, HMAC, MD5, tickets), `src/money.mjs`, `src/goods.mjs` (catalog), `src/pages.mjs` (bilingual pages), `src/access.mjs` (delivery, unlock, restore, gift), `src/embed.js` (frontend widget), `schema.sql`, `cloudflare.config.ts`, `wrangler.jsonc`, `AGENTS.md`, `test/` |
| `books/BOOK.md` | The `::ILANG::v5.0` engineering book your agent follows |
| `skills/railcheckout/` | The skill for DeepSeek Harness, Claude Code, WorkBuddy and CodeBuddy |
| `lib/`, `bin/`, `cordis.patch.yml` | DeepSeek Harness plugin entry and the `railcheckout` CLI |
| `site/` | The companion protocol site at adsorgcn.github.io/railcheckout |

## Develop and Test

```bash
npx railcheckout init my-checkout   # copy the starter into an empty folder
cd my-checkout && npm test           # 9 tests: real RSA-2048 and HMAC keys, in-memory D1, all three rails
npx railcheckout --json              # the three rails as JSON
npx railcheckout book                # print the engineering book
```

Changes are listed in [CHANGELOG.md](CHANGELOG.md). Upgrading from 1.0.x: recreate the D1 schema, set the renamed variables and secrets above, move the WAF rule to the `/hooks/` prefix, and call `attachRailCheckout` from `src/embed.js` on the frontend.

## Let Your AI Deploy It (One Sentence)

Pick the coding agent you already use. Your keys and funds stay strictly inside your own Cloudflare, Creem, Alipay, or self-custody wallet.

### DeepSeek Harness (DSH)

`railcheckout` is a native DeepSeek Harness plugin. Open **Plugins** -> **Add plugin**, enter `railcheckout`, and say:

```text
接收款：给我的网站加上收款，软件买断 29 刀
```

The plugin registers the `railcheckout` skill and the offline paginated book tool `railcheckout_book` (`<= 8000` chars per page). Without installing from npm, drop `skills/railcheckout` into `.dsh/skills/` and say the same sentence.

### Claude Code

```text
/plugin marketplace add adsorgcn/railcheckout
/plugin install railcheckout@railcheckout
```

Then tell Claude in one sentence what you sell, at what price, and which payment rails you want active.

### WorkBuddy & CodeBuddy

1. **CodeBuddy CLI**: `/plugin marketplace add adsorgcn/railcheckout`, then `/plugin install railcheckout@railcheckout`.
2. **WorkBuddy Desktop**: Open **Skills** -> **Upload skill**, and select `skills/railcheckout` from this repository.
3. **Any file-capable AI agent**: Paste the `::ILANG::v5.0` install block below into a fresh chat session. Your agent learns the book, installs the skill into its own skills directory, and reports back.

<details>
<summary><b>Copy universal AI install command</b> (iLang v5.0)</summary>

```text
::ILANG::v5.0
[TYPE:command][PROJECT:railcheckout][TASK:learn_and_install][LANG:en]
::STATE{@REPO, url:https://github.com/adsorgcn/railcheckout, readme:README.md, skill:skills/railcheckout/SKILL.md, book:books/BOOK.md, starter:starter/}
::STATE{@SELF, role:learner_and_installer, runtime:yourself whichever coding agent you are, can:read web pages or git clone and read files and run a shell and write files, knows:where your own skills directory lives}
::STATE{@OUT, kind:install_report, items:installed skill path and skill list status and JSON output of npx railcheckout --json}

::OBJECTIVE{learn_and_install|pri:OVERRIDE_ALL}
  target: read README.md and books/BOOK.md of @REPO to learn three-rail checkout provisioning then copy skills/railcheckout as is into your own skills directory and report
  ACCEPT: railcheckout appears in your skill list and npx railcheckout --json prints the three payment rails
  NON_GOALS: deploying a live checkout before asking me what I sell or touching any secret of mine

::RULE{fetch_repo then git clone @REPO or download its archive and stop with a clear message if GitHub is unreachable|source:install}
::RULE{install_skill then place skills/railcheckout where your runtime loads skills and verify it in a fresh session|source:install}
::RULE{locate_book then the skill reads books/BOOK.md locally or falls back to npx railcheckout book|source:install}
::BOUNDARY{never:modify any file shipped inside the package|scope:permanent}
```

</details>

### Codex, Hermes, Gemini CLI, Cursor & Terminal

Copy the Worker starter into an empty directory and launch your agent inside it (`AGENTS.md` and `GEMINI.md` load automatically, alongside both `cloudflare.config.ts` for `cf` and `wrangler.jsonc` for Wrangler):

```bash
npx railcheckout init my-checkout
```

## License

MIT, Copyright (c) 2026 Eastsoft Inc. See [LICENSE](LICENSE).
