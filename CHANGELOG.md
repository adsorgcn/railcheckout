# Changelog

## 1.1.1 (2026-12-28)

- `engines.dsh` drops the `<0.3.0` ceiling: the range is now `>=0.2.1-rc.5`. DeepSeek Harness 0.3.0 and later, including 0.4.0-rc.1, refused to install the previous range; the host evaluates ranges with includePrerelease, so the open range admits prereleases too. Code, bundled book and skill are unchanged.
- 中文：engines.dsh 去掉上限：`>=0.2.1-rc.5 <0.3.0` 改为 `>=0.2.1-rc.5`。DeepSeek Harness 0.3.0 起的版本（含 0.4.0-rc.1）此前被兼容性检查拒装，宿主按 includePrerelease 判范围，去掉上限后预发布版也能装。代码、随带的书和技能都不变。

## 1.1.0 (2026-12-16)

- Checkout core rewritten from a behavioral specification. Routes, environment variables and D1 tables are all new; the three rails, the 403-gated delivery, product-isolated recovery and gift links behave as before.
- Provider callbacks now share one prefix: `/hooks/card`, `/hooks/alipay`, `/hooks/usdt`, so a single WAF skip rule covers them.
- Routes: `/api/quote/<sku>`, `/api/checkout`, `/api/file/<id>`, `/api/unlock`, `/api/restore`, `/admin/gift`, `/admin/ledger`, `/card/done`, `/alipay/confirm/<id>`, `/alipay/done`, `/usdt/cashier/<id>`, `/usdt/switch/<id>`, `/usdt/poll/<id>`, `/usdt/done`.
- Variables renamed: `SITE_BASE`, `ORIGIN_ALLOWLIST`, `SIGNING_SECRET`, `ADMIN_BEARER`, `CARD_MODE`, `CARD_API_KEY`, `CARD_WEBHOOK_SECRET`, `CARD_SKU_MAP`, `ALIPAY_GATEWAY_URL`, `ALIPAY_CALLBACK_URL`, `ALIPAY_MERCHANT_PRIVATE_KEY`, `ALIPAY_PLATFORM_PUBLIC_KEY`. USDT and Telegram names are unchanged.
- D1 tables `rc_orders`, `rc_events`, `rc_refunds`, `rc_restore_misses`; order states `open`, `paid`, `frozen`, `refunded`, `void`.
- Modules: `app.mjs` (router and URL builder), `store.mjs` (all SQL), `sign.mjs`, `money.mjs`, `goods.mjs`, `pages.mjs` (one light-theme bilingual renderer), `access.mjs`, `embed.js` (`attachRailCheckout`), `rails/card.mjs`, `rails/alipay.mjs`, `rails/usdt.mjs`.
- Tests: nine integration tests with an in-memory D1 double and real RSA-2048 keys (`starter/test/rails.test.mjs`).
- Migration from 1.0.x: recreate the D1 schema, set the renamed variables and secrets, move the WAF rule to the `/hooks/` prefix, and call `attachRailCheckout` on the frontend.
- 中文：收银核心按行为规格重写，路由、环境变量与 D1 表名全部换新，回调统一收在 `/hooks/` 前缀下；从 1.0.x 迁移需重建 D1 表与变量，WAF 规则改成 `/hooks/` 前缀。

## 1.0.2 (2026-12-15)

- Initial public release of **RailCheckout**: zero-dependency three-rail edge checkout for Cloudflare Workers + D1 + R2.
- Rail 1 (`Creem` USD / Card Merchant of Record): idempotent webhook settlement, out-of-order refund race guard, and `dispute.created` chargeback freeze.
- Rail 2 (`Alipay` China CNY): pure WebCrypto RSA2 (`PKCS#1` to `PKCS#8` DER auto-wrap), stateless pre-order tickets, desktop `PCWEB` + mobile `WAP`, and `TRADE_CLOSED` refund revocation.
- Rail 3 (`Self-Custody USDT`): zero-VPS direct Tron (`TRC-20`) & Telegram (`TON`) on-chain verification with inline SVG QR cashiers and atomic decimal locks, plus native `BEpusdt` 11-chain gateway protocol support.
- Ships with dual `cloudflare.config.ts` (`cf` CLI) and `wrangler.jsonc` configs, `::ILANG::v5.0` engineering books, and plugins for DeepSeek Harness, Claude Code, WorkBuddy, CodeBuddy, Codex, Hermes, and Gemini CLI.
