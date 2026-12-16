import { toCents, toMoney2 } from "./money.mjs";

// Sample digital catalog keyed by SKU.
export const GOODS = {
  "desk-pack": {
    sku: "desk-pack",
    kind: "file",
    title: "Offline Studio Archive",
    titleZh: "离线工作室素材包",
    usd: 29,
    fileKey: "packages/desk-pack-v1.zip",
    fileName: "desk-pack-v1.zip",
    mime: "application/zip",
    ctaEn: "Download archive",
    ctaZh: "下载素材包",
  },
  "annual-seat": {
    sku: "annual-seat",
    kind: "pass",
    title: "Annual Workspace Pass",
    titleZh: "年度工作区通行证",
    usd: 79,
    cny: 568,
    usdt: 79,
    backUrl: "https://example.com/activate",
    ctaEn: "Activate pass",
    ctaZh: "返回激活通行证",
  },
};

function fxRate(env) {
  const rate = Number(env?.USD_CNY_RATE);
  return Number.isFinite(rate) && rate > 0 ? rate : 7.2;
}

// Look up an item in GOODS by own property SKU, or return null.
export function findSku(sku) {
  if (typeof sku !== "string" || !Object.hasOwn(GOODS, sku)) return null;
  return GOODS[sku];
}

// Resolve two-decimal USD price from usd, then usdt, then cny divided by rate.
export function priceUsd(item, env) {
  if (!item || typeof item !== "object") return null;
  if (item.usd !== undefined && item.usd !== null) {
    const direct = toMoney2(item.usd);
    if (direct && toCents(direct) > 0) return direct;
  }
  if (item.usdt !== undefined && item.usdt !== null) {
    const tether = toMoney2(item.usdt);
    if (tether && toCents(tether) > 0) return tether;
  }
  if (item.cny !== undefined && item.cny !== null) {
    const cnyCents = toCents(item.cny);
    if (cnyCents && cnyCents > 0) {
      const usdCents = Math.max(1, Math.round(cnyCents / fxRate(env)));
      return `${Math.floor(usdCents / 100)}.${String(usdCents % 100).padStart(2, "0")}`;
    }
  }
  return null;
}

// Resolve two-decimal USDT price from usdt, falling back to priceUsd.
export function priceUsdt(item, env) {
  if (!item || typeof item !== "object") return null;
  if (item.usdt !== undefined && item.usdt !== null) {
    const direct = toMoney2(item.usdt);
    if (direct && toCents(direct) > 0) return direct;
  }
  return priceUsd(item, env);
}

// Compute CNY quote with explicit cny or integer-rounded USD conversion.
export function quoteCny(item, env) {
  if (!item || typeof item !== "object") {
    return { cny: null, regularCny: null, autoConverted: false };
  }
  const usd = priceUsd(item, env);
  let converted = null;
  if (usd) {
    const usdCents = toCents(usd);
    const roundedYuan = Math.round((usdCents / 100) * fxRate(env));
    converted = roundedYuan >= 1 ? `${roundedYuan}.00` : "0.01";
  }
  if (item.cny !== undefined && item.cny !== null) {
    const explicit = toMoney2(item.cny);
    if (explicit && toCents(explicit) > 0) {
      return {
        cny: explicit,
        regularCny: converted || explicit,
        autoConverted: false,
      };
    }
  }
  if (converted) {
    return { cny: converted, regularCny: converted, autoConverted: true };
  }
  return { cny: null, regularCny: null, autoConverted: false };
}
