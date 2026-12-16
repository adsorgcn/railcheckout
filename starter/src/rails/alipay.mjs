import { buildUrl } from "../app.mjs";
import { findSku, quoteCny } from "../goods.mjs";
import { toCents, toMoney2 } from "../money.mjs";
import { sendOwnerAlert } from "../notify.mjs";
import { page } from "../pages.mjs";
import {
  constantTimeEqual,
  makeTicket,
  newAccessKey,
  newOrderId,
  openTicket,
  signAlipay,
  signingSecret,
  verifyAlipay,
} from "../sign.mjs";
import {
  closeAlipay,
  getOrder,
  openOrder,
  recordEvent,
  recordRefund,
  settle,
} from "../store.mjs";

const ALIPAY_TTL_MS = 30 * 60 * 1000;
const PLAIN_HEADERS = { "Content-Type": "text/plain; charset=utf-8" };

function plain(body, status = 200) {
  return new Response(body, { status, headers: PLAIN_HEADERS });
}

function isMobileAgent(request) {
  const ua = request?.headers?.get("user-agent") || "";
  return /(Android|iPhone|iPad|iPod|Mobile)/i.test(ua);
}

function extractClientIp(request) {
  const raw = (request?.headers?.get("CF-Connecting-IP") || "").trim();
  return /^[0-9a-fA-F:.]{3,45}$/.test(raw) ? raw : "";
}

function formatShanghaiTime(date = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const byType = {};
  for (const p of parts) byType[p.type] = p.value;
  return `${byType.year}-${byType.month}-${byType.day} ${byType.hour}:${byType.minute}:${byType.second}`;
}

// Check whether the CNY Alipay rail has all five required settings configured.
export function alipayOn(env) {
  return Boolean(
    typeof env?.ALIPAY_APP_ID === "string" &&
      env.ALIPAY_APP_ID.trim() &&
      typeof env?.ALIPAY_MERCHANT_PRIVATE_KEY === "string" &&
      env.ALIPAY_MERCHANT_PRIVATE_KEY.trim() &&
      typeof env?.ALIPAY_PLATFORM_PUBLIC_KEY === "string" &&
      env.ALIPAY_PLATFORM_PUBLIC_KEY.trim() &&
      typeof env?.ALIPAY_GATEWAY_URL === "string" &&
      env.ALIPAY_GATEWAY_URL.trim() &&
      typeof env?.SITE_BASE === "string" &&
      env.SITE_BASE.trim(),
  );
}

// Issue a stateless 30-minute signed Alipay confirmation URL without writing to D1.
export async function beginAlipay(sku, env, reuse = {}) {
  if (!alipayOn(env)) return null;
  const item = findSku(sku);
  if (!item) return null;
  const { cny: amount } = quoteCny(item, env);
  if (!amount) return null;

  const reuseId =
    typeof reuse?.orderId === "string" && reuse.orderId.startsWith("rc") && reuse.orderId.length >= 8
      ? reuse.orderId
      : "";
  const reuseKey =
    typeof reuse?.key === "string" && reuse.key.startsWith("ak_") && reuse.key.length >= 16
      ? reuse.key
      : "";
  const orderId = reuseId && reuseKey ? reuseId : newOrderId();
  const key = reuseId && reuseKey ? reuseKey : newAccessKey();

  const exp = Date.now() + ALIPAY_TTL_MS;
  const ticket = await makeTicket(signingSecret(env), {
    o: orderId,
    sku: item.sku,
    amount,
    key,
    exp,
  });
  const url = buildUrl(env, ["alipay", "confirm", orderId], { s: ticket });

  return {
    orderId,
    key,
    rail: "alipay",
    amount,
    ccy: "CNY",
    url,
  };
}

