// RailCheckout Unified Cloudflare Worker Entrypoint (fetch + scheduled Cron sweep)
// Three payment rails in one zero-dependency Worker:
//   1. Creem (Global USD / Card / Merchant of Record)
//   2. Alipay (China CNY / Pure WebCrypto RSA2 PCWEB + WAP)
//   3. Self-Custody USDT (Zero-VPS Direct Tron TRC-20 + TON On-Chain, or BEpusdt 11-Chain Gateway)

import { findProduct, resolveUsdPrice, resolveUsdtPrice, quoteCnyPrice } from "./products.mjs";
import { timingSafeEqualStr } from "./crypto.mjs";
import {
  isCreemConfigured,
  startCreemCheckout,
  processCreemWebhook,
  renderCreemReturn,
} from "./rails/creem.mjs";
import {
  isAlipayConfigured,
  startAlipayDraft,
  renderAlipayConfirmPage,
  processAlipayNotify,
  renderAlipayReturn,
} from "./rails/alipay.mjs";
import {
  isUsdtConfigured,
  usdtMode,
  startUsdtCheckout,
  switchDirectUsdtNetwork,
  checkDirectUsdtOrder,
  sweepPendingUsdtOrders,
  processBepusdtNotify,
  renderDirectUsdtCashier,
  renderUsdtReturn,
} from "./rails/usdt.mjs";
import {
  serveProtectedDownload,
  verifyEntitlementAccess,
  recoverPaidAccess,
  issueGiftAccess,
} from "./delivery.mjs";

function buildCorsHeaders(request, env) {
  const origin = request.headers.get("Origin") || "";
  const allowList = String(env.ALLOWED_ORIGINS || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  if (!origin || (allowList.length > 0 && !allowList.includes(origin))) return {};
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
    Vary: "Origin",
  };
}

