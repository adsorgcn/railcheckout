import { buildUrl } from "../app.mjs";
import { findSku, priceUsd } from "../goods.mjs";
import { toCents } from "../money.mjs";
import { sendOwnerAlert } from "../notify.mjs";
import { page } from "../pages.mjs";
import { constantTimeEqual, newAccessKey, newOrderId, verifyCardWebhook } from "../sign.mjs";
import {
  attachSession,
  freeze,
  getByRef,
  getBySession,
  getOrder,
  markRefunded,
  openOrder,
  recordEvent,
  recordRefund,
  refundedCents,
  settle,
  voidOrder,
} from "../store.mjs";

const CARD_TTL_MS = 30 * 60 * 1000;
const PLAIN_HEADERS = { "Content-Type": "text/plain; charset=utf-8" };

function plain(body, status = 200) {
  return new Response(body, { status, headers: PLAIN_HEADERS });
}

function resolveRemoteProduct(sku, env) {
  const raw = env?.CARD_SKU_MAP;
  if (!raw) return null;
  let mapping;
  try {
    mapping = typeof raw === "string" ? JSON.parse(raw) : raw;
  } catch {
    return null;
  }
  if (!mapping || typeof mapping !== "object" || !Object.hasOwn(mapping, sku)) return null;
  const prod = typeof mapping[sku] === "string" ? mapping[sku].trim() : "";
  return prod.startsWith("prod_") ? prod : null;
}

function centsToMoney2(cents) {
  const safe = Math.max(0, Math.trunc(cents));
  return `${Math.floor(safe / 100)}.${String(safe % 100).padStart(2, "0")}`;
}

function extractProductCode(obj) {
  if (typeof obj?.product === "string") return obj.product;
  if (typeof obj?.product?.id === "string") return obj.product.id;
  if (typeof obj?.order?.product === "string") return obj.order.product;
  if (typeof obj?.order?.product?.id === "string") return obj.order.product.id;
  return "";
}

// Check whether the USD card rail has all required environment settings.
export function cardOn(env) {
  return Boolean(
    typeof env?.CARD_API_KEY === "string" &&
      env.CARD_API_KEY.trim() &&
      typeof env?.CARD_WEBHOOK_SECRET === "string" &&
      env.CARD_WEBHOOK_SECRET.trim() &&
      typeof env?.SITE_BASE === "string" &&
      env.SITE_BASE.trim(),
  );
}

// Return the Creem API base URL from CARD_API_BASE or CARD_MODE.
export function apiBase(env) {
  const custom = typeof env?.CARD_API_BASE === "string" ? env.CARD_API_BASE.trim() : "";
  if (custom) return custom.replace(/\/+$/, "");
  return String(env?.CARD_MODE || "").trim() === "live"
    ? "https://api.creem.io/v1"
    : "https://test-api.creem.io/v1";
}

