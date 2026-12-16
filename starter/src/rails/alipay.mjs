// Rail 2: China CNY via Zero-Dependency Alipay RSA2 (Desktop PCWEB + Mobile WAP)
// - Pure WebCrypto RSASSA-PKCS1-v1_5 + SHA-256 (auto-wraps raw non-Java PKCS#1 keys)
// - Stateless pre-order HMAC ticket prevents D1 bot spam before buyer confirmation
// - Full refund revocation: handles TRADE_CLOSED / full refund_fee to revoke access

import { findProduct, normalizeMoney, quoteCnyPrice, moneyToCents } from "../products.mjs";
import {
  generateOrderId,
  generateAccessToken,
  resolveTicketSecret,
  createSignedTicket,
  openSignedTicket,
  signAlipayParams,
  verifyAlipayNotifySig,
  timingSafeEqualStr,
  escapeHtml,
} from "../crypto.mjs";
import { sendOwnerAlert } from "../notify.mjs";

const ORDER_TTL_MIN = 30;
const isoNow = () => new Date().toISOString();

export function isAlipayConfigured(env) {
  return Boolean(
    env?.ALIPAY_APP_ID &&
      env?.ALIPAY_PRIVATE_KEY &&
      env?.ALIPAY_PUBLIC_KEY &&
      env?.ALIPAY_GATEWAY &&
      env?.PUBLIC_BASE,
  );
}

function isMobileUa(request) {
  const ua = request?.headers?.get?.("user-agent") || "";
  return /Android|iPhone|iPad|iPod|Mobile/i.test(ua);
}

function extractConnectingIp(request) {
  const ip = request?.headers?.get?.("CF-Connecting-IP") || "";
  return /^[0-9a-fA-F:.]{3,45}$/.test(ip) ? ip : "";
}

function formatShanghaiTime(date = new Date()) {
  const parts = new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).formatToParts(date);
  const pick = (t) => parts.find((p) => p.type === t)?.value || "00";
  return `${pick("year")}-${pick("month")}-${pick("day")} ${pick("hour")}:${pick("minute")}:${pick("second")}`;
}

export async function startAlipayDraft(productId, env, reuse = {}) {
  if (!isAlipayConfigured(env)) return null;
  const product = findProduct(productId);
  if (!product) return null;

  const quote = await quoteCnyPrice(product, env);
  if (!quote.cny) return null;
  const amount = normalizeMoney(quote.cny.toFixed(2));
  const orderId =
    typeof reuse.orderId === "string" && reuse.orderId.startsWith("AP")
      ? reuse.orderId
      : generateOrderId("AP");
  const token =
    typeof reuse.token === "string" && reuse.token.startsWith("rc_")
      ? reuse.token
      : generateAccessToken();

  const ticket = await createSignedTicket(resolveTicketSecret(env), {
    o: orderId,
    item: product.id,
    amount,
    token,
    exp: Date.now() + ORDER_TTL_MIN * 60000,
  });

  return {
    orderId,
    token,
    rail: "alipay",
    amount,
    currency: "CNY",
    url: `${env.PUBLIC_BASE}/pay/alipay/go/${encodeURIComponent(orderId)}?k=${encodeURIComponent(ticket)}`,
  };
}

