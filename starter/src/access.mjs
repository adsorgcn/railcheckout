import { buildUrl } from "./app.mjs";
import { findSku } from "./goods.mjs";
import { constantTimeEqual, ipDigest, newAccessKey, newOrderId, signingSecret } from "./sign.mjs";
import {
  findPaidByRef,
  getOrder,
  openOrder,
  recordMiss,
  restoreMisses,
  settle,
} from "./store.mjs";

const REF_PATTERN = /^[A-Za-z0-9_+/=-]{8,96}$/;
const DAILY_MISS_CAP = 20;

function utcDayStartIso(date = new Date()) {
  return new Date(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()),
  ).toISOString();
}

function safeFileName(raw) {
  return String(raw || "download.bin").replace(/["\\\r\n]/g, "_");
}

// Load an order only if it is in paid state, matches optional sku, and passes constant-time key verification.
export async function loadPaid(env, id, key, sku) {
  if (!id || !key || typeof id !== "string" || typeof key !== "string") return null;
  const order = await getOrder(env, id);
  if (!order || order.state !== "paid") return null;
  if (sku && order.sku !== sku) return null;
  if (!(await constantTimeEqual(order.access_key, key))) return null;
  return order;
}

// Stream a paid file SKU from the injected loader or R2 FILES binding with strict security headers.
export async function serveFile(id, key, env, loader) {
  const order = await loadPaid(env, id, key);
  if (!order) {
    return Response.json({ error: "need_payment" }, { status: 403 });
  }
  const item = findSku(order.sku);
  if (!item || item.kind !== "file" || !item.fileKey) {
    return Response.json({ error: "not_a_file" }, { status: 404 });
  }

  let stored = null;
  if (typeof loader === "function") {
    stored = await loader(item.fileKey, item, env);
  } else if (env?.FILES && typeof env.FILES.get === "function") {
    stored = await env.FILES.get(item.fileKey);
  }
  if (!stored) {
    return Response.json({ error: "file_missing" }, { status: 500 });
  }

  const body = typeof stored === "object" && "body" in stored ? stored.body : stored;
  if (body === null || body === undefined) {
    return Response.json({ error: "file_missing" }, { status: 500 });
  }

  return new Response(body, {
    status: 200,
    headers: {
      "Content-Type": item.mime || "application/octet-stream",
      "Content-Disposition": `attachment; filename="${safeFileName(item.fileName)}"`,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

// Verify whether an order ID and access key unlock a paid SKU.
export async function checkUnlock(id, key, sku, env) {
  const order = await loadPaid(env, id, key, sku);
  if (!order) {
    return Response.json({ unlocked: false }, { status: 403 });
  }
  return Response.json(
    {
      unlocked: true,
      sku: order.sku,
      orderId: order.id,
      rail: order.rail,
      paidAt: order.paid_at,
    },
    { status: 200 },
  );
}

// Restore a paid order by SKU and receipt reference with per-IP UTC daily miss throttling.
export async function restore(request, env) {
  let payload;
  try {
    payload = await request.json();
  } catch {
    return Response.json({ error: "bad_json" }, { status: 400 });
  }

  const item = findSku(payload?.sku);
  if (!item) {
    return Response.json({ error: "no_such_sku" }, { status: 400 });
  }

  const ref = typeof payload?.ref === "string" ? payload.ref.trim() : "";
  const clientIp = (request.headers.get("CF-Connecting-IP") || "").trim() || "local";
  const digest = await ipDigest(clientIp, signingSecret(env));
  const missesToday = await restoreMisses(env, digest, utcDayStartIso());
  if (missesToday >= DAILY_MISS_CAP) {
    return Response.json({ error: "too_many_tries" }, { status: 429 });
  }

  const matched = REF_PATTERN.test(ref) ? await findPaidByRef(env, item.sku, ref) : null;
  if (!matched) {
    await recordMiss(env, digest);
    return Response.json({ error: "no_match" }, { status: 404 });
  }

  const fileUrl =
    item.kind === "file"
      ? buildUrl(env, ["api", "file", matched.id], { k: matched.access_key })
      : null;

  return Response.json(
    {
      ok: true,
      sku: item.sku,
      orderId: matched.id,
      key: matched.access_key,
      fileUrl,
    },
    { status: 200 },
  );
}

// Issue a zero-amount paid gift order for a SKU and return its immediate access URL.
export async function gift(sku, env) {
  const item = findSku(sku);
  if (!item) return null;

  const orderId = newOrderId();
  const key = newAccessKey();
  await openOrder(env, {
    id: orderId,
    access_key: key,
    sku: item.sku,
    rail: "gift",
    ccy: "USD",
    amount: "0.00",
  });
  await settle(env, orderId, "gift", `gift_${orderId}`, "paid");

  const accessUrl =
    item.kind === "pass"
      ? buildUrl(item.backUrl, "", { o: orderId, k: key })
      : buildUrl(env, ["api", "file", orderId], { k: key });

  return {
    orderId,
    key,
    sku: item.sku,
    accessUrl,
  };
}