async function verifyAdminBearer(request, env) {
  if (!env?.ADMIN_TOKEN) return false;
  const header = request.headers.get("Authorization") || "";
  const token = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
  if (!token) return false;
  return timingSafeEqualStr(token, String(env.ADMIN_TOKEN).trim());
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname;
    const cors = buildCorsHeaders(request, env);

    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: cors });
    }

    if (path === "/health" && request.method === "GET") {
      return Response.json(
        {
          ok: true,
          service: "railcheckout",
          rails: {
            creem: isCreemConfigured(env),
            alipay: isAlipayConfigured(env),
            usdt: isUsdtConfigured(env) ? usdtMode(env) : false,
          },
        },
        { headers: cors },
      );
    }

    // 1. Live Product Quote (auto-derives USD, CNY, and USDT from a single base price)
    if (path.startsWith("/v1/catalog/") && request.method === "GET") {
      const productId = decodeURIComponent(path.slice("/v1/catalog/".length));
      const product = findProduct(productId);
      if (!product) return Response.json({ error: "unknown_product" }, { status: 404, headers: cors });
      const cnyInfo = await quoteCnyPrice(product, env);
      return Response.json(
        {
          productId: product.id,
          kind: product.kind,
          usd: resolveUsdPrice(product, env),
          usdt: resolveUsdtPrice(product, env),
          ...cnyInfo,
        },
        { headers: cors },
      );
    }

    // 2. Unified Three-Rail Checkout Session Creation
    if (path === "/v1/checkout" && request.method === "POST") {
      let body;
      try {
        body = await request.json();
      } catch {
        return Response.json({ error: "invalid_json" }, { status: 400, headers: cors });
      }
      const productId = String(body?.productId || body?.itemId || "").trim();
      const rail = String(body?.rail || body?.provider || "creem").toLowerCase();
      const reuse = { orderId: body?.orderId, token: body?.token, network: body?.network };

      let session = null;
      if (rail === "creem") session = await startCreemCheckout(productId, env, reuse);
      else if (rail === "alipay") session = await startAlipayDraft(productId, env, reuse);
      else if (rail === "usdt") session = await startUsdtCheckout(productId, env, reuse);
      else return Response.json({ error: "unsupported_rail" }, { status: 400, headers: cors });

      if (!session || session.error) {
        return Response.json({ error: session?.error || "rail_not_configured" }, { status: 400, headers: cors });
      }
      return Response.json(session, { status: 200, headers: cors });
    }

    // 3. Rail 1: Creem Webhook & Return
    if (path === "/pay/creem/webhook" && request.method === "POST") {
      return processCreemWebhook(request, env);
    }
    if (path === "/pay/creem/return" && request.method === "GET") {
      return renderCreemReturn(url, env);
    }

    // 4. Rail 2: Alipay Signed Form, Async Notify & Return
    if (path.startsWith("/pay/alipay/go/") && request.method === "GET") {
      const orderId = decodeURIComponent(path.slice("/pay/alipay/go/".length));
      return renderAlipayConfirmPage(orderId, url, env, request);
    }
    if (path === "/pay/alipay/notify" && request.method === "POST") {
      return processAlipayNotify(request, env);
    }
    if (path === "/pay/alipay/return" && request.method === "GET") {
      return renderAlipayReturn(url, env);
    }

    // 5. Rail 3: Self-Custody USDT Cashier, Network Switch, Live On-Chain Poll, BEpusdt Notify & Return
    if (path.startsWith("/pay/usdt/go/") && request.method === "GET") {
      const orderId = decodeURIComponent(path.slice("/pay/usdt/go/".length));
      return renderDirectUsdtCashier(orderId, url, env);
    }
    if (path.startsWith("/pay/usdt/switch/") && request.method === "POST") {
      const orderId = decodeURIComponent(path.slice("/pay/usdt/switch/".length));
      const { token, network } = await request.json().catch(() => ({}));
      const switched = await switchDirectUsdtNetwork(orderId, token || "", network || "", env);
      if (!switched || switched.error) {
        return Response.json({ error: switched?.error || "switch_failed" }, { status: 400, headers: cors });
      }
      return Response.json(switched, { status: 200, headers: cors });
    }
    if (path.startsWith("/pay/usdt/check/") && request.method === "POST") {
      const orderId = decodeURIComponent(path.slice("/pay/usdt/check/".length));
      const token = url.searchParams.get("t") || "";
      const row = await env.DB.prepare("SELECT * FROM rail_orders WHERE order_id = ? AND rail = 'usdt'")
        .bind(orderId)
        .first();
      if (!row || !(await timingSafeEqualStr(row.download_token, token))) {
        return Response.json({ error: "not_found" }, { status: 404, headers: cors });
      }
      const res = await checkDirectUsdtOrder(row, env);
      return Response.json(res, { status: 200, headers: cors });
    }
    if (path === "/pay/usdt/notify" && request.method === "POST") {
      return processBepusdtNotify(request, env);
    }
    if (path === "/pay/usdt/return" && request.method === "GET") {
      return renderUsdtReturn(url, env);
    }

    // 6. Protected Download, SaaS Entitlement & Self-Service Recovery
    if (path.startsWith("/v1/download/") && request.method === "GET") {
      const orderId = decodeURIComponent(path.slice("/v1/download/".length));
      return serveProtectedDownload(orderId, url.searchParams.get("token") || "", env);
    }
    if (path === "/v1/entitlement" && request.method === "GET") {
      const res = await verifyEntitlementAccess(
        url.searchParams.get("order") || "",
        url.searchParams.get("token") || "",
        url.searchParams.get("productId") || url.searchParams.get("itemId") || "",
        env,
      );
      return new Response(res.body, { status: res.status, headers: { ...Object.fromEntries(res.headers), ...cors } });
    }
    if (path === "/v1/recover" && request.method === "POST") {
      const res = await recoverPaidAccess(request, env);
      return new Response(res.body, { status: res.status, headers: { ...Object.fromEntries(res.headers), ...cors } });
    }

    // 7. Admin Endpoints (Gift Access Links & Multi-Rail Revenue Ledger)
    if (path === "/admin/gift" && request.method === "POST") {
      if (!(await verifyAdminBearer(request, env))) return Response.json({ error: "unauthorized" }, { status: 401 });
      const { productId, itemId } = await request.json().catch(() => ({}));
      const gift = await issueGiftAccess(String(productId || itemId || ""), env);
      if (!gift) return Response.json({ error: "unknown_product" }, { status: 400 });
      return Response.json(gift);
    }
    if (path === "/admin/summary" && request.method === "GET") {
      if (!(await verifyAdminBearer(request, env))) return Response.json({ error: "unauthorized" }, { status: 401 });
      const { results } = await env.DB.prepare(
        "SELECT product_id, rail, currency, status, COUNT(*) AS orders, SUM(CAST(ROUND(CAST(amount AS REAL) * 100) AS INTEGER)) AS cents FROM rail_orders GROUP BY product_id, rail, currency, status ORDER BY product_id, rail",
      ).all();
      return Response.json({ summary: results || [] });
    }

    return Response.json({ error: "not_found" }, { status: 404, headers: cors });
  },

  async scheduled(_controller, env, ctx) {
    ctx.waitUntil(sweepPendingUsdtOrders(env));
  },
};