export async function renderAlipayConfirmPage(orderId, url, env, request) {
  if (!isAlipayConfigured(env)) return new Response("Alipay rail not configured", { status: 503 });
  const rawTicket = url.searchParams.get("k") || "";

  let order = await env.DB.prepare("SELECT * FROM rail_orders WHERE order_id = ? AND rail = 'alipay'")
    .bind(orderId)
    .first();

  if (!order) {
    const draft = await openSignedTicket(resolveTicketSecret(env), rawTicket);
    if (!draft || draft.o !== orderId) {
      return new Response("Invalid or expired checkout ticket.", { status: 404 });
    }
    const createdAt = isoNow();
    const expiresAt = new Date(Date.now() + ORDER_TTL_MIN * 60000).toISOString();
    await env.DB.prepare(
      "INSERT OR IGNORE INTO rail_orders (order_id, download_token, product_id, rail, currency, amount, status, created_at, expires_at) VALUES (?, ?, ?, 'alipay', 'CNY', ?, 'PENDING', ?, ?)",
    )
      .bind(draft.o, draft.token, draft.item, draft.amount, createdAt, expiresAt)
      .run();
    order = await env.DB.prepare("SELECT * FROM rail_orders WHERE order_id = ?").bind(draft.o).first();
  }

  const product = findProduct(order.product_id);
  if (!product) return new Response("Unknown product", { status: 404 });
  if (order.status === "PAID") {
    return renderAlipayReturn(
      new URL(`${env.PUBLIC_BASE}/pay/alipay/return?o=${encodeURIComponent(order.order_id)}&t=${encodeURIComponent(order.download_token)}`),
      env,
    );
  }
  if (order.status !== "PENDING" || Date.now() - Date.parse(order.created_at) > ORDER_TTL_MIN * 60000) {
    return new Response("Order expired. Please start a fresh checkout.", { status: 410 });
  }

  const mobile = isMobileUa(request);
  const buyerIp = extractConnectingIp(request);
  const bizContent = {
    out_trade_no: order.order_id,
    total_amount: order.amount,
    subject: product.subject || product.nameZh || product.name,
    product_code: mobile ? "QUICK_WAP_WAY" : "FAST_INSTANT_TRADE_PAY",
    timeout_express: `${ORDER_TTL_MIN}m`,
    ...(mobile ? {} : { integration_type: "PCWEB" }),
    ...(buyerIp ? { business_params: JSON.stringify({ mc_create_trade_ip: buyerIp }) } : {}),
  };

  const params = {
    app_id: env.ALIPAY_APP_ID,
    method: mobile ? "alipay.trade.wap.pay" : "alipay.trade.page.pay",
    format: "JSON",
    charset: "utf-8",
    sign_type: "RSA2",
    timestamp: formatShanghaiTime(),
    version: "1.0",
    return_url: `${env.PUBLIC_BASE}/pay/alipay/return?o=${encodeURIComponent(order.order_id)}&t=${encodeURIComponent(order.download_token)}`,
    biz_content: JSON.stringify(bizContent),
  };
  if (env.ALIPAY_NOTIFY_URL) params.notify_url = env.ALIPAY_NOTIFY_URL.trim();
  params.sign = await signAlipayParams(params, env.ALIPAY_PRIVATE_KEY);

  const hiddenInputs = Object.entries(params)
    .map(([k, v]) => `<input type="hidden" name="${escapeHtml(k)}" value="${escapeHtml(v)}">`)
    .join("");

  const html = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>确认订单 · ${escapeHtml(product.nameZh || product.name)}</title><style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#0c0f14;color:#eef0f4;font:16px/1.6 -apple-system,"PingFang SC",sans-serif}main{width:min(440px,calc(100% - 32px));background:#151a23;border:1px solid #262e3d;border-radius:16px;padding:28px}h1{font-size:20px;margin:0 0 8px}dl{border-top:1px solid #262e3d;margin:18px 0}dl div{display:flex;justify-content:space-between;padding:10px 0;border-bottom:1px solid #262e3d}dt{color:#9aa3b2}dd{margin:0;font-weight:600}.amt{font-size:26px;font-weight:700;color:#38bdf8}button{width:100%;height:48px;border:0;border-radius:10px;background:#1677ff;color:#fff;font:600 16px sans-serif;cursor:pointer}button:hover{background:#0e5fd8}.note{margin-top:12px;text-align:center;font-size:13px;color:#9aa3b2}</style></head><body><main><h1>确认支付宝订单</h1><dl><div><dt>商品</dt><dd>${escapeHtml(product.nameZh || product.name)}</dd></div><div><dt>订单号</dt><dd style="font-size:13px">${escapeHtml(order.order_id)}</dd></div><div><dt>应付金额</dt><dd class="amt">¥${escapeHtml(order.amount)}</dd></div></dl><form method="post" action="${escapeHtml(env.ALIPAY_GATEWAY)}">${hiddenInputs}<button type="submit">前往支付宝付款</button></form><p class="note">支持电脑扫码或手机拉起支付宝 · ${ORDER_TTL_MIN} 分钟内有效</p></main></body></html>`;
  return new Response(html, {
    headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" },
  });
}

