import type { APIRoute } from "astro";

export const GET: APIRoute = () =>
  new Response(
    [
      "# RailCheckout Technical & Agent Companion",
      "",
      "> Developer and AI agent protocol reference for RailCheckout: zero-dependency three-rail Cloudflare Workers + D1 + R2 checkout (Creem USD, Alipay WebCrypto RSA2 CNY, and Self-Custody USDT via Tron TRC-20, Telegram TON, or 11-chain BEpusdt). Official product site: https://railcheckout.com/",
      "",
      "## Primary Resources",
      "",
      "- [RailCheckout Official Product Site](https://railcheckout.com/)",
      "- [GitHub Repository (adsorgcn/railcheckout)](https://github.com/adsorgcn/railcheckout)",
      "- [npm Package (railcheckout)](https://www.npmjs.com/package/railcheckout)",
      "- [Agent Integration Overview](https://adsorgcn.github.io/railcheckout/)",
      "- [cloudflare.config.ts & cf CLI Reference](https://adsorgcn.github.io/railcheckout/cloudflare-cf-config/)",
      "- [Zero-SDK WebCrypto Alipay RSA2](https://adsorgcn.github.io/railcheckout/alipay-webcrypto-rsa2/)",
      "- [Self-Custody USDT & BEpusdt Protocol](https://adsorgcn.github.io/railcheckout/usdt-bepusdt-protocol/)",
      "- [Creem MoR Webhook State Machine](https://adsorgcn.github.io/railcheckout/creem-webhook-state-machine/)",
      "",
    ].join("\n"),
    { headers: { "Content-Type": "text/plain; charset=utf-8" } },
  );
