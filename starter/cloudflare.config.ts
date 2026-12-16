// Typed programmatic configuration for Cloudflare's `cf` CLI (https://developers.cloudflare.com/cf/)
// Your coding agent edits the domain, bindings, and active payment rails automatically via AGENTS.md.
import { bindings, defineConfig, triggers } from "cf/config";
import * as entrypoint from "./src/worker.mjs" with { type: "cf-worker" };

export default defineConfig(({ mode }) => ({
  worker: {
    name: mode === "production" ? "railcheckout-api" : `railcheckout-api-${mode}`,
    entrypoint,
    compatibilityDate: "2026-11-01",
    env: {
      DB: bindings.d1({ name: "railcheckout-db" }),
      FILES_BUCKET: bindings.r2({ name: "railcheckout-files" }),
      PUBLIC_BASE: bindings.text("https://pay.example.com"),
      ALLOWED_ORIGINS: bindings.text("https://example.com,https://www.example.com"),
      // Rail 1: Global USD / Card via Creem
      CREEM_MODE: bindings.text(mode === "production" ? "live" : "test"),
      CREEM_PRODUCTS: bindings.text(
        JSON.stringify({ cli_bundle: "prod_REPLACE_ME", studio_license: "prod_REPLACE_ME" }),
      ),
      CREEM_API_KEY: bindings.secret(),
      CREEM_WEBHOOK_SECRET: bindings.secret(),
      // Rail 2: China CNY via Alipay RSA2
      ALIPAY_APP_ID: bindings.text(""),
      ALIPAY_GATEWAY: bindings.text("https://openapi.alipay.com/gateway.do"),
      ALIPAY_NOTIFY_URL: bindings.text("https://pay.example.com/pay/alipay/notify"),
      ALIPAY_PRIVATE_KEY: bindings.secret(),
      ALIPAY_PUBLIC_KEY: bindings.secret(),
      // Rail 3A: Zero-VPS Self-Custody USDT (Tron TRC-20 & TON)
      USDT_TRON_ADDRESS: bindings.text(""),
      USDT_TON_ADDRESS: bindings.text(""),
      TRONGRID_API_KEY: bindings.secret(),
      TONCENTER_API_KEY: bindings.secret(),
      // Rail 3B: Optional 11-Chain BEpusdt Gateway
      BEPUSDT_URL: bindings.text(""),
      BEPUSDT_CURRENCIES: bindings.text("USDT,USDC"),
      BEPUSDT_TOKEN: bindings.secret(),
      // Security & Optional Telegram Alerts
      TICKET_SECRET: bindings.secret(),
      ADMIN_TOKEN: bindings.secret(),
      TELEGRAM_BOT_TOKEN: bindings.secret(),
      TELEGRAM_CHAT_ID: bindings.secret(),
    },
    triggers: [
      triggers.scheduled({ schedule: "*/2 * * * *" }),
    ],
  },
}));
