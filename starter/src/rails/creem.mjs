// Rail 1: Global USD / Card via Creem Merchant of Record (VAT/GST handled by Creem)
// - Explicit CREEM_MODE ("test" vs "live") prevents accidental live charges
// - Atomic settlement with out-of-order refund race guard
// - Full refund & chargeback dispute revocation (PAID -> REFUNDED / DISPUTED)

import { findProduct, resolveUsdPrice, normalizeMoney, moneyToCents } from "../products.mjs";
import {
  generateOrderId,
  generateAccessToken,
  verifyCreemWebhookSig,
  timingSafeEqualStr,
  escapeHtml,
} from "../crypto.mjs";
import { sendOwnerAlert } from "../notify.mjs";

const SESSION_TTL_MIN = 30;
const isoNow = () => new Date().toISOString();
const activeAfterIso = () => new Date(Date.now() - SESSION_TTL_MIN * 60000).toISOString();

function parseProductMap(env) {
  try {
    return JSON.parse(env.CREEM_PRODUCTS || "{}");
  } catch {
    return {};
  }
}

export function isCreemConfigured(env) {
  return Boolean(env?.CREEM_API_KEY && env?.CREEM_WEBHOOK_SECRET && env?.PUBLIC_BASE);
}

function resolveCreemEndpoint(env) {
  if (env.CREEM_API_BASE) return env.CREEM_API_BASE;
  return env.CREEM_MODE === "live" ? "https://api.creem.io/v1" : "https://test-api.creem.io/v1";
}

function extractId(val) {
  return (val && typeof val === "object" ? val.id : val) || "";
}

const plain = (status, text = "ok") =>
  new Response(text, { status, headers: { "Content-Type": "text/plain; charset=utf-8" } });

export async function startCreemCheckout(productId, env, reuse = {}, fetcher = fetch) {
  const product = findProduct(productId);
  const usdPrice = resolveUsdPrice(product, env);
  const remoteProdId = product && isCreemConfigured(env) ? parseProductMap(env)[productId] : null;
  if (!product || !usdPrice || typeof remoteProdId !== "string" || !remoteProdId.startsWith("prod_")) {
    return null;
  }

  const amount = normalizeMoney(usdPrice.toFixed(2));
  if (typeof reuse.orderId === "string" && typeof reuse.token === "string") {
    const prev = await env.DB.prepare(
      "SELECT * FROM rail_orders WHERE order_id = ? AND download_token = ? AND product_id = ? AND rail = 'creem' AND status = 'PENDING' AND amount = ? AND created_at > ?",
    )
      .bind(reuse.orderId, reuse.token, product.id, amount, activeAfterIso())
      .first();
    if (prev?.checkout_url) {
      return {
        orderId: prev.order_id,
        token: prev.download_token,
        rail: "creem",
        amount,
        currency: "USD",
        url: prev.checkout_url,
      };
    }
  }

  const orderId = generateOrderId("CR");
  const token = generateAccessToken();
  const createdAt = isoNow();
  const expiresAt = new Date(Date.now() + SESSION_TTL_MIN * 60000).toISOString();
  const successUrl = `${env.PUBLIC_BASE}/pay/creem/return?o=${encodeURIComponent(orderId)}&t=${encodeURIComponent(token)}`;

  await env.DB.prepare(
    "INSERT INTO rail_orders (order_id, download_token, product_id, rail, currency, amount, status, created_at, expires_at) VALUES (?, ?, ?, 'creem', 'USD', ?, 'PENDING', ?, ?)",
  )
    .bind(orderId, token, product.id, amount, createdAt, expiresAt)
    .run();

  try {
    const resp = await fetcher(`${resolveCreemEndpoint(env)}/checkouts`, {
      method: "POST",
      headers: {
        "x-api-key": env.CREEM_API_KEY,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        product_id: remoteProdId,
        request_id: orderId,
        success_url: successUrl,
        metadata: { order_id: orderId, product_id: product.id },
      }),
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok || !data.checkout_url || !data.id) {
      throw new Error(`creem_http_${resp.status}`);
    }
    await env.DB.prepare("UPDATE rail_orders SET session_id = ?, checkout_url = ? WHERE order_id = ?")
      .bind(data.id, data.checkout_url, orderId)
      .run();
    return { orderId, token, rail: "creem", amount, currency: "USD", url: data.checkout_url };
  } catch {
    await env.DB.prepare(
      "UPDATE rail_orders SET status = 'EXPIRED', closed_at = ? WHERE order_id = ? AND status = 'PENDING'",
    )
      .bind(isoNow(), orderId)
      .run();
    return { error: "creem_session_failed" };
  }
}

async function logEventOnce(eventKey, orderId, eventType, env) {
  const r = await env.DB.prepare(
    "INSERT OR IGNORE INTO rail_events (event_key, order_id, event_type, created_at) VALUES (?, ?, ?, ?)",
  )
    .bind(eventKey, orderId, eventType, isoNow())
    .run();
  return (r.meta?.changes || 0) > 0;
}

