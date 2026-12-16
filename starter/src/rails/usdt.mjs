// Rail 3: Self-Custody USDT Rail (Dual-Tier Unstoppable Fallback)
// Tier A (Zero-VPS Direct Mode): Only needs USDT_TRON_ADDRESS and/or USDT_TON_ADDRESS.
//         Allocates a 30-min atomic micro-decimal amount in D1, renders an inline SVG QR cashier,
//         and verifies confirmed transfers directly on TronGrid (TRC-20) & Toncenter v3 (TON Jetton)
//         using BEpusdt's atomic-precision prefix truncation rule + background Cron sweeps.
// Tier B (BEpusdt 11-Chain Gateway Mode): When BEPUSDT_URL + BEPUSDT_TOKEN are configured,
//         signs official BEpusdt MD5 create-order requests (unlocking 11 chains of USDT/USDC)
//         and strictly settles only on signed status === 2 callbacks (ignoring status 1 waiting pings).

import { findProduct, resolveUsdtPrice, normalizeMoney, matchesAtomicUsdtPrefix } from "../products.mjs";
import {
  generateOrderId,
  generateAccessToken,
  signBepusdtParams,
  verifyBepusdtSig,
  timingSafeEqualStr,
  escapeHtml,
} from "../crypto.mjs";
import { renderQrSvg } from "../qr.mjs";
import { sendOwnerAlert } from "../notify.mjs";

const USDT_TTL_MIN = 30;
const TRON_USDT_CONTRACT = "TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t";
const TON_USDT_MASTER = "EQCxE6mUtQJKFnGfaROTKOt1lZbDiiX1kCixRv7Nw2Id_sDs";
const isoNow = () => new Date().toISOString();

export function usdtMode(env) {
  if (env?.BEPUSDT_URL && env?.BEPUSDT_TOKEN && env?.PUBLIC_BASE) return "bepusdt";
  if ((env?.USDT_TRON_ADDRESS || env?.USDT_TON_ADDRESS) && env?.PUBLIC_BASE) return "direct";
  return null;
}

export function isUsdtConfigured(env) {
  return usdtMode(env) !== null;
}

function availableDirectNetworks(env) {
  const nets = [];
  if (env?.USDT_TRON_ADDRESS) nets.push({ network: "tron", label: "Tron (TRC-20)", address: env.USDT_TRON_ADDRESS.trim() });
  if (env?.USDT_TON_ADDRESS) nets.push({ network: "ton", label: "TON (Telegram USDT)", address: env.USDT_TON_ADDRESS.trim() });
  return nets;
}

async function expireStaleUsdtLocks(env) {
  await env.DB.prepare(
    "UPDATE rail_orders SET status = 'EXPIRED', closed_at = ? WHERE rail = 'usdt' AND status = 'PENDING' AND expires_at IS NOT NULL AND expires_at < ?",
  )
    .bind(isoNow(), isoNow())
    .run();
}

async function allocateUniqueUsdtAmount(basePrice, network, address, env) {
  const baseCents = Math.round(Number(basePrice) * 100);
  const { results } = await env.DB.prepare(
    "SELECT amount FROM rail_orders WHERE rail = 'usdt' AND status = 'PENDING' AND network = ? AND pay_address = ?",
  )
    .bind(network, address)
    .all();
  const occupied = new Set((results || []).map((r) => normalizeMoney(r.amount)));

  for (let offset = 0; offset < 99; offset++) {
    const cents = baseCents + offset;
    const candidate = `${Math.floor(cents / 100)}.${String(cents % 100).padStart(2, "0")}`;
    if (!occupied.has(candidate)) return candidate;
  }
  return null;
}