// Materialize the Alipay order on confirmation visit and render the signed gateway POST form.
export async function alipayConfirm(id, url, env, request) {
  if (!alipayOn(env)) return plain("rail_off", 503);

  const rawTicket = url.searchParams.get("s") || "";
  const parsedTicket = rawTicket ? await openTicket(signingSecret(env), rawTicket) : null;
  let order = id ? await getOrder(env, id, "alipay") : null;

  if (!order) {
    if (!parsedTicket || parsedTicket.o !== id || !findSku(parsedTicket.sku)) {
      return plain("not_found", 404);
    }
    const now = Date.now();
    await openOrder(env, {
      id: parsedTicket.o,
      access_key: parsedTicket.key,
      sku: parsedTicket.sku,
      rail: "alipay",
      ccy: "CNY",
      amount: parsedTicket.amount,
      created_at: new Date(now).toISOString(),
      expires_at: new Date(now + ALIPAY_TTL_MS).toISOString(),
    });
    order = await getOrder(env, id, "alipay");
  }

  if (order.state === "paid") {
    const queryKey = url.searchParams.get("k") || "";
    const hasProof =
      (parsedTicket &&
        parsedTicket.o === order.id &&
        (await constantTimeEqual(order.access_key, parsedTicket.key))) ||
      (queryKey && (await constantTimeEqual(order.access_key, queryKey)));
    const doneUrl = hasProof
      ? new URL(buildUrl(env, "/alipay/done", { o: order.id, k: order.access_key }))
      : url;
    return alipayDone(doneUrl, env);
  }

  const createdMs = Date.parse(order.created_at);
  if (order.state !== "open" || !Number.isFinite(createdMs) || Date.now() - createdMs > ALIPAY_TTL_MS) {
    return page("expired", "zh", { status: 410 });
  }

  const item = findSku(order.sku);
  const mobile = isMobileAgent(request);
  const clientIp = extractClientIp(request);
  const subject = item?.titleZh || item?.title || order.sku;

  const biz = {
    out_trade_no: order.id,
    total_amount: order.amount,
    subject,
    product_code: mobile ? "QUICK_WAP_WAY" : "FAST_INSTANT_TRADE_PAY",
    timeout_express: "30m",
  };
  if (!mobile) {
    biz.integration_type = "PCWEB";
  }
  if (clientIp) {
    biz.business_params = JSON.stringify({ mc_create_trade_ip: clientIp });
  }

  const returnUrl = buildUrl(env, "/alipay/done", { o: order.id, k: order.access_key });
  const notifyUrl = typeof env.ALIPAY_CALLBACK_URL === "string" ? env.ALIPAY_CALLBACK_URL.trim() : "";

  const params = {
    app_id: env.ALIPAY_APP_ID.trim(),
    method: mobile ? "alipay.trade.wap.pay" : "alipay.trade.page.pay",
    format: "JSON",
    charset: "utf-8",
    sign_type: "RSA2",
    timestamp: formatShanghaiTime(),
    version: "1.0",
    return_url: returnUrl,
    biz_content: JSON.stringify(biz),
  };
  if (notifyUrl) {
    params.notify_url = notifyUrl;
  }
  params.sign = await signAlipay(params, env.ALIPAY_MERCHANT_PRIVATE_KEY);

  return page("confirm", "zh", {
    itemTitle: subject,
    orderId: order.id,
    amount: `${order.amount} CNY`,
    formAction: env.ALIPAY_GATEWAY_URL.trim(),
    fields: params,
  });
}

