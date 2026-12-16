import { buildUrl } from "../app.mjs";
import { findSku, priceUsdt } from "../goods.mjs";
import { sameTwoDecimalPrefix, toCents, toMoney2 } from "../money.mjs";
import { sendOwnerAlert } from "../notify.mjs";
import { page } from "../pages.mjs";
import { renderQrSvg } from "../qr.mjs";
import { constantTimeEqual, newAccessKey, newOrderId, signBepusdt, verifyBepusdt } from "../sign.mjs";
import {
  attachSession,
  expireStaleUsdt,
  getOrder,
  openOrder,
  pendingAmounts,
  pendingDirectOrders,
  setChain,
  settle,
  voidOrder,
} from "../store.mjs";

const USDT_TTL_MIN = 30;
const TRON_USDT_CONTRACT = "TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t";
const TON_USDT_MASTER = "EQCxE6mUtQJKFnGfaROTKOt1lZbDiiX1kCixRv7Nw2Id_sDs";
const PLAIN_HEADERS = { "Content-Type": "text/plain; charset=utf-8" };
const isoNow = () => new Date().toISOString();

function availableDirectNetworks(env) {
  const nets = [];
  if (typeof env?.USDT_TRON_ADDRESS === "string" && env.USDT_TRON_ADDRESS.trim()) {
    nets.push({ chain: "tron", label: "Tron (TRC-20)", address: env.USDT_TRON_ADDRESS.trim() });
  }
  if (typeof env?.USDT_TON_ADDRESS === "string" && env.USDT_TON_ADDRESS.trim()) {
    nets.push({ chain: "ton", label: "TON (Telegram USDT)", address: env.USDT_TON_ADDRESS.trim() });
  }
  return nets;
}

async function allocateUniqueUsdtAmount(basePrice, chain, address, env) {
  const baseCents = toCents(basePrice);
  if (!baseCents || baseCents <= 0) return null;
  const rows = await pendingAmounts(env, chain, address);
  const occupied = new Set(rows.map((amt) => toMoney2(amt)).filter(Boolean));
  for (let offset = 0; offset < 99; offset++) {
    const cents = baseCents + offset;
    const candidate = `${Math.floor(cents / 100)}.${String(cents % 100).padStart(2, "0")}`;
    if (!occupied.has(candidate)) return candidate;
  }
  return null;
}

// Return active USDT operating mode (bepusdt, direct, or null).
export function usdtMode(env) {
  const hasSite = typeof env?.SITE_BASE === "string" && env.SITE_BASE.trim();
  if (!hasSite) return null;
  if (
    typeof env?.BEPUSDT_URL === "string" &&
    env.BEPUSDT_URL.trim() &&
    typeof env?.BEPUSDT_TOKEN === "string" &&
    env.BEPUSDT_TOKEN.trim()
  ) {
    return "bepusdt";
  }
  if (availableDirectNetworks(env).length > 0) return "direct";
  return null;
}

// Check whether the self-custody USDT rail is configured in either direct or BEpusdt mode.
export function isUsdtConfigured(env) {
  return usdtMode(env) !== null;
}

