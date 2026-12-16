import { checkUnlock, gift, restore, serveFile } from "./access.mjs";
import { findSku, priceUsd, priceUsdt, quoteCny } from "./goods.mjs";
import { alipayConfirm, alipayDone, alipayOn, beginAlipay, onAlipayNotify } from "./rails/alipay.mjs";
import { beginCard, cardDone, cardOn, onCardWebhook } from "./rails/card.mjs";
import {
  checkDirectUsdtOrder,
  isUsdtConfigured,
  processBepusdtNotify,
  renderDirectUsdtCashier,
  renderUsdtReturn,
  startUsdtCheckout,
  sweepPendingUsdtOrders,
  switchDirectUsdtNetwork,
  usdtMode,
} from "./rails/usdt.mjs";
import { constantTimeEqual } from "./sign.mjs";
import { getOrder, ledger } from "./store.mjs";

function singleSegmentAfter(pathname, prefix) {
  if (!pathname.startsWith(prefix)) return null;
  const rest = pathname.slice(prefix.length);
  if (!rest || rest.includes("/")) return null;
  try {
    return decodeURIComponent(rest);
  } catch {
    return null;
  }
}

function resolveCorsHeaders(request, env) {
  const origin = request.headers.get("Origin") || "";
  const allowlist = String(env?.ORIGIN_ALLOWLIST || "")
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean);
  if (!origin) return {};
  if (allowlist.length > 0 && !allowlist.includes(origin)) return {};
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
    Vary: "Origin",
  };
}

