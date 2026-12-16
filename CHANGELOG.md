# Changelog

## 1.1.0 (2026-12-16)

- 收银核心按行为规格重写，路由、环境变量与 D1 表名（`rc_orders`、`rc_events`、`rc_refunds`、`rc_restore_misses`）全部换新，所有异步回调统一收敛到 `/hooks/*` 前缀；从旧版迁移需重建 D1 表与环境变量。

## 1.0.2 (2026-12-15)

- Initial public release of **RailCheckout**: zero-dependency three-rail edge checkout for Cloudflare Workers + D1 + R2.
- Rail 1 (`Creem` USD / Card Merchant of Record): idempotent webhook settlement, out-of-order refund race guard, and `dispute.created` chargeback freeze.
- Rail 2 (`Alipay` China CNY): pure WebCrypto RSA2 (`PKCS#1` to `PKCS#8` DER auto-wrap), stateless pre-order tickets, desktop `PCWEB` + mobile `WAP`, and `TRADE_CLOSED` refund revocation.
- Rail 3 (`Self-Custody USDT`): zero-VPS direct Tron (`TRC-20`) & Telegram (`TON`) on-chain verification with inline SVG QR cashiers and atomic decimal locks, plus native `BEpusdt` 11-chain gateway protocol support.
- Ships with dual `cloudflare.config.ts` (`cf` CLI) and `wrangler.jsonc` configs, `::ILANG::v5.0` engineering books, and plugins for DeepSeek Harness, Claude Code, WorkBuddy, CodeBuddy, Codex, Hermes, and Gemini CLI.