export async function startUsdtCheckout(productId, env, options = {}, fetcher = fetch) {
  const mode = usdtMode(env);
  const product = findProduct(productId);
  const baseUsdt = resolveUsdtPrice(product, env);
  if (!mode || !product || !baseUsdt) return null;

  await expireStaleUsdtLocks(env);

  // ---------- Mode B: External BEpusdt 11-Chain Gateway ----------
  if (mode === "bepusdt") {
    const orderId = generateOrderId("BU");
    const token = generateAccessToken();
    const amount = normalizeMoney(Number(baseUsdt).toFixed(2));
    const createdAt = isoNow();
    const expiresAt = new Date(Date.now() + USDT_TTL_MIN * 60000).toISOString();
    const redirectUrl = `${env.PUBLIC_BASE}/pay/usdt/return?o=${encodeURIComponent(orderId)}&t=${encodeURIComponent(token)}`;
    const notifyUrl = `${env.PUBLIC_BASE}/pay/usdt/notify`;

    await env.DB.prepare(
      "INSERT INTO rail_orders (order_id, download_token, product_id, rail, network, currency, amount, status, created_at, expires_at) VALUES (?, ?, ?, 'usdt', 'bepusdt', 'USDT', ?, 'PENDING', ?, ?)",
    )
      .bind(orderId, token, product.id, amount, createdAt, expiresAt)
      .run();

    const payload = {
      order_id: orderId,
      amount: Number(amount),
      fiat: "USD",
      currencies: env.BEPUSDT_CURRENCIES || "USDT,USDC",
      name: product.subject || product.name,
      notify_url: notifyUrl,
      redirect_url: redirectUrl,
      timeout: USDT_TTL_MIN * 60,
    };
    payload.signature = signBepusdtParams(payload, env.BEPUSDT_TOKEN);

    try {
      const base = env.BEPUSDT_URL.replace(/\/+$/, "");
      const res = await fetcher(`${base}/api/v1/order/create-order`, {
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
      await env.DB.prepare("UPDATE rail_orders SET session_id = ?, checkout_url = ? WHERE order_id = ?")
        .bind(tradeId, payUrl, orderId)
        .run();
      return { orderId, token, rail: "usdt", mode: "bepusdt", amount, currency: "USDT", url: payUrl };
    } catch {
      await env.DB.prepare("UPDATE rail_orders SET status = 'EXPIRED', closed_at = ? WHERE order_id = ?")
        .bind(isoNow(), orderId)
        .run();
      return { error: "bepusdt_unavailable" };
    }
  }

  // ---------- Mode A: Zero-VPS Direct Tron TRC-20 / TON On-Chain ----------
  const nets = availableDirectNetworks(env);
  const requestedNet = options.network;
  const chosen = nets.find((n) => n.network === requestedNet) || nets[0];
  if (!chosen) return null;

  const exactAmount = await allocateUniqueUsdtAmount(baseUsdt, chosen.network, chosen.address, env);
  if (!exactAmount) return { error: "usdt_slots_busy" };

  const orderId = generateOrderId("US");
  const token = generateAccessToken();
  const createdAt = isoNow();
  const expiresAt = new Date(Date.now() + USDT_TTL_MIN * 60000).toISOString();
  const cashierUrl = `${env.PUBLIC_BASE}/pay/usdt/go/${encodeURIComponent(orderId)}?t=${encodeURIComponent(token)}`;

  await env.DB.prepare(
    "INSERT INTO rail_orders (order_id, download_token, product_id, rail, network, currency, amount, pay_address, status, checkout_url, created_at, expires_at) VALUES (?, ?, ?, 'usdt', ?, 'USDT', ?, ?, 'PENDING', ?, ?, ?)",
  )
    .bind(orderId, token, product.id, chosen.network, exactAmount, chosen.address, cashierUrl, createdAt, expiresAt)
    .run();

  return {
    orderId,
    token,
    rail: "usdt",
    mode: "direct",
    network: chosen.network,
    address: chosen.address,
    amount: exactAmount,
    currency: "USDT",
    url: cashierUrl,
  };
}

// Switch direct USDT order between Tron (TRC-20) and TON while keeping unique amount lock safe
export async function switchDirectUsdtNetwork(orderId, token, targetNetwork, env) {
  await expireStaleUsdtLocks(env);
  const order = await env.DB.prepare("SELECT * FROM rail_orders WHERE order_id = ? AND rail = 'usdt'")
    .bind(orderId)
    .first();
  if (!order || order.status !== "PENDING" || !(await timingSafeEqualStr(order.download_token, token))) {
    return null;
  }
  const nets = availableDirectNetworks(env);
  const chosen = nets.find((n) => n.network === targetNetwork);
  if (!chosen) return null;
  if (order.network === chosen.network && order.pay_address === chosen.address) {
    return { orderId, network: order.network, address: order.pay_address, amount: order.amount };
  }
  const product = findProduct(order.product_id);
  const baseUsdt = product?.usdt ?? product?.usd ?? Number(order.amount);
  const newAmount = await allocateUniqueUsdtAmount(baseUsdt, chosen.network, chosen.address, env);
  if (!newAmount) return { error: "usdt_slots_busy" };

  await env.DB.prepare(
    "UPDATE rail_orders SET network = ?, pay_address = ?, amount = ? WHERE order_id = ? AND status = 'PENDING'",
  )
    .bind(chosen.network, chosen.address, newAmount, order.order_id)
    .run();
  return { orderId, network: chosen.network, address: chosen.address, amount: newAmount };
}

// Verify a single PENDING direct-mode USDT order against TronGrid or Toncenter v3
export async function checkDirectUsdtOrder(order, env, fetcher = fetch) {
  if (!order || order.rail !== "usdt" || order.status !== "PENDING" || !order.pay_address) {
    return { settled: order?.status === "PAID", status: order?.status || "UNKNOWN" };
  }
  const createdMs = Math.max(0, Date.parse(order.created_at) - 15000);
  const createdSec = Math.floor(createdMs / 1000);
  let candidates = [];

  try {
    if (order.network === "tron") {
      const headers = { Accept: "application/json" };
      if (env.TRONGRID_API_KEY) headers["TRON-PRO-API-KEY"] = env.TRONGRID_API_KEY.trim();
      const apiUrl = `https://api.trongrid.io/v1/accounts/${encodeURIComponent(order.pay_address)}/transactions/trc20?only_confirmed=true&only_to=true&contract_address=${TRON_USDT_CONTRACT}&min_timestamp=${createdMs}&limit=40`;
      const res = await fetcher(apiUrl, { headers });
      const data = await res.json().catch(() => ({}));
      for (const tx of data?.data || []) {
        if (String(tx.to || "") === order.pay_address && tx.transaction_id && tx.value) {
          candidates.push({ txHash: String(tx.transaction_id), rawUnits: String(tx.value) });
        }
      }
    } else if (order.network === "ton") {
      const headers = { Accept: "application/json" };
      if (env.TONCENTER_API_KEY) headers["X-API-Key"] = env.TONCENTER_API_KEY.trim();
      const apiUrl = `https://toncenter.com/api/v3/jetton/transfers?owner_address=${encodeURIComponent(order.pay_address)}&jetton_master=${TON_USDT_MASTER}&direction=in&start_utime=${createdSec}&limit=40`;
      const res = await fetcher(apiUrl, { headers });
      const data = await res.json().catch(() => ({}));
      for (const tr of data?.jetton_transfers || []) {
        if (!tr.transaction_aborted && tr.transaction_hash && tr.amount) {
          candidates.push({ txHash: String(tr.transaction_hash), rawUnits: String(tr.amount) });
        }
      }
    }
  } catch {
    return { settled: false, status: "PENDING" };
  }

  for (const c of candidates) {
    if (!matchesAtomicUsdtPrefix(order.amount, c.rawUnits)) continue;
    const upd = await env.DB.prepare(
      `UPDATE rail_orders
       SET status = 'PAID', external_tx_id = ?, paid_at = ?, closed_at = NULL
       WHERE order_id = ?
         AND rail = 'usdt'
         AND status = 'PENDING'
         AND paid_at IS NULL
         AND external_tx_id IS NULL
         AND NOT EXISTS (SELECT 1 FROM rail_orders WHERE rail = 'usdt' AND external_tx_id = ?)`,
    )
      .bind(c.txHash, isoNow(), order.order_id, c.txHash)
      .run();
    if ((upd.meta?.changes || 0) > 0) {
      await sendOwnerAlert(env, [`[RailCheckout] USDT Paid (${order.network.toUpperCase()})`, `Order: ${order.order_id}`, `Item: ${order.product_id}`, `Amount: ${order.amount} USDT`, `Tx: ${c.txHash}`], fetcher);
      return { settled: true, status: "PAID", txHash: c.txHash };
    }
  }
  return { settled: false, status: "PENDING" };
}

// Background Cron sweep for buyers who closed the browser tab right after transferring USDT
export async function sweepPendingUsdtOrders(env, fetcher = fetch) {
  if (!env?.DB) return 0;
  await expireStaleUsdtLocks(env);
  const { results } = await env.DB.prepare(
    "SELECT * FROM rail_orders WHERE rail = 'usdt' AND status = 'PENDING' AND network IN ('tron', 'ton') LIMIT 25",
  ).all();
  let settledCount = 0;
  for (const row of results || []) {
    const res = await checkDirectUsdtOrder(row, env, fetcher);
    if (res.settled) settledCount++;
  }
  return settledCount;
}

// BEpusdt v1.19+ webhook handler: MUST only settle on status === 2 (status 1 is waiting ping, status 3 is timeout)
export async function processBepusdtNotify(request, env, fetcher = fetch) {
  if (!env?.BEPUSDT_TOKEN) return new Response("not_configured", { status: 503 });
  let payload;
  try {
    payload = await request.json();
  } catch {
    return new Response("bad_json", { status: 400 });
  }
  if (!(await verifyBepusdtSig(payload, env.BEPUSDT_TOKEN))) {
    return new Response("bad_signature", { status: 401 });
  }

  const orderId = String(payload.order_id || "");
  const statusNum = Number(payload.status);
  const order = await env.DB.prepare("SELECT * FROM rail_orders WHERE order_id = ? AND rail = 'usdt'")
    .bind(orderId)
    .first();
  if (!order) return new Response("ok", { status: 200 });

  // status 1 = per-minute waiting heartbeat; acknowledge 200 without settling!
  if (statusNum === 1) {
    return new Response("ok", { status: 200, headers: { "Content-Type": "text/plain" } });
  }
  // status 3 = expired
  if (statusNum === 3) {
    await env.DB.prepare(
      "UPDATE rail_orders SET status = 'EXPIRED', closed_at = ? WHERE order_id = ? AND status = 'PENDING'",
    )
      .bind(isoNow(), order.order_id)
      .run();
    return new Response("ok", { status: 200, headers: { "Content-Type": "text/plain" } });
  }
  if (statusNum !== 2) {
    return new Response("ok", { status: 200, headers: { "Content-Type": "text/plain" } });
  }

  const txHash = String(payload.block_transaction_id || payload.trade_id || "").trim();
  if (!txHash) return new Response("missing_tx", { status: 400 });

  const upd = await env.DB.prepare(
    `UPDATE rail_orders
     SET status = 'PAID', external_tx_id = ?, paid_at = ?, closed_at = NULL
     WHERE order_id = ?
       AND rail = 'usdt'
       AND status IN ('PENDING', 'EXPIRED')
       AND paid_at IS NULL
       AND external_tx_id IS NULL
       AND NOT EXISTS (SELECT 1 FROM rail_orders WHERE rail = 'usdt' AND external_tx_id = ?)`,
  )
    .bind(txHash, isoNow(), order.order_id, txHash)
    .run();

  if ((upd.meta?.changes || 0) > 0) {
    await sendOwnerAlert(env, [`[RailCheckout] Crypto Paid (BEpusdt)`, `Order: ${order.order_id}`, `Item: ${order.product_id}`, `Actual: ${payload.actual_amount || order.amount}`, `Tx: ${txHash}`], fetcher);
  }

  // BEpusdt v1.19+ requires HTTP 200 with literal "ok" body on status=2 payment success
  return new Response("ok", { status: 200, headers: { "Content-Type": "text/plain" } });
}

export async function renderDirectUsdtCashier(orderId, url, env) {
  await expireStaleUsdtLocks(env);
  const token = url.searchParams.get("t") || "";
  const order = await env.DB.prepare("SELECT * FROM rail_orders WHERE order_id = ? AND rail = 'usdt'")
    .bind(orderId)
    .first();
  if (!order || !(await timingSafeEqualStr(order.download_token, token))) {
    return new Response("Invalid checkout link", { status: 404 });
  }
  if (order.status === "PAID") {
    return Response.redirect(
      `${env.PUBLIC_BASE}/pay/usdt/return?o=${encodeURIComponent(order.order_id)}&t=${encodeURIComponent(order.download_token)}`,
      302,
    );
  }
  if (order.status !== "PENDING") {
    return new Response("Order expired. Please create a new checkout.", { status: 410 });
  }

  const product = findProduct(order.product_id);
  const nets = availableDirectNetworks(env);
  const qrSvg = renderQrSvg(order.pay_address, 188);
  const netTabs = nets
    .map(
      (n) =>
        `<button type="button" class="tab ${n.network === order.network ? "active" : ""}" data-net="${escapeHtml(n.network)}">${escapeHtml(n.label)}</button>`,
    )
    .join("");

  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Pay with USDT · ${escapeHtml(product?.name || order.product_id)}</title><style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#0c0f14;color:#eef0f4;font:15px/1.55 system-ui,-apple-system,sans-serif;padding:16px}main{width:min(440px,100%);background:#151a23;border:1px solid #262e3d;border-radius:18px;padding:24px}.tabs{display:flex;gap:8px;margin:14px 0}.tab{flex:1;height:38px;border-radius:9px;border:1px solid #2b3547;background:#0f131b;color:#9aa3b2;font:600 13px inherit;cursor:pointer}.tab.active{background:#10b981;border-color:#10b981;color:#062319}.qr{display:grid;place-items:center;padding:14px;background:#fff;border-radius:12px;width:fit-content;margin:14px auto}.box{background:#0f131b;border:1px solid #262e3d;border-radius:10px;padding:10px 12px;margin:10px 0}.lbl{font-size:12px;color:#8a94a6}.val{display:flex;justify-content:space-between;align-items:center;gap:8px;font-family:ui-monospace,monospace;font-size:13px;word-break:break-all;margin-top:4px}.amt{font-size:22px;font-weight:700;color:#10b981}button.cp{background:#232c3d;border:0;color:#eef0f4;padding:5px 10px;border-radius:6px;cursor:pointer;font-size:12px;flex-shrink:0}.status{margin-top:14px;text-align:center;font-size:13px;color:#9aa3b2}</style></head><body><main><div style="display:flex;justify-content:space-between;align-items:center"><strong>USDT Self-Custody Checkout</strong><span style="font-size:12px;color:#10b981">Auto-verifying on-chain</span></div><div class="tabs">${netTabs}</div><div class="qr">${qrSvg}</div><div class="box"><div class="lbl">Send exact USDT amount (unique decimal lock)</div><div class="val"><span class="amt" id="amtVal">${escapeHtml(order.amount)}</span><button class="cp" type="button" data-copy="${escapeHtml(order.amount)}">Copy</button></div></div><div class="box"><div class="lbl">Recipient Address (${escapeHtml(order.network.toUpperCase())})</div><div class="val"><span id="addrVal">${escapeHtml(order.pay_address)}</span><button class="cp" type="button" data-copy="${escapeHtml(order.pay_address)}">Copy</button></div></div><p class="status" id="st">Checking blockchain every 5 seconds…</p></main><script>
const orderId=${JSON.stringify(order.order_id)},token=${JSON.stringify(order.download_token)};
document.querySelectorAll('.cp').forEach(b=>b.addEventListener('click',async()=>{await navigator.clipboard?.writeText(b.dataset.copy);const t=b.textContent;b.textContent='Copied';setTimeout(()=>b.textContent=t,1200);}));
document.querySelectorAll('.tab').forEach(b=>b.addEventListener('click',async()=>{if(b.classList.contains('active'))return;const r=await fetch('/pay/usdt/switch/'+encodeURIComponent(orderId),{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token,network:b.dataset.net})});if(r.ok)location.reload();}));
async function poll(){try{const r=await fetch('/pay/usdt/check/'+encodeURIComponent(orderId)+'?t='+encodeURIComponent(token),{method:'POST'});const d=await r.json();if(d.settled){location.href='/pay/usdt/return?o='+encodeURIComponent(orderId)+'&t='+encodeURIComponent(token);return;}}catch{}setTimeout(poll,5000);}
setTimeout(poll,4000);
</script></body></html>`;
  return new Response(html, { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } });
}

export async function renderUsdtReturn(url, env, fetcher = fetch) {
  const orderId = url.searchParams.get("o") || "";
  const token = url.searchParams.get("t") || "";
  let order = await env.DB.prepare("SELECT * FROM rail_orders WHERE order_id = ? AND rail = 'usdt'")
    .bind(orderId)
    .first();
  if (order && order.status === "PENDING" && (order.network === "tron" || order.network === "ton")) {
    await checkDirectUsdtOrder(order, env, fetcher);
    order = await env.DB.prepare("SELECT * FROM rail_orders WHERE order_id = ?").bind(orderId).first();
  }
  const product = order && findProduct(order.product_id);
  const validToken = order && token && (await timingSafeEqualStr(order.download_token, token));

  if (order?.status === "PAID" && validToken && product) {
    const href =
      product.kind === "entitlement"
        ? `${product.returnUrl}?order=${encodeURIComponent(order.order_id)}&token=${encodeURIComponent(order.download_token)}`
        : `${env.PUBLIC_BASE}/v1/download/${encodeURIComponent(order.order_id)}?token=${encodeURIComponent(order.download_token)}`;
    const label = product.kind === "entitlement" ? product.unlockLabelEn || "Return & unlock" : product.downloadLabelEn || "Download file";
    return new Response(
      `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>USDT Payment Confirmed</title><style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#0c0f14;color:#eef0f4;font:16px/1.6 system-ui,sans-serif}main{width:min(460px,calc(100% - 32px));padding:28px;background:#151a23;border:1px solid #262e3d;border-radius:16px}p{color:#9aa3b2;word-break:break-all}a.btn{display:inline-block;margin-top:16px;padding:11px 18px;background:#10b981;color:#062319;text-decoration:none;border-radius:10px;font-weight:700}</style></head><body><main><h1>USDT Confirmed On-Chain</h1><p>Save your transaction hash (<code>${escapeHtml(order.external_tx_id || order.order_id)}</code>) to restore access anytime.</p><a class="btn" href="${escapeHtml(href)}">${escapeHtml(label)}</a></main></body></html>`,
      { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } },
    );
  }

  return new Response(
    `<!doctype html><html lang="en"><meta charset="utf-8"><meta http-equiv="refresh" content="4"><title>Waiting for block confirmation</title><body style="background:#0c0f14;color:#eef0f4;font:16px/1.6 sans-serif;padding:40px;text-align:center"><h2>Waiting for on-chain confirmation…</h2><p style="color:#9aa3b2">Auto-refreshing every 4 seconds.</p></body></html>`,
    { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } },
  );
}
