import type { APIRoute } from "astro";

export const GET: APIRoute = () =>
  new Response(
    [
      "# RailCheckout Technical & Agent Companion (EN / 中文)",
      "",
      "> Developer and AI agent protocol reference for RailCheckout: zero-dependency three-rail Cloudflare Workers + D1 + R2 checkout (Creem USD, Alipay WebCrypto RSA2 CNY, and Self-Custody USDT via Tron TRC-20, Telegram TON, or 11-chain BEpusdt). Official product site: https://railcheckout.com/ (Chinese: https://railcheckout.com/zh/)",
      "",
      "## English Reference",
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
      "## 简体中文协议参考",
      "",
      "- [RailCheckout 中文官方主站](https://railcheckout.com/zh/)",
      "- [智能体一句话接入与 CLI 总览](https://adsorgcn.github.io/railcheckout/zh/)",
      "- [cloudflare.config.ts 与 cf CLI 自动化编排](https://adsorgcn.github.io/railcheckout/zh/cloudflare-cf-config/)",
      "- [零 SDK 纯 WebCrypto 支付宝 RSA2 实现](https://adsorgcn.github.io/railcheckout/zh/alipay-webcrypto-rsa2/)",
      "- [零服务器双链自托管 USDT 与 11 链 BEpusdt 协议](https://adsorgcn.github.io/railcheckout/zh/usdt-bepusdt-protocol/)",
      "- [Creem 税务代缴 Webhook 状态机防呆规范](https://adsorgcn.github.io/railcheckout/zh/creem-webhook-state-machine/)",
      "",
    ].join("\n"),
    { headers: { "Content-Type": "text/plain; charset=utf-8" } },
  );
