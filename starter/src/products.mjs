// Declarative Product Catalog & Exact Decimal Arithmetic
// Merchants only need to state ONE base price (e.g. `usd: 29.0` or `cny: 128.0`):
// - `usdt` defaults 1:1 to `usd` (or `cny / USD_CNY_RATE` rounded to integer/2-decimals)
// - `cny` defaults to `Math.round(usd * USD_CNY_RATE)` (default rate 7.2, overridable via env.USD_CNY_RATE or explicit `cny`)

const DEFAULT_USD_CNY_RATE = 7.2;

export const CATALOG = {
  cli_bundle: {
    id: "cli_bundle",
    kind: "download",
    name: "Edge CLI Bundle",
    nameZh: "命令行工具离线包",
    subject: "Edge CLI Bundle",
    usd: 29.0,
    assetKey: "edge-cli-v1.zip",
    filename: "Edge-CLI-v1.zip",
    contentType: "application/zip",
    returnUrl: "https://example.com/thanks/",
    downloadLabelEn: "Download Edge CLI (.zip)",
    downloadLabelZh: "立即下载文件包（.zip）",
  },
  studio_license: {
    id: "studio_license",
    kind: "entitlement",
    name: "Studio Team License",
    nameZh: "Studio 团队授权",
    subject: "Studio Team License",
    usd: 79.0,
    cny: 568.0,
    usdt: 79.0,
    returnUrl: "https://example.com/app/",
    unlockLabelEn: "Return to app & activate Studio",
    unlockLabelZh: "返回应用激活 Studio 授权",
  },
};

export function findProduct(productId, catalog = CATALOG) {
  return Object.hasOwn(catalog, productId) ? catalog[productId] : null;
}

function resolveExchangeRate(env) {
  const parsed = Number(env?.USD_CNY_RATE);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : DEFAULT_USD_CNY_RATE;
}

export function resolveUsdPrice(product, env) {
  if (!product) return null;
  if (typeof product.usd === "number" && product.usd > 0) return product.usd;
  if (typeof product.usdt === "number" && product.usdt > 0) return product.usdt;
  if (typeof product.cny === "number" && product.cny > 0) {
    return Math.round((product.cny / resolveExchangeRate(env)) * 100) / 100;
  }
  return null;
}

export function resolveUsdtPrice(product, env) {
  if (!product) return null;
  if (typeof product.usdt === "number" && product.usdt > 0) return product.usdt;
  return resolveUsdPrice(product, env);
}

// Strict 2-decimal normalization ("29.9" -> "29.90"), preventing IEEE-754 float drift
export function normalizeMoney(raw) {
  if (raw == null) return null;
  const m = String(raw).trim().match(/^(\d+)(?:\.(\d{1,2}))?$/);
  return m ? `${BigInt(m[1])}.${(m[2] || "").padEnd(2, "0")}` : null;
}

export function moneyToCents(raw) {
  const norm = normalizeMoney(raw);
  if (!norm) return null;
  const [whole, frac] = norm.split(".");
  return Number(whole) * 100 + Number(frac);
}

// BEpusdt-style atomic-precision prefix truncation for 6-decimal on-chain USDT amounts:
// e.g. expected "29.01" (2 atomic decimals) matches on-chain 29_010_000 .. 29_019_999 micro-USDT,
// never rounding 29.009 up to 29.01 and never letting "29.0" swallow "29.01".
export function matchesAtomicUsdtPrefix(expectedTwoDecStr, rawChainUnits6Dec) {
  const norm = normalizeMoney(expectedTwoDecStr);
  if (!norm) return false;
  let units;
  try {
    units = BigInt(String(rawChainUnits6Dec).trim());
  } catch {
    return false;
  }
  if (units <= 0n) return false;
  const truncatedCents = units / 10000n;
  const [w, f] = norm.split(".");
  const expectedCents = BigInt(w) * 100n + BigInt(f);
  return truncatedCents === expectedCents;
}

export async function quoteCnyPrice(product, env) {
  if (!product) return { cny: null, regularCny: null };
  if (typeof product.cny === "number" && product.cny > 0) {
    return { cny: product.cny, regularCny: product.cny, autoConverted: false };
  }
  const usd = resolveUsdPrice(product, env);
  if (!usd) return { cny: null, regularCny: null };
  const converted = Math.max(0.01, Math.round(usd * resolveExchangeRate(env)));
  return { cny: converted, regularCny: converted, autoConverted: true };
}
