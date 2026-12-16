// 403-Gated R2 Delivery, Entitlement Checks, Product-Isolated Order Recovery & Admin Gift Links

import { findProduct } from "./products.mjs";
import {
  timingSafeEqualStr,
  digestClientIp,
  resolveTicketSecret,
  generateOrderId,
  generateAccessToken,
} from "./crypto.mjs";

const DAILY_RECOVERY_FAIL_LIMIT = 20;
const isoNow = () => new Date().toISOString();
const utcDatePrefix = () => isoNow().slice(0, 10);

export async function loadVerifiedPaidOrder(orderId, token, requiredProductId, env) {
  if (!orderId || !token) return null;
  const order = await env.DB.prepare("SELECT * FROM rail_orders WHERE order_id = ?")
    .bind(orderId)
    .first();
  if (!order || order.status !== "PAID") return null;
  if (requiredProductId && order.product_id !== requiredProductId) return null;
  if (!(await timingSafeEqualStr(order.download_token, token))) return null;
  return order;
}

export async function serveProtectedDownload(orderId, token, env, customLoader) {
  const order = await loadVerifiedPaidOrder(orderId, token, null, env);
  if (!order) {
    return Response.json({ error: "payment_required" }, { status: 403 });
  }
  const product = findProduct(order.product_id);
  if (!product || product.kind !== "download") {
    return Response.json({ error: "not_downloadable" }, { status: 404 });
  }
  const obj = customLoader
    ? await customLoader(product, env)
    : env.FILES_BUCKET
      ? await env.FILES_BUCKET.get(product.assetKey)
      : null;
  if (!obj) {
    return Response.json({ error: "asset_not_uploaded" }, { status: 500 });
  }
  const stream = obj.body ?? obj;
  return new Response(stream, {
    status: 200,
    headers: {
      "Content-Type": product.contentType || "application/octet-stream",
      "Content-Disposition": `attachment; filename="${product.filename}"`,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

export async function verifyEntitlementAccess(orderId, token, productId, env) {
  const order = await loadVerifiedPaidOrder(orderId, token, productId, env);
  if (!order) {
    return Response.json({ unlocked: false }, { status: 403 });
  }
  return Response.json({
    unlocked: true,
    productId: order.product_id,
    orderId: order.order_id,
    rail: order.rail,
    paidAt: order.paid_at,
  });
}

// Self-service order recovery by Creem order ID, Alipay trade_no, blockchain tx_hash, or order_id.
// Strictly scoped to productId so a buyer of a $5 item can NEVER recover a $49 item.
export async function recoverPaidAccess(request, env) {
  let body;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "invalid_json" }, { status: 400 });
  }
  const productId = String(body?.productId || body?.itemId || "").trim();
  const receiptRef = String(body?.receiptRef || body?.orderRef || "").trim().replace(/\s+/g, "");
  const product = findProduct(productId);
  if (!product) return Response.json({ error: "unknown_product" }, { status: 400 });

  const ip = request.headers.get("CF-Connecting-IP") || "local";
  const ipDigest = await digestClientIp(ip, resolveTicketSecret(env));
  const attempts = await env.DB.prepare(
    "SELECT COUNT(*) AS cnt FROM rail_recovery_limiter WHERE ip_digest = ? AND created_at >= ?",
  )
    .bind(ipDigest, utcDatePrefix())
    .first();
  if (Number(attempts?.cnt || 0) >= DAILY_RECOVERY_FAIL_LIMIT) {
    return Response.json({ error: "rate_limited" }, { status: 429 });
  }

  let order = null;
  if (/^[A-Za-z0-9_+/=-]{8,96}$/.test(receiptRef)) {
    order = await env.DB.prepare(
      "SELECT * FROM rail_orders WHERE product_id = ? AND status = 'PAID' AND (order_id = ? OR external_tx_id = ?) LIMIT 1",
    )
      .bind(product.id, receiptRef, receiptRef)
      .first();
  }

  if (!order) {
    await env.DB.prepare(
      "INSERT INTO rail_recovery_limiter (ip_digest, created_at) VALUES (?, ?)",
    )
      .bind(ipDigest, isoNow())
      .run();
    return Response.json({ error: "not_found" }, { status: 404 });
  }

  const downloadUrl =
    product.kind === "download"
      ? `${env.PUBLIC_BASE}/v1/download/${encodeURIComponent(order.order_id)}?token=${encodeURIComponent(order.download_token)}`
      : null;

  return Response.json({
    ok: true,
    productId: order.product_id,
    orderId: order.order_id,
    token: order.download_token,
    downloadUrl,
  });
}

export async function issueGiftAccess(productId, env) {
  const product = findProduct(productId);
  if (!product) return null;
  const orderId = generateOrderId("GF");
  const token = generateAccessToken();
  const ts = isoNow();
  await env.DB.prepare(
    "INSERT INTO rail_orders (order_id, download_token, product_id, rail, currency, amount, status, external_tx_id, created_at, paid_at) VALUES (?, ?, ?, 'gift', 'USD', '0.00', 'PAID', ?, ?, ?)",
  )
    .bind(orderId, token, product.id, `gift_${orderId}`, ts, ts)
    .run();
  return {
    orderId,
    token,
    productId: product.id,
    accessUrl:
      product.kind === "download"
        ? `${env.PUBLIC_BASE}/v1/download/${encodeURIComponent(orderId)}?token=${encodeURIComponent(token)}`
        : `${product.returnUrl}?order=${encodeURIComponent(orderId)}&token=${encodeURIComponent(token)}`,
  };
}