// Open a 30-minute USDT checkout order via BEpusdt gateway or direct on-chain decimal lock.
export async function startUsdtCheckout(sku, env, options = {}, fetcher = fetch) {
  const mode = usdtMode(env);
  const item = findSku(sku);
  const baseUsdt = priceUsdt(item, env);
  if (!mode || !item || !baseUsdt) return null;

  await expireStaleUsdt(env, isoNow());

  if (mode === "bepusdt") {
    const orderId = newOrderId();
    const key = newAccessKey();
    const amount = toMoney2(baseUsdt);
    const now = Date.now();
    const createdAt = new Date(now).toISOString();
    const expiresAt = new Date(now + USDT_TTL_MIN * 60_000).toISOString();
    const redirectUrl = buildUrl(env, "/usdt/done", { o: orderId, k: key });
    const notifyUrl = buildUrl(env, "/hooks/usdt");

    await openOrder(env, {
      id: orderId,
      access_key: key,
      sku: item.sku,
      rail: "usdt",
      chain: "bepusdt",
      ccy: "USDT",
      amount,
      created_at: createdAt,
      expires_at: expiresAt,
    });

    const payload = {
      order_id: orderId,
      amount: Number(amount),
      fiat: "USD",
      currencies: env.BEPUSDT_CURRENCIES || "USDT,USDC",
      name: item.title || item.titleZh || item.sku,
      notify_url: notifyUrl,
      redirect_url: redirectUrl,
      timeout: USDT_TTL_MIN * 60,
    };
    payload.signature = signBepusdt(payload, env.BEPUSDT_TOKEN);

    try {
      const endpoint = buildUrl(env.BEPUSDT_URL, "/api/v1/order/create-order");
      const res = await fetcher(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const json = await res.json().catch(() => ({}));
      const payUrl = json?.data?.payment_url;
      const tradeId = json?.data?.trade_id || "";
      if (!res.ok || json?.status_code !== 200 || !payUrl) {
        throw new Error("bepusdt_create_failed");
      }
      await attachSession(env, orderId, tradeId, payUrl);
      return { orderId, key, rail: "usdt", mode: "bepusdt", amount, ccy: "USDT", url: payUrl };
    } catch {
      await voidOrder(env, orderId);
      return { error: "bepusdt_unavailable" };
    }
  }

  const nets = availableDirectNetworks(env);
  const requestedChain = options.chain || options.network;
  const chosen = nets.find((n) => n.chain === requestedChain) || nets[0];
  if (!chosen) return null;

  const exactAmount = await allocateUniqueUsdtAmount(baseUsdt, chosen.chain, chosen.address, env);
  if (!exactAmount) return { error: "usdt_slots_busy" };

  const orderId = newOrderId();
  const key = newAccessKey();
  const now = Date.now();
  const createdAt = new Date(now).toISOString();
  const expiresAt = new Date(now + USDT_TTL_MIN * 60_000).toISOString();
  const cashierUrl = buildUrl(env, ["usdt", "cashier", orderId], { k: key });

  await openOrder(env, {
    id: orderId,
    access_key: key,
    sku: item.sku,
    rail: "usdt",
    chain: chosen.chain,
    ccy: "USDT",
    amount: exactAmount,
    pay_to: chosen.address,
    pay_url: cashierUrl,
    created_at: createdAt,
    expires_at: expiresAt,
  });

  return {
    orderId,
    key,
    rail: "usdt",
    mode: "direct",
    chain: chosen.chain,
    address: chosen.address,
    amount: exactAmount,
    ccy: "USDT",
    url: cashierUrl,
  };
}

// Switch an open direct USDT order between Tron and TON with a new unique decimal amount lock.
export async function switchDirectUsdtNetwork(orderId, key, targetChain, env) {
  await expireStaleUsdt(env, isoNow());
  const order = await getOrder(env, orderId, "usdt");
  if (!order || order.state !== "open" || !key || !(await constantTimeEqual(order.access_key, key))) {
    return null;
  }
  const nets = availableDirectNetworks(env);
  const chosen = nets.find((n) => n.chain === targetChain);
  if (!chosen) return null;
  if (order.chain === chosen.chain && order.pay_to === chosen.address) {
    return { orderId, chain: order.chain, address: order.pay_to, amount: order.amount };
  }
  const item = findSku(order.sku);
  const baseUsdt = (item && priceUsdt(item, env)) || order.amount;
  const newAmount = await allocateUniqueUsdtAmount(baseUsdt, chosen.chain, chosen.address, env);
  if (!newAmount) return { error: "usdt_slots_busy" };

  await setChain(env, order.id, chosen.chain, chosen.address, newAmount);
  return { orderId, chain: chosen.chain, address: chosen.address, amount: newAmount };
}

// Query TronGrid or Toncenter v3 for matching incoming transfers and settle the order if found.
export async function checkDirectUsdtOrder(order, env, fetcher = fetch) {
  if (!order || order.rail !== "usdt" || order.state !== "open" || !order.pay_to) {
    return { settled: order?.state === "paid", state: order?.state || "unknown" };
  }
  const createdMs = Math.max(0, Date.parse(order.created_at) - 15_000);
  const createdSec = Math.floor(createdMs / 1000);
  const candidates = [];

  try {
    if (order.chain === "tron") {
      const headers = { Accept: "application/json" };
      if (env.TRONGRID_API_KEY) headers["TRON-PRO-API-KEY"] = env.TRONGRID_API_KEY.trim();
      const apiUrl = buildUrl(
        "https://api.trongrid.io",
        ["v1", "accounts", order.pay_to, "transactions", "trc20"],
        {
          only_confirmed: "true",
          only_to: "true",
          contract_address: TRON_USDT_CONTRACT,
          min_timestamp: createdMs,
          limit: 40,
        },
      );
      const res = await fetcher(apiUrl, { headers });
      const data = await res.json().catch(() => ({}));
      for (const tx of data?.data || []) {
        if (String(tx.to || "") === order.pay_to && tx.transaction_id && tx.value) {
          candidates.push({ txHash: String(tx.transaction_id), rawUnits: String(tx.value) });
        }
      }
    } else if (order.chain === "ton") {
      const headers = { Accept: "application/json" };
      if (env.TONCENTER_API_KEY) headers["X-API-Key"] = env.TONCENTER_API_KEY.trim();
      const apiUrl = buildUrl("https://toncenter.com", "/api/v3/jetton/transfers", {
        owner_address: order.pay_to,
        jetton_master: TON_USDT_MASTER,
        direction: "in",
        start_utime: createdSec,
        limit: 40,
      });
      const res = await fetcher(apiUrl, { headers });
      const data = await res.json().catch(() => ({}));
      for (const tr of data?.jetton_transfers || []) {
        if (!tr.transaction_aborted && tr.transaction_hash && tr.amount) {
          candidates.push({ txHash: String(tr.transaction_hash), rawUnits: String(tr.amount) });
        }
      }
    }
  } catch {
    return { settled: false, state: "open" };
  }

  for (const c of candidates) {
    if (!sameTwoDecimalPrefix(order.amount, c.rawUnits)) continue;
    const updated = await settle(env, order.id, "usdt", c.txHash, "paid");
    if (updated) {
      await sendOwnerAlert(
        env,
        [
          `[RailCheckout] USDT Paid (${order.chain.toUpperCase()})`,
          `Order: ${order.id}`,
          `SKU: ${order.sku}`,
          `Amount: ${order.amount} USDT`,
          `Tx: ${c.txHash}`,
        ],
        fetcher,
      );
      return { settled: true, state: "paid", txHash: c.txHash };
    }
  }
  return { settled: false, state: "open" };
}

// Sweep open direct USDT orders during scheduled cron execution.
export async function sweepPendingUsdtOrders(env, fetcher = fetch) {
  if (!env?.DB) return 0;
  await expireStaleUsdt(env, isoNow());
  const rows = await pendingDirectOrders(env);
  let settledCount = 0;
  for (const row of rows) {
    const res = await checkDirectUsdtOrder(row, env, fetcher);
    if (res.settled) settledCount++;
  }
  return settledCount;
}

// Verify and handle BEpusdt callback notifications, settling only when status equals 2.
export async function processBepusdtNotify(request, env, fetcher = fetch) {
  if (!env?.BEPUSDT_TOKEN) return new Response("not_configured", { status: 503, headers: PLAIN_HEADERS });
  let payload;
  try {
    payload = await request.json();
  } catch {
    return new Response("bad_json", { status: 400, headers: PLAIN_HEADERS });
  }
  if (!(await verifyBepusdt(payload, env.BEPUSDT_TOKEN))) {
    return new Response("bad_signature", { status: 401, headers: PLAIN_HEADERS });
  }

  const orderId = String(payload.order_id || "");
  const statusNum = Number(payload.status);
  const order = orderId ? await getOrder(env, orderId, "usdt") : null;
  if (!order) return new Response("ok", { status: 200, headers: PLAIN_HEADERS });

  if (statusNum === 1) {
    return new Response("ok", { status: 200, headers: PLAIN_HEADERS });
  }
  if (statusNum === 3) {
    await voidOrder(env, order.id);
    return new Response("ok", { status: 200, headers: PLAIN_HEADERS });
  }
  if (statusNum !== 2) {
    return new Response("ok", { status: 200, headers: PLAIN_HEADERS });
  }

  const txHash = String(payload.block_transaction_id || payload.trade_id || "").trim();
  if (!txHash) return new Response("missing_tx", { status: 400, headers: PLAIN_HEADERS });

  const updated = await settle(env, order.id, "usdt", txHash, "paid");
  if (updated) {
    await sendOwnerAlert(
      env,
      [
        "[RailCheckout] Crypto Paid (BEpusdt)",
        `Order: ${order.id}`,
        `SKU: ${order.sku}`,
        `Actual: ${payload.actual_amount || order.amount}`,
        `Tx: ${txHash}`,
      ],
      fetcher,
    );
  }
  return new Response("ok", { status: 200, headers: PLAIN_HEADERS });
}

// Render the direct-mode USDT QR cashier page via the shared pages renderer.
export async function renderDirectUsdtCashier(orderId, url, env) {
  await expireStaleUsdt(env, isoNow());
  const key = url.searchParams.get("k") || "";
  const order = await getOrder(env, orderId, "usdt");
  if (!order || !key || !(await constantTimeEqual(order.access_key, key))) {
    return new Response("not_found", { status: 404, headers: PLAIN_HEADERS });
  }
  if (order.state === "paid") {
    return Response.redirect(
      buildUrl(env, "/usdt/done", { o: order.id, k: order.access_key }),
      302,
    );
  }
  if (order.state !== "open") {
    return page("expired", "en", { status: 410 });
  }

  const item = findSku(order.sku);
  const nets = availableDirectNetworks(env);
  const activeNet = nets.find((n) => n.chain === order.chain);
  const qrSvg = renderQrSvg(order.pay_to, 188);

  return page("confirm", "en", {
    itemTitle: item?.title || item?.titleZh || order.sku,
    orderId: order.id,
    amount: `${order.amount} USDT`,
    chain: order.chain,
    chainLabel: activeNet?.label || order.chain.toUpperCase(),
    chains: nets,
    address: order.pay_to,
    qrSvg,
    accessKey: order.access_key,
    switchUrl: buildUrl("", ["usdt", "switch", order.id]),
    pollUrl: buildUrl("", ["usdt", "poll", order.id], { k: order.access_key }),
    doneUrl: buildUrl("", "/usdt/done", { o: order.id, k: order.access_key }),
  });
}

// Render the English return page for USDT orders after verifying direct-mode transfers if still open.
export async function renderUsdtReturn(url, env, fetcher = fetch) {
  const orderId = url.searchParams.get("o") || "";
  const key = url.searchParams.get("k") || "";
  let order = orderId ? await getOrder(env, orderId, "usdt") : null;
  if (order && order.state === "open" && (order.chain === "tron" || order.chain === "ton")) {
    await checkDirectUsdtOrder(order, env, fetcher);
    order = await getOrder(env, orderId, "usdt");
  }

  const item = order ? findSku(order.sku) : null;
  const keyValid = order && key ? await constantTimeEqual(order.access_key, key) : false;
  const title = item?.title || item?.titleZh || order?.sku || "";

  if (order?.state === "paid" && keyValid && item) {
    const ctaUrl =
      item.kind === "pass"
        ? buildUrl(item.backUrl, "", { o: order.id, k: order.access_key })
        : buildUrl(env, ["api", "file", order.id], { k: order.access_key });
    return page("paid", "en", {
      itemTitle: title,
      ref: order.provider_ref || order.id,
      ctaLabel: item.ctaEn,
      ctaUrl,
    });
  }
  if (keyValid && (order?.state === "refunded" || order?.state === "frozen")) {
    return page("inactive", "en", { itemTitle: title });
  }
  return page("waiting", "en", { itemTitle: title });
}
