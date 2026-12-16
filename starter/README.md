# RailCheckout Edge Worker

Zero-dependency three-rail payment and fulfillment Worker for Cloudflare Workers + D1 + R2:

1. **Global USD / Card (`Creem`)**: Merchant of Record handling global VAT/GST, with idempotent webhooks, out-of-order refund race guards, and automatic `dispute.created` chargeback freezing.
2. **China CNY (`Alipay RSA2`)**: Pure WebCrypto `RSASSA-PKCS1-v1_5` with automatic `PKCS#1` to `PKCS#8` DER wrapping (no SDK, no Node polyfills), stateless pre-order tickets, desktop `PCWEB` + mobile `WAP`, and `TRADE_CLOSED` refund revocation.
3. **Global Unstoppable Crypto (`Self-Custody USDT`)**:
   - **Zero-VPS Direct Mode**: Provide your Tron (`TRC-20`) and/or Telegram (`TON`) wallet address. Allocates 30-minute unique decimal locks in D1, renders zero-dependency inline SVG QR cashiers, and verifies confirmed transfers on-chain.
   - **11-Chain `BEpusdt` Gateway Mode**: Connect a self-hosted `BEpusdt` instance to accept `USDT` and `USDC` across 11 networks (`Tron`, `TON`, `Base`, `Arbitrum`, `BSC`, `Polygon`, `Solana`, `Ethereum`, `X-Layer`, `Aptos`).

## How to Ship It (One Sentence to Your AI)

Do not configure databases, WAF skip rules, or Worker bindings by hand. Open your coding agent (DeepSeek Harness, Claude Code, WorkBuddy, CodeBuddy, Codex, Cursor, or Gemini CLI) inside this folder and say:

> **"Add checkout to my site: sell my macOS app for $29."**

Your agent reads `AGENTS.md`, edits `src/goods.mjs`, provisions Cloudflare D1 (`rc_orders`), R2, and `/hooks/*` WAF webhook skip rules via the `cf` CLI, guides you through setting your local payment secrets without pasting keys into chat, wires the live checkout URL into your frontend (including `templatecopy` `src/site.config.ts` projects), and verifies `403` download gating end to end.

## Verify Locally

```bash
npm test
```

## License

MIT, Copyright (c) 2026 Eastsoft Inc.