function applyCors(response, corsHeaders) {
  const entries = Object.entries(corsHeaders);
  if (entries.length === 0) return response;
  const headers = new Headers(response.headers);
  for (const [k, v] of entries) headers.set(k, v);
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

async function isAdminAuthorized(request, env) {
  const expected = typeof env?.ADMIN_BEARER === "string" ? env.ADMIN_BEARER.trim() : "";
  if (!expected) return false;
  const header = (request.headers.get("Authorization") || "").trim();
  const match = /^Bearer\s+(.+)$/i.exec(header);
  if (!match) return false;
  return constantTimeEqual(expected, match[1].trim());
}

// Construct an encoded URL from SITE_BASE or an explicit base, path or path segments, and query object.
export function buildUrl(baseOrEnv, path = "", query = undefined) {
  const rawBase =
    typeof baseOrEnv === "string" ? baseOrEnv.trim() : String(baseOrEnv?.SITE_BASE || "").trim();
  const cleanBase = rawBase.replace(/\/+$/, "");
  const rawPath = Array.isArray(path)
    ? `/${path.map((part) => encodeURIComponent(String(part))).join("/")}`
    : String(path || "");
  const normPath = rawPath ? (rawPath.startsWith("/") ? rawPath : `/${rawPath}`) : "";
  const combined = `${cleanBase}${normPath}`;
  if (!query || typeof query !== "object") return combined;

  const isAbsolute = /^https?:\/\//i.test(combined);
  const target = new URL(combined || "/", "http://localhost");
  for (const [k, v] of Object.entries(query)) {
    if (v !== undefined && v !== null) {
      target.searchParams.set(k, String(v));
    }
  }
  return isAbsolute ? target.toString() : `${target.pathname}${target.search}`;
}

// Route an incoming HTTP request with optional injected fetcher and file loader for testing.
export async function handleRequest(request, env, _ctx, deps = {}) {
  const fetcher = deps.fetcher || fetch;
  const loader = deps.loader;
  const cors = resolveCorsHeaders(request, env);

  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: cors });
  }

  const url = new URL(request.url);
  const { pathname } = url;
  const method = request.method.toUpperCase();
  const finish = (res) => applyCors(res, cors);

  if (method === "GET" && pathname === "/health") {
    return finish(
      Response.json({
        ok: true,
        service: "railcheckout",
        rails: {
          card: cardOn(env),
          alipay: alipayOn(env),
          usdt: { enabled: isUsdtConfigured(env), mode: usdtMode(env) },
        },
      }),
    );
  }

  if (method === "GET" && pathname.startsWith("/api/quote/")) {
    const sku = singleSegmentAfter(pathname, "/api/quote/");
    const item = sku ? findSku(sku) : null;
    if (!item) {
      return finish(Response.json({ error: "no_such_sku" }, { status: 404 }));
    }
    const cnyQuote = quoteCny(item, env);
    return finish(
      Response.json({
        sku: item.sku,
        kind: item.kind,
        usd: priceUsd(item, env),
        usdt: priceUsdt(item, env),
        cny: cnyQuote.cny,
        regularCny: cnyQuote.regularCny,
        autoConverted: cnyQuote.autoConverted,
      }),
    );
  }

  if (method === "POST" && pathname === "/api/checkout") {
    let body;
    try {
      body = await request.json();
    } catch {
      return finish(Response.json({ error: "bad_json" }, { status: 400 }));
    }
    const sku = typeof body?.sku === "string" ? body.sku : "";
    const rail =
      body?.rail === undefined || body?.rail === null || body?.rail === ""
        ? "card"
        : String(body.rail);
    const reuse = { orderId: body?.orderId, key: body?.key };

    let session;
    if (rail === "card") {
      session = await beginCard(sku, env, reuse, fetcher);
    } else if (rail === "alipay") {
      session = await beginAlipay(sku, env, reuse);
    } else if (rail === "usdt") {
      session = await startUsdtCheckout(sku, env, { chain: body?.chain }, fetcher);
    } else {
      return finish(Response.json({ error: "rail_unknown" }, { status: 400 }));
    }

    if (session === null) {
      return finish(Response.json({ error: "rail_off" }, { status: 400 }));
    }
    if (session?.error) {
      return finish(Response.json({ error: session.error }, { status: 400 }));
    }
    return finish(Response.json(session, { status: 200 }));
  }

  if (method === "POST" && pathname === "/hooks/card") {
    return finish(await onCardWebhook(request, env, fetcher));
  }
  if (method === "GET" && pathname === "/card/done") {
    return finish(await cardDone(url, env));
  }

  if (method === "GET" && pathname.startsWith("/alipay/confirm/")) {
    const id = singleSegmentAfter(pathname, "/alipay/confirm/");
    if (!id) return finish(Response.json({ error: "not_found" }, { status: 404 }));
    return finish(await alipayConfirm(id, url, env, request));
  }
  if (method === "POST" && pathname === "/hooks/alipay") {
    return finish(await onAlipayNotify(request, env, fetcher));
  }
  if (method === "GET" && pathname === "/alipay/done") {
    return finish(await alipayDone(url, env));
  }

  if (method === "GET" && pathname.startsWith("/usdt/cashier/")) {
    const id = singleSegmentAfter(pathname, "/usdt/cashier/");
    if (!id) return finish(Response.json({ error: "not_found" }, { status: 404 }));
    return finish(await renderDirectUsdtCashier(id, url, env));
  }
  if (method === "POST" && pathname.startsWith("/usdt/switch/")) {
    const id = singleSegmentAfter(pathname, "/usdt/switch/");
    if (!id) return finish(Response.json({ error: "not_found" }, { status: 404 }));
    let body;
    try {
      body = await request.json();
    } catch {
      return finish(Response.json({ error: "bad_json" }, { status: 400 }));
    }
    const key = body?.key || body?.k || "";
    const chain = body?.chain || body?.network || "";
    const switched = await switchDirectUsdtNetwork(id, key, chain, env);
    if (!switched) return finish(Response.json({ error: "not_found" }, { status: 404 }));
    if (switched.error) return finish(Response.json({ error: switched.error }, { status: 400 }));
    return finish(Response.json(switched, { status: 200 }));
  }
  if (method === "POST" && pathname.startsWith("/usdt/poll/")) {
    const id = singleSegmentAfter(pathname, "/usdt/poll/");
    if (!id) return finish(Response.json({ error: "not_found" }, { status: 404 }));
    const key = url.searchParams.get("k") || "";
    const order = await getOrder(env, id, "usdt");
    if (!order || !key || !(await constantTimeEqual(order.access_key, key))) {
      return finish(Response.json({ error: "not_found" }, { status: 404 }));
    }
    const checked = await checkDirectUsdtOrder(order, env, fetcher);
    return finish(Response.json(checked, { status: 200 }));
  }
  if (method === "POST" && pathname === "/hooks/usdt") {
    return finish(await processBepusdtNotify(request, env, fetcher));
  }
  if (method === "GET" && pathname === "/usdt/done") {
    return finish(await renderUsdtReturn(url, env, fetcher));
  }

  if (method === "GET" && pathname.startsWith("/api/file/")) {
    const id = singleSegmentAfter(pathname, "/api/file/");
    if (!id) return finish(Response.json({ error: "not_found" }, { status: 404 }));
    const key = url.searchParams.get("k") || "";
    return finish(await serveFile(id, key, env, loader));
  }
  if (method === "GET" && pathname === "/api/unlock") {
    const id = url.searchParams.get("o") || url.searchParams.get("orderId") || "";
    const key = url.searchParams.get("k") || url.searchParams.get("key") || "";
    const sku = url.searchParams.get("sku") || "";
    return finish(await checkUnlock(id, key, sku, env));
  }
  if (method === "POST" && pathname === "/api/restore") {
    return finish(await restore(request, env));
  }

  if (method === "POST" && pathname === "/admin/gift") {
    if (!(await isAdminAuthorized(request, env))) {
      return finish(Response.json({ error: "no_auth" }, { status: 401 }));
    }
    let body;
    try {
      body = await request.json();
    } catch {
      return finish(Response.json({ error: "bad_json" }, { status: 400 }));
    }
    const created = await gift(body?.sku, env);
    if (!created) {
      return finish(Response.json({ error: "no_such_sku" }, { status: 400 }));
    }
    return finish(Response.json(created, { status: 200 }));
  }

  if (method === "GET" && pathname === "/admin/ledger") {
    if (!(await isAdminAuthorized(request, env))) {
      return finish(Response.json({ error: "no_auth" }, { status: 401 }));
    }
    return finish(Response.json({ ledger: await ledger(env) }, { status: 200 }));
  }

  return finish(Response.json({ error: "not_found" }, { status: 404 }));
}

export default {
  fetch(request, env, ctx) {
    return handleRequest(request, env, ctx);
  },
  scheduled(_controller, env, ctx) {
    ctx?.waitUntil?.(sweepPendingUsdtOrders(env));
  },
};