// Create or reuse a 30-minute card checkout session for a SKU.
export async function beginCard(sku, env, reuse = {}, fetcher = fetch) {
  if (!cardOn(env)) return null;
  const item = findSku(sku);
  const amount = priceUsd(item, env);
  const remoteProd = item ? resolveRemoteProduct(item.sku, env) : null;
  if (!item || !amount || !remoteProd) return null;

  if (reuse?.orderId && reuse?.key) {
    const prev = await getOrder(env, String(reuse.orderId), "card");
    if (
      prev &&
      prev.state === "open" &&
      prev.sku === item.sku &&
      prev.amount === amount &&
      prev.pay_url &&
      (await constantTimeEqual(prev.access_key, String(reuse.key)))
    ) {
      const createdMs = Date.parse(prev.created_at);
      const expiresMs = prev.expires_at ? Date.parse(prev.expires_at) : createdMs + CARD_TTL_MS;
      const now = Date.now();
      if (Number.isFinite(createdMs) && now - createdMs < CARD_TTL_MS && now < expiresMs) {
        return {
          orderId: prev.id,
          key: prev.access_key,
          rail: "card",
          amount: prev.amount,
          ccy: "USD",
          url: prev.pay_url,
        };
      }
    }
  }

  const orderId = newOrderId();
  const key = newAccessKey();
  const now = Date.now();
  await openOrder(env, {
    id: orderId,
    access_key: key,
    sku: item.sku,
    rail: "card",
    ccy: "USD",
    amount,
    created_at: new Date(now).toISOString(),
    expires_at: new Date(now + CARD_TTL_MS).toISOString(),
  });

  const successUrl = buildUrl(env, "/card/done", { o: orderId, k: key });
  const endpoint = buildUrl(apiBase(env), "/checkouts");

  try {
    const res = await fetcher(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": env.CARD_API_KEY.trim(),
      },
      body: JSON.stringify({
        product_id: remoteProd,
        request_id: orderId,
        success_url: successUrl,
        metadata: { order_id: orderId, sku: item.sku },
      }),
    });
    const payload = await res.json().catch(() => ({}));
    const sessionId = typeof payload?.id === "string" ? payload.id.trim() : "";
    const checkoutUrl = typeof payload?.checkout_url === "string" ? payload.checkout_url.trim() : "";
    if (!res.ok || !sessionId || !checkoutUrl) {
      await voidOrder(env, orderId);
      return { error: "session_failed" };
    }
    await attachSession(env, orderId, sessionId, checkoutUrl);
    return {
      orderId,
      key,
      rail: "card",
      amount,
      ccy: "USD",
      url: checkoutUrl,
    };
  } catch {
    await voidOrder(env, orderId);
    return { error: "session_failed" };
  }
}