export async function processAlipayNotify(request, env, fetcher = fetch) {
  if (!isAlipayConfigured(env)) return new Response("fail", { status: 503 });
  const formText = await request.text();
  const params = Object.fromEntries(new URLSearchParams(formText));

  if (!(await verifyAlipayNotifySig(params, env.ALIPAY_PUBLIC_KEY))) {
    return new Response("fail", { status: 400 });
  }
  if (params.app_id !== env.ALIPAY_APP_ID) return new Response("fail", { status: 400 });
  if (env.ALIPAY_SELLER_ID && params.seller_id !== env.ALIPAY_SELLER_ID) {
    return new Response("fail", { status: 400 });
  }

  const order = await env.DB.prepare("SELECT * FROM rail_orders WHERE order_id = ? AND rail = 'alipay'")
    .bind(params.out_trade_no || "")
    .first();
  if (!order) return new Response("fail", { status: 404 });

  const paidAmt = normalizeMoney(params.total_amount);
  if (!paidAmt || paidAmt !== order.amount) return new Response("fail", { status: 400 });

  const status = String(params.trade_status || "");
  const tradeNo = String(params.trade_no || "").trim();

  // Handle full refund / trade closure revocation so refunded buyers cannot keep downloading!
  const refundFeeCents = moneyToCents(params.refund_fee) || 0;
  const orderCents = moneyToCents(order.amount) || 0;
  if (status === "TRADE_CLOSED" || (refundFeeCents >= orderCents && orderCents > 0)) {
    const refundKey = `alipay:refund:${params.out_biz_no || params.notify_id || order.order_id}`;
    await env.DB.prepare(
      "INSERT OR IGNORE INTO rail_refunds (refund_key, order_id, amount, status, created_at) VALUES (?, ?, ?, 'SUCCESS', ?)",
    )
      .bind(refundKey, order.order_id, normalizeMoney(params.refund_fee) || order.amount, isoNow())
      .run();

    const target = order.paid_at ? "REFUNDED" : "EXPIRED";
    await env.DB.prepare(
      "UPDATE rail_orders SET status = ?, closed_at = ? WHERE order_id = ? AND rail = 'alipay'",
    )
      .bind(target, isoNow(), order.order_id)
      .run();

    return new Response("success", { status: 200, headers: { "Content-Type": "text/plain" } });
  }

  if (status !== "TRADE_SUCCESS" && status !== "TRADE_FINISHED") {
    return new Response("success", { status: 200, headers: { "Content-Type": "text/plain" } });
  }
  if (!tradeNo) return new Response("fail", { status: 400 });

  const upd = await env.DB.prepare(
    `UPDATE rail_orders
     SET status = 'PAID', external_tx_id = ?, paid_at = ?, closed_at = NULL
     WHERE order_id = ?
       AND rail = 'alipay'
       AND status IN ('PENDING', 'EXPIRED')
       AND paid_at IS NULL
       AND external_tx_id IS NULL`,
  )
    .bind(tradeNo, isoNow(), order.order_id)
    .run();

  if (params.notify_id) {
    await env.DB.prepare(
      "INSERT OR IGNORE INTO rail_events (event_key, order_id, event_type, created_at) VALUES (?, ?, ?, ?)",
    )
      .bind(`alipay:${params.notify_id}`, order.order_id, status, isoNow())
      .run();
  }

  if ((upd.meta?.changes || 0) > 0) {
    await sendOwnerAlert(env, [`[RailCheckout] CNY Paid`, `Order: ${order.order_id}`, `Item: ${order.product_id}`, `Amount: ¥${order.amount}`, `Alipay Trade: ${tradeNo}`], fetcher);
  }

  return new Response("success", { status: 200, headers: { "Content-Type": "text/plain" } });
}

export async function renderAlipayReturn(url, env) {
  const orderId = url.searchParams.get("o") || url.searchParams.get("out_trade_no") || "";
  const token = url.searchParams.get("t") || "";
  const order = await env.DB.prepare("SELECT * FROM rail_orders WHERE order_id = ? AND rail = 'alipay'")
    .bind(orderId)
    .first();
  const product = order && findProduct(order.product_id);
  const validToken = order && token && (await timingSafeEqualStr(order.download_token, token));

  if (order?.status === "PAID" && validToken && product) {
    const href =
      product.kind === "entitlement"
        ? `${product.returnUrl}?order=${encodeURIComponent(order.order_id)}&token=${encodeURIComponent(order.download_token)}`
        : `${env.PUBLIC_BASE}/v1/download/${encodeURIComponent(order.order_id)}?token=${encodeURIComponent(order.download_token)}`;
    const label =
      product.kind === "entitlement"
        ? product.unlockLabelZh || "返回应用激活权益"
        : product.downloadLabelZh || "立即下载文件";
    return new Response(
      `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>付款成功</title><style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#0c0f14;color:#eef0f4;font:16px/1.6 -apple-system,"PingFang SC",sans-serif}main{width:min(440px,calc(100% - 32px));padding:28px;background:#151a23;border:1px solid #262e3d;border-radius:16px}p{color:#9aa3b2}a.btn{display:inline-block;margin-top:16px;padding:11px 18px;background:#f4f6fa;color:#0c0f14;text-decoration:none;border-radius:10px;font-weight:600}</style></head><body><main><h1>付款已确认</h1><p>请保留支付宝账单交易号（<code>${escapeHtml(order.external_tx_id || order.order_id)}</code>），换设备可随时自助找回。</p><a class="btn" href="${escapeHtml(href)}">${escapeHtml(label)}</a></main></body></html>`,
      { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } },
    );
  }

  if (order?.status === "REFUNDED") {
    return new Response(
      `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>订单已退款</title><body style="background:#0c0f14;color:#eef0f4;font:16px/1.6 sans-serif;padding:40px;text-align:center"><h2>该订单已退款关闭</h2></body></html>`,
      { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } },
    );
  }

  return new Response(
    `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta http-equiv="refresh" content="3"><title>正在确认付款</title><body style="background:#0c0f14;color:#eef0f4;font:16px/1.6 sans-serif;padding:40px;text-align:center"><h2>正在等待支付宝异步回调确认…</h2><p style="color:#9aa3b2">每 3 秒自动刷新一次。</p></body></html>`,
    { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } },
  );
}
