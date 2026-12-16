// Centralized external provider links (pure official URLs; swap any entry in one place later).
// MIT, Copyright (c) 2026 Eastsoft Inc.

export const PROVIDERS = {
  creem: {
    name: "Creem",
    url: "https://www.creem.io",
    roleEn: "Global USD / Card Merchant of Record (VAT & sales tax handled)",
    roleZh: "海外美元银行卡收单与全球税务代缴（MoR，免海外公司可入驻）",
  },
  alipay: {
    name: "Alipay Open Platform",
    url: "https://open.alipay.com",
    roleEn: "China CNY Desktop PCWEB QR & Mobile WAP (Pure WebCrypto RSA2)",
    roleZh: "国内支付宝电脑扫码与手机 WAP（纯 WebCrypto RSA2 免 SDK）",
  },
  bepusdt: {
    name: "BEpusdt",
    url: "https://github.com/v03413/bepusdt",
    roleEn: "Open-source 11-chain self-hosted USDT / USDC payment gateway",
    roleZh: "开源 11 链自托管 USDT / USDC 单体收款网关",
  },
  trongrid: {
    name: "TronGrid",
    url: "https://www.trongrid.io",
    roleEn: "Tron TRC-20 on-chain verification endpoint (free API key supported)",
    roleZh: "波场 TRC-20 链上入账核验接口（支持免费 API Key）",
  },
  toncenter: {
    name: "TON Center",
    url: "https://toncenter.com",
    roleEn: "TON Jetton USDT on-chain verification endpoint",
    roleZh: "电报 TON 链上 USDT 入账核验接口",
  },
  cloudflareCf: {
    name: "Cloudflare CLI (cf)",
    url: "https://developers.cloudflare.com/cf/",
    roleEn: "Agent-native CLI covering 2,900+ Cloudflare APIs and cloudflare.config.ts",
    roleZh: "Cloudflare 智能体原生 CLI（覆盖 2,900+ 接口与 cloudflare.config.ts）",
  },
};