// Verify and handle incoming Creem webhook events for checkout, refund, and dispute lifecycles.
export async function onCardWebhook(request, env, fetcher = fetch) {
  if (!cardOn(env)) return plain("rail_off", 503);
  const rawBody = await request.text();
  const sigHeader = request.headers.get("creem-signature") || "";
  if (!(await verifyCardWebhook(rawBody, sigHeader, env.CARD_WEBHOOK_SECRET))) {
    return plain("bad_signature", 401);
  }

  let body;
  try {
    body = JSON.parse(rawBody);
  } catch {
    return plain("bad_json", 400);
  }

  const eventId = typeof body?.id === "string" ? body.id.trim() : "";
  const eventKey = eventId ? `card:${eventId}` : "";
  const eventType = String(body?.eventType || body?.event_type || body?.type || "");
  const obj = body?.object && typeof body.object === "object" ? body.object : {};

  if (eventType === "checkout.completed") {
    const orderId = String(obj.request_id || obj.metadata?.order_id || "").trim();
    const order = orderId ? await getOrder(env, orderId, "card") : null;
    if (!order) return plain("ignored");

    const expectedProd = resolveRemoteProduct(order.sku, env);
    const actualProd = extractProductCode(obj);
    if (!expectedProd || actualProd !== expectedProd) return plain("ignored");
    if (obj.status !== "completed") return plain("ignored");
    if (obj.order?.status !== undefined && obj.order?.status !== null && obj.order.status !== "paid") {
      return plain("ignored");
    }

    const ref = String((typeof obj.order === "string" ? obj.order : obj.order?.id) || obj.id || "").trim();
    if (!ref) return plain("missing_ref", 400);

    const neededCents = toCents(order.amount) || 0;
    const priorRefundCents = await refundedCents(env, order.id);
    const targetState = neededCents > 0 && priorRefundCents >= neededCents ? "refunded" : "paid";

    const updated = await settle(env, order.id, "card", ref, targetState);
    if (!updated) {
      const latest = await getOrder(env, order.id, "card");
      if (
        !latest ||
        latest.provider_ref !== ref ||
        !["paid", "refunded", "frozen"].includes(latest.state)
      ) {
        return plain("conflict", 500);
      }
    } else if (targetState === "paid") {
      await sendOwnerAlert(
        env,
        [
          "[RailCheckout] Card Paid",
          `Order: ${order.id}`,
          `SKU: ${order.sku}`,
          `Amount: ${order.amount} USD`,
          `Ref: ${ref}`,
        ],
        fetcher,
      );
    }

    if (eventKey) {
      const inserted = await recordEvent(env, eventKey, order.id, eventType);
      return plain(inserted && updated ? "ok" : "duplicate");
    }
    return plain(updated ? "ok" : "duplicate");
  }

  if (eventType === "refund.created") {
    const idHint = String(
      obj.checkout?.request_id ||
        obj.request_id ||
        obj.checkout?.metadata?.order_id ||
        obj.metadata?.order_id ||
        "",
    ).trim();
    let order = idHint ? await getOrder(env, idHint, "card") : null;
    if (!order && obj.checkout?.id) {
      order = await getBySession(env, String(obj.checkout.id));
    }
    if (!order) return plain("ignored");

    if (eventKey) {
      const inserted = await recordEvent(env, eventKey, order.id, eventType);
      if (!inserted) return plain("duplicate");
    }

    const rawRefundCents = Number(obj.refund_amount);
    const refundAmt =
      Number.isFinite(rawRefundCents) && rawRefundCents >= 0
        ? centsToMoney2(Math.round(rawRefundCents))
        : order.amount;
    const refundId = String(obj.id || eventId || order.id).trim();
    await recordRefund(env, `card:${refundId}`, order.id, refundAmt);

    const totalRefunded = await refundedCents(env, order.id);
    const orderCents = toCents(order.amount) || 0;
    if (orderCents > 0 && totalRefunded >= orderCents) {
      await markRefunded(env, order.id);
    }
    return plain("ok");
  }

  if (eventType === "dispute.created" || eventType === "chargeback.created") {
    const idHint = String(
      obj.request_id ||
        obj.checkout?.request_id ||
        obj.metadata?.order_id ||
        obj.checkout?.metadata?.order_id ||
        "",
    ).trim();
    let order = idHint ? await getOrder(env, idHint, "card") : null;
    if (!order) {
      const refHint = String(
        (typeof obj.order === "string" ? obj.order : obj.order?.id) || obj.transaction?.order || "",
      ).trim();
      if (refHint) order = await getByRef(env, "card", refHint);
    }
    if (!order && obj.checkout?.id) {
      order = await getBySession(env, String(obj.checkout.id));
    }
    if (!order) return plain("ignored");

    if (eventKey) {
      const inserted = await recordEvent(env, eventKey, order.id, eventType);
      if (!inserted) return plain("duplicate");
    }

    await freeze(env, order.id);
    await sendOwnerAlert(
      env,
      [
        "[RailCheckout] Card Dispute Frozen",
        `Order: ${order.id}`,
        `SKU: ${order.sku}`,
        `Event: ${eventType}`,
      ],
      fetcher,
    );
    return plain("ok");
  }

  if (eventKey) {
    const inserted = await recordEvent(env, eventKey, null, eventType || "other");
    return plain(inserted ? "ok" : "duplicate");
  }
  return plain("ok");
}

// Render the English return page after a card checkout redirect.
export async function cardDone(url, env) {
  const id = url.searchParams.get("o") || "";
  const key = url.searchParams.get("k") || "";
  const order = id ? await getOrder(env, id, "card") : null;
  if (!order) return page("waiting", "en", {});

  const keyValid = key ? await constantTimeEqual(order.access_key, key) : false;
  if (!keyValid) return page("waiting", "en", {});

  const item = findSku(order.sku);
  if (order.state === "paid" && item) {
    const ctaUrl =
      item.kind === "pass"
        ? buildUrl(item.backUrl, "", { o: order.id, k: order.access_key })
        : buildUrl(env, ["api", "file", order.id], { k: order.access_key });
    return page("paid", "en", {
      itemTitle: item.title || item.titleZh || item.sku,
      ref: order.provider_ref || order.id,
      ctaLabel: item.ctaEn,
      ctaUrl,
    });
  }
  if (order.state === "refunded" || order.state === "frozen") {
    return page("inactive", "en", {
      itemTitle: item?.title || item?.titleZh || order.sku,
    });
  }
  return page("waiting", "en", {
    itemTitle: item?.title || item?.titleZh || order.sku,
  });
}
