import { bindings, defineConfig, triggers } from "cf/config";

// Define typed Cloudflare Worker bindings, secrets, and cron triggers across modes.
export default defineConfig(({ mode }) => {
  const isProd = mode === "production";
  const workerName = isProd ? "railcheckout-api" : `railcheckout-api-${mode || "dev"}`;
  return {
    worker: {
      name: workerName,
      entrypoint: "./src/app.mjs",
      compatibilityDate: "2026-11-01",
      env: {
        DB: bindings.d1({ name: "railcheckout-db" }),
        FILES: bindings.r2({ name: "railcheckout-files" }),
        SITE_BASE: bindings.text("https://pay.example.com"),
        ORIGIN_ALLOWLIST: bindings.text("https://example.com"),
        USD_CNY_RATE: bindings.text("7.2"),
        CARD_MODE: bindings.text(isProd ? "live" : "test"),
        CARD_SKU_MAP: bindings.text(
          '{"desk-pack":"prod_REPLACE_ME","annual-seat":"prod_REPLACE_ME"}',
        ),
        ALIPAY_APP_ID: bindings.text(""),
        ALIPAY_SELLER_ID: bindings.text(""),
        ALIPAY_GATEWAY_URL: bindings.text("https://openapi.alipay.com/gateway.do"),
        ALIPAY_CALLBACK_URL: bindings.text("https://pay.example.com/hooks/alipay"),
        USDT_TRON_ADDRESS: bindings.text(""),
        USDT_TON_ADDRESS: bindings.text(""),
        BEPUSDT_URL: bindings.text(""),
        BEPUSDT_CURRENCIES: bindings.text("USDT,USDC"),
        SIGNING_SECRET: bindings.secret(),
        ADMIN_BEARER: bindings.secret(),
        CARD_API_KEY: bindings.secret(),
        CARD_WEBHOOK_SECRET: bindings.secret(),
        ALIPAY_MERCHANT_PRIVATE_KEY: bindings.secret(),
        ALIPAY_PLATFORM_PUBLIC_KEY: bindings.secret(),
        BEPUSDT_TOKEN: bindings.secret(),
        TRONGRID_API_KEY: bindings.secret(),
        TONCENTER_API_KEY: bindings.secret(),
        TELEGRAM_BOT_TOKEN: bindings.secret(),
        TELEGRAM_CHAT_ID: bindings.secret(),
      },
      triggers: [triggers.scheduled({ schedule: "*/2 * * * *" })],
    },
  };
});