export async function processCreemWebhook(request, env, fetcher = fetch) {
  if (!isCreemConfigured(env)) return plain(503, "not_configured");
  const rawBody = await request.text();
  const sig = request.headers.get("creem-signature") || "";
  if (!(await verifyCreemWebhookSig(rawBody, sig, env.CREEM_WEBHOOK_SECRET))) {
    return plain(401, "invalid_signature");
  }

  let evt;
  try {
    evt = JSON.parse(rawBody);
  } catch {
    return plain(400, "invalid_json");
  }
  const type = String(evt.eventType || "");
  const obj = evt.object || {};

  if (type === "checkout.completed") {
    const orderId = obj.request_id || obj.metadata?.order_id || obj.metadata?.order || "";
    const order = await env.DB.prepare("SELECT * FROM rail_orders WHERE order_id = ? AND rail = 'creem'")
      .bind(orderId)
      .first();
    if (!order) return plain(200, "unknown_order");

    const expectedProd = parseProductMap(env)[order.product_id];
    const actualProd = extractId(obj.product) || extractId(obj.order?.product);
    if (expectedProd && actualProd !== expectedProd) return plain(200, "product_mismatch");
    if (obj.status !== "completed" || (obj.order && obj.order.status !== "paid")) {
      return plain(200, "unpaid_status");
    }

    const txId = extractId(obj.order) || obj.id;
    if (!txId) return plain(400, "missing_tx_id");

    // Guard against out-of-order refund arriving before checkout.completed
    const refSum = await env.DB.prepare(
      "SELECT COALESCE(SUM(CAST(ROUND(CAST(amount AS REAL) * 100) AS INTEGER)), 0) AS cents FROM rail_refunds WHERE order_id = ? AND status = 'SUCCESS'",
    )
      .bind(order.order_id)
      .first();
    const orderCents = moneyToCents(order.amount) || 0;
    const preRefunded = Number(refSum?.cents || 0) >= orderCents && orderCents > 0;
    const nextStatus = preRefunded ? "REFUNDED" : "PAID";

    const upd = await env.DB.prepare(
      `UPDATE rail_orders
       SET status = ?, external_tx_id = ?, paid_at = ?, closed_at = NULL
       WHERE order_id = ?
         AND rail = 'creem'
         AND status IN ('PENDING', 'EXPIRED')
         AND paid_at IS NULL
         AND external_tx_id IS NULL
         AND NOT EXISTS (SELECT 1 FROM rail_orders WHERE rail = 'creem' AND external_tx_id = ?)`,
    )
      .bind(nextStatus, txId, isoNow(), order.order_id, txId)
      .run();

    const changed = (upd.meta?.changes || 0) > 0;
    if (!changed) {
      const cur = await env.DB.prepare(
        "SELECT status, external_tx_id, paid_at FROM rail_orders WHERE order_id = ? AND rail = 'creem'",
      )
        .bind(order.order_id)
        .first();
      if (!cur?.paid_at || cur.external_tx_id !== txId || !["PAID", "REFUNDED", "DISPUTED"].includes(cur.status)) {
        return plain(500, "settlement_conflict");
      }
    } else if (nextStatus === "PAID") {
      await sendOwnerAlert(env, [`[RailCheckout] USD Paid`, `Order: ${order.order_id}`, `Item: ${order.product_id}`, `Amount: $${order.amount}`, `Creem Ref: ${txId}`], fetcher);
    }

    await logEventOnce(`creem:${evt.id}`, order.order_id, type, env);
    return plain(200, changed ? "ok" : "duplicate");
  }

  if (type === "refund.created") {
    const ch = obj.checkout;
    const orderId = (ch && typeof ch === "object" && ch.request_id) || obj.request_id || "";
    const order = orderId
      ? await env.DB.prepare("SELECT * FROM rail_orders WHERE order_id = ? AND rail = 'creem'").bind(orderId).first()
      : await env.DB.prepare("SELECT * FROM rail_orders WHERE session_id = ? AND rail = 'creem'").bind(extractId(ch)).first();
    if (!order) return plain(200, "unknown_order");
    if (!(await logEventOnce(`creem:${evt.id}`, order.order_id, type, env))) return plain(200, "duplicate");

    const cents = Number(obj.refund_amount) || 0;
    const amtStr = `${Math.floor(cents / 100)}.${String(cents % 100).padStart(2, "0")}`;
    await env.DB.prepare(
      "INSERT OR IGNORE INTO rail_refunds (refund_key, order_id, amount, status, created_at) VALUES (?, ?, ?, 'SUCCESS', ?)",
    )
      .bind(`creem:${obj.id || evt.id}`, order.order_id, amtStr, isoNow())
      .run();

    const sumRow = await env.DB.prepare(
      "SELECT COALESCE(SUM(CAST(ROUND(CAST(amount AS REAL) * 100) AS INTEGER)), 0) AS cents FROM rail_refunds WHERE order_id = ? AND status = 'SUCCESS'",
    )
      .bind(order.order_id)
      .first();
    if (Number(sumRow?.cents || 0) >= (moneyToCents(order.amount) || 0)) {
      await env.DB.prepare(
        "UPDATE rail_orders SET status = 'REFUNDED', closed_at = ? WHERE order_id = ? AND status IN ('PAID', 'DISPUTED')",
      )
        .bind(isoNow(), order.order_id)
        .run();
    }
    return plain(200, "ok");
  }

  if (type === "dispute.created" || type === "chargeback.created") {
    const ch = obj.checkout;
    const orderId = (ch && typeof ch === "object" && ch.request_id) || obj.request_id || obj.metadata?.order_id || "";
    const txId = extractId(obj.order) || "";
    let order = null;
    if (orderId) {
      order = await env.DB.prepare("SELECT * FROM rail_orders WHERE order_id = ? AND rail = 'creem'").bind(orderId).first();
    } else if (txId) {
      order = await env.DB.prepare("SELECT * FROM rail_orders WHERE external_tx_id = ? AND rail = 'creem'").bind(txId).first();
    } else if (ch) {
      order = await env.DB.prepare("SELECT * FROM rail_orders WHERE session_id = ? AND rail = 'creem'").bind(extractId(ch)).first();
    }
    if (!order) return plain(200, "unknown_order");
    if (!(await logEventOnce(`creem:${evt.id}`, order.order_id, type, env))) return plain(200, "duplicate");

    await env.DB.prepare(
      "UPDATE rail_orders SET status = 'DISPUTED', closed_at = ? WHERE order_id = ? AND status IN ('PENDING', 'PAID')",
    )
      .bind(isoNow(), order.order_id)
      .run();
    await sendOwnerAlert(env, [`[RailCheckout] DISPUTE FROZEN`, `Order: ${order.order_id}`, `Item: ${order.product_id}`, `Amount: $${order.amount}`], fetcher);
    return plain(200, "ok");
  }

  await logEventOnce(`creem:${evt.id || isoNow()}`, obj.request_id || "", type, env);
  return plain(200, "ok");
}