// Verify and process Alipay form-encoded asynchronous payment and refund notifications.
export async function onAlipayNotify(request, env, fetcher = fetch) {
  if (!alipayOn(env)) return plain("fail", 503);

  const rawBody = await request.text();
  const form = new URLSearchParams(rawBody);
  const params = {};
  for (const [k, v] of form.entries()) {
    params[k] = v;
  }

  if (!(await verifyAlipay(params, env.ALIPAY_PLATFORM_PUBLIC_KEY))) {
    return plain("fail", 400);
  }
  if ((params.app_id || "").trim() !== env.ALIPAY_APP_ID.trim()) {
    return plain("fail", 400);
  }
  const expectedSeller = typeof env.ALIPAY_SELLER_ID === "string" ? env.ALIPAY_SELLER_ID.trim() : "";
  if (expectedSeller && (params.seller_id || "").trim() !== expectedSeller) {
    return plain("fail", 400);
  }

  const outTradeNo = (params.out_trade_no || "").trim();
  const order = outTradeNo ? await getOrder(env, outTradeNo, "alipay") : null;
  if (!order) return plain("fail", 404);

  const normalizedTotal = toMoney2(params.total_amount);
  if (!normalizedTotal || normalizedTotal !== order.amount) {
    return plain("fail", 400);
  }

  const tradeStatus = (params.trade_status || "").trim();
  const orderCents = toCents(order.amount) || 0;
  const refundFeeCents =
    params.refund_fee !== undefined && params.refund_fee !== ""
      ? (toCents(params.refund_fee) ?? 0)
      : 0;

  if (tradeStatus === "TRADE_CLOSED" || (orderCents > 0 && refundFeeCents >= orderCents)) {
    const suffix =
      (params.out_biz_no || "").trim() ||
      (params.notify_id || "").trim() ||
      order.id;
    const refundAmount = toMoney2(params.refund_fee) || order.amount;
    await recordRefund(env, `alipay:refund:${suffix}`, order.id, refundAmount);
    const terminalState = order.paid_at ? "refunded" : "void";
    await closeAlipay(env, order.id, terminalState);
    return plain("success", 200);
  }

  if (tradeStatus !== "TRADE_SUCCESS" && tradeStatus !== "TRADE_FINISHED") {
    return plain("success", 200);
  }

  const tradeNo = (params.trade_no || "").trim();
  if (!tradeNo) return plain("fail", 400);

  const updated = await settle(env, order.id, "alipay", tradeNo, "paid");
  if (!updated) {
    const latest = await getOrder(env, order.id, "alipay");
    if (!latest || (latest.provider_ref && latest.provider_ref !== tradeNo)) {
      return plain("fail", 500);
    }
  }

  const notifyId = (params.notify_id || "").trim();
  if (notifyId) {
    await recordEvent(env, `alipay:${notifyId}`, order.id, tradeStatus);
  }
  if (updated) {
    await sendOwnerAlert(
      env,
      [
        "[RailCheckout] Alipay Paid",
        `Order: ${order.id}`,
        `SKU: ${order.sku}`,
        `Amount: ${order.amount} CNY`,
        `Trade: ${tradeNo}`,
      ],
      fetcher,
    );
  }
  return plain("success", 200);
}

// Render the Chinese return page after Alipay synchronous browser redirect.
export async function alipayDone(url, env) {
  const id = url.searchParams.get("o") || url.searchParams.get("out_trade_no") || "";
  const key = url.searchParams.get("k") || "";
  const order = id ? await getOrder(env, id, "alipay") : null;
  if (!order) return page("waiting", "zh", {});

  const keyValid = key ? await constantTimeEqual(order.access_key, key) : false;
  if (!keyValid) return page("waiting", "zh", {});

  const item = findSku(order.sku);
  const title = item?.titleZh || item?.title || order.sku;

  if (order.state === "paid" && item) {
    const ctaUrl =
      item.kind === "pass"
        ? buildUrl(item.backUrl, "", { o: order.id, k: order.access_key })
        : buildUrl(env, ["api", "file", order.id], { k: order.access_key });
    return page("paid", "zh", {
      itemTitle: title,
      ref: order.provider_ref || order.id,
      ctaLabel: item.ctaZh,
      ctaUrl,
    });
  }
  if (order.state === "refunded") {
    return page("refunded", "zh", { itemTitle: title });
  }
  return page("waiting", "zh", { itemTitle: title });
}