function renderStatusHtml(title, innerHtml, autoRefresh = false) {
  const refresh = autoRefresh ? '<meta http-equiv="refresh" content="3">' : "";
  return new Response(
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">${refresh}<title>${escapeHtml(title)}</title><style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#0c0f14;color:#eef0f4;font:16px/1.6 system-ui,-apple-system,sans-serif}main{width:min(460px,calc(100% - 32px));padding:28px;background:#151a23;border:1px solid #262e3d;border-radius:16px}h1{margin:0 0 10px;font-size:21px}p{margin:0;color:#9aa3b2}a.btn{display:inline-block;margin-top:18px;padding:11px 18px;background:#f4f6fa;color:#0c0f14;text-decoration:none;border-radius:10px;font-weight:600}</style></head><body><main><h1>${escapeHtml(title)}</h1>${innerHtml}</main></body></html>`,
    { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } },
  );
}

export async function renderCreemReturn(url, env) {
  const orderId = url.searchParams.get("o") || "";
  const token = url.searchParams.get("t") || "";
  const order = await env.DB.prepare("SELECT * FROM rail_orders WHERE order_id = ? AND rail = 'creem'")
    .bind(orderId)
    .first();
  if (!order) {
    return renderStatusHtml("Verifying payment", "<p>Confirming your session. This page refreshes automatically.</p>", true);
  }
  const product = findProduct(order.product_id);
  const validToken = token && (await timingSafeEqualStr(order.download_token, token));
  if (order.status === "PAID" && validToken && product) {
    const targetHref =
      product.kind === "entitlement"
        ? `${product.returnUrl}?order=${encodeURIComponent(order.order_id)}&token=${encodeURIComponent(order.download_token)}`
        : `${env.PUBLIC_BASE}/v1/download/${encodeURIComponent(order.order_id)}?token=${encodeURIComponent(order.download_token)}`;
    const btnText =
      product.kind === "entitlement"
        ? product.unlockLabelEn || "Return & unlock access"
        : product.downloadLabelEn || "Download your file";
    return renderStatusHtml(
      "Payment confirmed",
      `<p>Keep your receipt ID (<code>${escapeHtml(order.external_tx_id || order.order_id)}</code>) to restore access anytime.</p><a class="btn" href="${escapeHtml(targetHref)}">${escapeHtml(btnText)}</a>`,
    );
  }
  if (order.status === "REFUNDED" || order.status === "DISPUTED") {
    return renderStatusHtml("Order inactive", "<p>This payment has been refunded or placed under dispute.</p>");
  }
  return renderStatusHtml(
    "Confirming payment",
    "<p>Waiting for signed webhook settlement. Refreshing automatically every 3 seconds.</p>",
    true,
  );
}
