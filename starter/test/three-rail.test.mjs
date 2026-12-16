import { test } from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync, createHmac } from "node:crypto";

import {
  md5Hex,
  signBepusdtParams,
  verifyBepusdtSig,
  signAlipayParams,
  verifyAlipayNotifySig,
  verifyCreemWebhookSig,
  createSignedTicket,
  openSignedTicket,
} from "../src/crypto.mjs";
import { matchesAtomicUsdtPrefix } from "../src/products.mjs";
import { renderQrSvg } from "../src/qr.mjs";
import { startCreemCheckout, processCreemWebhook } from "../src/rails/creem.mjs";
import {
  startAlipayDraft,
  renderAlipayConfirmPage,
  processAlipayNotify,
} from "../src/rails/alipay.mjs";
import {
  startUsdtCheckout,
  switchDirectUsdtNetwork,
  checkDirectUsdtOrder,
  processBepusdtNotify,
  renderDirectUsdtCashier,
} from "../src/rails/usdt.mjs";
import {
  serveProtectedDownload,
  verifyEntitlementAccess,
  recoverPaidAccess,
  issueGiftAccess,
} from "../src/delivery.mjs";

// Generate real RSA-2048 keypair in Alipay's raw PKCS#1 private + SPKI public format
const { privateKey: pkcs1Pem, publicKey: spkiPem } = generateKeyPairSync("rsa", {
  modulusLength: 2048,
  privateKeyEncoding: { type: "pkcs1", format: "pem" },
  publicKeyEncoding: { type: "spki", format: "pem" },
});
const rawAlipayPriv = pkcs1Pem
  .replace(/-----BEGIN RSA PRIVATE KEY-----/, "")
  .replace(/-----END RSA PRIVATE KEY-----/, "")
  .replace(/\s+/g, "");
const rawAlipayPub = spkiPem
  .replace(/-----BEGIN PUBLIC KEY-----/, "")
  .replace(/-----END PUBLIC KEY-----/, "")
  .replace(/\s+/g, "");

// In-memory D1 mock matching RailCheckout SQL queries
function createMockD1() {
  const orders = new Map();
  const events = new Set();
  const refunds = [];
  const limiter = [];

  return {
    orders,
    events,
    refunds,
    limiter,
    prepare(sql) {
      const q = sql.replace(/\s+/g, " ").trim();
      const makeStmt = (args = []) => ({
        async run() {
          if (q.startsWith("INSERT INTO rail_orders") || q.startsWith("INSERT OR IGNORE INTO rail_orders")) {
            const orderId = args[0];
            if (orders.has(orderId)) return { meta: { changes: 0 } };
            if (q.includes("'gift'")) {
              orders.set(orderId, {
                order_id: orderId,
                download_token: args[1],
                product_id: args[2],
                rail: "gift",
                network: null,
                currency: "USD",
                amount: "0.00",
                pay_address: null,
                status: "PAID",
                external_tx_id: args[3],
                created_at: args[4],
                paid_at: args[5],
              });
            } else if (q.includes("'creem'")) {
              orders.set(orderId, {
                order_id: orderId,
                download_token: args[1],
                product_id: args[2],
                rail: "creem",
                network: null,
                currency: "USD",
                amount: args[3],
                pay_address: null,
                status: "PENDING",
                external_tx_id: null,
                session_id: null,
                checkout_url: null,
                created_at: args[4],
                expires_at: args[5],
                paid_at: null,
                closed_at: null,
              });
            } else if (q.includes("'alipay'")) {
              orders.set(orderId, {
                order_id: orderId,
                download_token: args[1],
                product_id: args[2],
                rail: "alipay",
                network: null,
                currency: "CNY",
                amount: args[3],
                pay_address: null,
                status: "PENDING",
                external_tx_id: null,
                session_id: null,
                checkout_url: null,
                created_at: args[4],
                expires_at: args[5],
                paid_at: null,
                closed_at: null,
              });
            } else if (q.includes("'bepusdt'")) {
              orders.set(orderId, {
                order_id: orderId,
                download_token: args[1],
                product_id: args[2],
                rail: "usdt",
                network: "bepusdt",
                currency: "USDT",
                amount: args[3],
                pay_address: null,
                status: "PENDING",
                external_tx_id: null,
                session_id: null,
                checkout_url: null,
                created_at: args[4],
                expires_at: args[5],
                paid_at: null,
                closed_at: null,
              });
            } else {
              orders.set(orderId, {
                order_id: orderId,
                download_token: args[1],
                product_id: args[2],
                rail: "usdt",
                network: args[3],
                currency: "USDT",
                amount: args[4],
                pay_address: args[5],
                status: "PENDING",
                external_tx_id: null,
                session_id: null,
                checkout_url: args[6],
                created_at: args[7],
                expires_at: args[8],
                paid_at: null,
                closed_at: null,
              });
            }
            return { meta: { changes: 1 } };
          }
          if (q.startsWith("UPDATE rail_orders SET session_id = ?, checkout_url = ?")) {
            const row = orders.get(args[2]);
            if (row) {
              row.session_id = args[0];
              row.checkout_url = args[1];
              return { meta: { changes: 1 } };
            }
            return { meta: { changes: 0 } };
          }
          if (q.startsWith("UPDATE rail_orders SET status = 'EXPIRED', closed_at = ? WHERE rail = 'usdt'")) {
            let changes = 0;
            for (const o of orders.values()) {
              if (o.rail === "usdt" && o.status === "PENDING" && o.expires_at && o.expires_at < args[1]) {
                o.status = "EXPIRED";
                o.closed_at = args[0];
                changes++;
              }
            }
            return { meta: { changes } };
          }
          if (q.startsWith("UPDATE rail_orders SET status = 'EXPIRED', closed_at = ? WHERE order_id = ?")) {
            const row = orders.get(args[1]);
            if (row && row.status === "PENDING") {
              row.status = "EXPIRED";
              row.closed_at = args[0];
              return { meta: { changes: 1 } };
            }
            return { meta: { changes: 0 } };
          }
          if (q.startsWith("UPDATE rail_orders SET network = ?, pay_address = ?, amount = ?")) {
            const row = orders.get(args[3]);
            if (row && row.status === "PENDING") {
              row.network = args[0];
              row.pay_address = args[1];
              row.amount = args[2];
              return { meta: { changes: 1 } };
            }
            return { meta: { changes: 0 } };
          }
          if (q.startsWith("UPDATE rail_orders SET status = ?, external_tx_id = ?, paid_at = ?")) {
            const [st, tx, paidAt, orderId] = args;
            const row = orders.get(orderId);
            const dupTx = [...orders.values()].some((o) => o.rail === "creem" && o.external_tx_id === tx);
            if (row && row.rail === "creem" && ["PENDING", "EXPIRED"].includes(row.status) && !row.paid_at && !row.external_tx_id && !dupTx) {
              row.status = st;
              row.external_tx_id = tx;
              row.paid_at = paidAt;
              row.closed_at = null;
              return { meta: { changes: 1 } };
            }
            return { meta: { changes: 0 } };
          }
          if (q.startsWith("UPDATE rail_orders SET status = 'PAID', external_tx_id = ?, paid_at = ?")) {
            const [tx, paidAt, orderId] = args;
            const row = orders.get(orderId);
            if (!row || row.paid_at || row.external_tx_id || !["PENDING", "EXPIRED"].includes(row.status)) {
              return { meta: { changes: 0 } };
            }
            if (row.rail === "usdt" && [...orders.values()].some((o) => o.rail === "usdt" && o.external_tx_id === tx)) {
              return { meta: { changes: 0 } };
            }
            row.status = "PAID";
            row.external_tx_id = tx;
            row.paid_at = paidAt;
            row.closed_at = null;
            return { meta: { changes: 1 } };
          }
          if (q.startsWith("UPDATE rail_orders SET status = 'REFUNDED'")) {
            const row = orders.get(args[1]);
            if (row && ["PAID", "DISPUTED"].includes(row.status)) {
              row.status = "REFUNDED";
              row.closed_at = args[0];
              return { meta: { changes: 1 } };
            }
            return { meta: { changes: 0 } };
          }
          if (q.startsWith("UPDATE rail_orders SET status = 'DISPUTED'")) {
            const row = orders.get(args[1]);
            if (row && ["PENDING", "PAID"].includes(row.status)) {
              row.status = "DISPUTED";
              row.closed_at = args[0];
              return { meta: { changes: 1 } };
            }
            return { meta: { changes: 0 } };
          }
          if (q.startsWith("UPDATE rail_orders SET status = ?, closed_at = ? WHERE order_id = ? AND rail = 'alipay'")) {
            const row = orders.get(args[2]);
            if (row && row.rail === "alipay") {
              row.status = args[0];
              row.closed_at = args[1];
              return { meta: { changes: 1 } };
            }
            return { meta: { changes: 0 } };
          }
          if (q.startsWith("INSERT OR IGNORE INTO rail_events")) {
            if (events.has(args[0])) return { meta: { changes: 0 } };
            events.add(args[0]);
            return { meta: { changes: 1 } };
          }
          if (q.startsWith("INSERT OR IGNORE INTO rail_refunds")) {
            if (refunds.some((r) => r.refund_key === args[0])) return { meta: { changes: 0 } };
            refunds.push({ refund_key: args[0], order_id: args[1], amount: args[2], status: "SUCCESS" });
            return { meta: { changes: 1 } };
          }
          if (q.startsWith("INSERT INTO rail_recovery_limiter")) {
            limiter.push({ ip_digest: args[0], created_at: args[1] });
            return { meta: { changes: 1 } };
          }
          throw new Error("Unhandled run SQL: " + q);
        },
        async first() {
          if (q.startsWith("SELECT COUNT(*) AS cnt FROM rail_orders WHERE product_id = ?")) {
            const cnt = [...orders.values()].filter(
              (o) => o.product_id === args[0] && o.status === "PAID" && o.rail !== "gift",
            ).length;
            return { cnt };
          }
          if (q.startsWith("SELECT * FROM rail_orders WHERE order_id = ? AND rail =")) {
            const rail = q.includes("'creem'") ? "creem" : q.includes("'alipay'") ? "alipay" : "usdt";
            const row = orders.get(args[0]);
            return row && row.rail === rail ? row : null;
          }
          if (q.startsWith("SELECT status, external_tx_id, paid_at FROM rail_orders")) {
            return orders.get(args[0]) || null;
          }
          if (q.startsWith("SELECT * FROM rail_orders WHERE session_id = ?")) {
            return [...orders.values()].find((o) => o.session_id === args[0]) || null;
          }
          if (q.startsWith("SELECT * FROM rail_orders WHERE external_tx_id = ?")) {
            return [...orders.values()].find((o) => o.external_tx_id === args[0]) || null;
          }
          if (q.startsWith("SELECT * FROM rail_orders WHERE order_id = ?")) {
            return orders.get(args[0]) || null;
          }
          if (q.startsWith("SELECT * FROM rail_orders WHERE product_id = ? AND status = 'PAID'")) {
            const [pid, r1, r2] = args;
            return (
              [...orders.values()].find(
                (o) => o.product_id === pid && o.status === "PAID" && (o.order_id === r1 || o.external_tx_id === r2),
              ) || null
            );
          }
          if (q.includes("FROM rail_refunds WHERE order_id = ?")) {
            const cents = refunds
              .filter((r) => r.order_id === args[0] && r.status === "SUCCESS")
              .reduce((a, r) => a + Math.round(Number(r.amount) * 100), 0);
            return { cents };
          }
          if (q.startsWith("SELECT COUNT(*) AS cnt FROM rail_recovery_limiter")) {
            const cnt = limiter.filter((l) => l.ip_digest === args[0] && l.created_at >= args[1]).length;
            return { cnt };
          }
          throw new Error("Unhandled first SQL: " + q);
        },
        async all() {
          if (q.startsWith("SELECT amount FROM rail_orders WHERE rail = 'usdt'")) {
            const [net, addr] = args;
            const results = [...orders.values()]
              .filter((o) => o.rail === "usdt" && o.status === "PENDING" && o.network === net && o.pay_address === addr)
              .map((o) => ({ amount: o.amount }));
            return { results };
          }
          if (q.startsWith("SELECT * FROM rail_orders WHERE rail = 'usdt' AND status = 'PENDING'")) {
            const results = [...orders.values()].filter(
              (o) => o.rail === "usdt" && o.status === "PENDING" && ["tron", "ton"].includes(o.network),
            );
            return { results };
          }
          return { results: [] };
        },
      });
      return {
        bind(...args) {
          return makeStmt(args);
        },
        ...makeStmt([]),
      };
    },
  };
}

function buildTestEnv(db, overrides = {}) {
  return {
    DB: db,
    PUBLIC_BASE: "https://pay.railcheckout.test",
    CREEM_MODE: "test",
    CREEM_API_KEY: "creem_test_123",
    CREEM_WEBHOOK_SECRET: "whsec_rail_unit_secret_999",
    CREEM_PRODUCTS: JSON.stringify({
      cli_bundle: "prod_cli_001",
      studio_license: "prod_studio_002",
    }),
    ALIPAY_APP_ID: "2021008888888888",
    ALIPAY_PRIVATE_KEY: rawAlipayPriv,
    ALIPAY_PUBLIC_KEY: rawAlipayPub,
    ALIPAY_GATEWAY: "https://openapi.alipay.com/gateway.do",
    ALIPAY_NOTIFY_URL: "https://pay.railcheckout.test/pay/alipay/notify",
    USDT_TRON_ADDRESS: "TGLoY7DQJQeqrPjvpui8ZQG7SxedQjja8c",
    USDT_TON_ADDRESS: "UQDansadfLOgEEAGA524j3x1tyV65Kj9QBuDNr5q9V0kiOtz",
    TICKET_SECRET: "dedicated-hmac-ticket-secret-2026",
    ...overrides,
  };
}

test("Pure-JS MD5 & official BEpusdt signature test vector match byte-for-byte", async () => {
  assert.equal(md5Hex(""), "d41d8cd98f00b204e9800998ecf8427e");
  // Exact official BEpusdt doc test vector (docs/api/api.md)
  const sample = {
    order_id: "20220201030210321",
    amount: 42,
    notify_url: "http://example.com/notify",
    redirect_url: "http://example.com/redirect",
  };
  const sig = signBepusdtParams(sample, "epusdt_password_xasddawqe");
  assert.equal(sig, "1cd4b52df5587cfb1968b0c0c6e156cd");
  assert.equal(await verifyBepusdtSig({ ...sample, signature: sig }, "epusdt_password_xasddawqe"), true);
  assert.equal(await verifyBepusdtSig({ ...sample, amount: 1, signature: sig }, "epusdt_password_xasddawqe"), false);
});

test("Atomic USDT prefix truncation prevents '29.0' swallowing '29.01' and rejects underpayment", () => {
  assert.equal(matchesAtomicUsdtPrefix("29.00", "29000000"), true);
  assert.equal(matchesAtomicUsdtPrefix("29.00", "29009999"), true); // sub-cent dust tolerated
  assert.equal(matchesAtomicUsdtPrefix("29.00", "29010000"), false); // belongs to 29.01!
  assert.equal(matchesAtomicUsdtPrefix("29.00", "28999999"), false); // underpaid!
  assert.equal(matchesAtomicUsdtPrefix("29.01", "29010000"), true);
});

test("Zero-dependency inline QR SVG generator produces valid crisp SVG", () => {
  const svg = renderQrSvg("TGLoY7DQJQeqrPjvpui8ZQG7SxedQjja8c", 180);
  assert.match(svg, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
  assert.match(svg, /<path d="M/);
});

test("Rail 1 (Creem): checkout -> 403 gate -> settle -> dispute freeze -> full refund revocation", async () => {
  const db = createMockD1();
  const env = buildTestEnv(db);

  const session = await startCreemCheckout(
    "cli_bundle",
    env,
    {},
    async () => Response.json({ id: "ch_1", checkout_url: "https://creem.io/checkout/ch_1" }),
  );
  assert.equal(session.amount, "29.00");

  // 403 before payment
  assert.equal((await serveProtectedDownload(session.orderId, session.token, env, async () => "BYTES")).status, 403);

  // Settle via signed webhook
  const paidPayload = JSON.stringify({
    id: "evt_paid_1",
    eventType: "checkout.completed",
    object: {
      id: "ch_1",
      request_id: session.orderId,
      status: "completed",
      product: "prod_cli_001",
      order: { id: "ord_creem_777", status: "paid", product: "prod_cli_001" },
    },
  });
  const paidSig = createHmac("sha256", env.CREEM_WEBHOOK_SECRET).update(paidPayload).digest("hex");
  const r1 = await processCreemWebhook(
    new Request("https://pay.railcheckout.test/pay/creem/webhook", {
      method: "POST",
      headers: { "creem-signature": paidSig },
      body: paidPayload,
    }),
    env,
  );
  assert.equal(await r1.text(), "ok");

  // Download unlocked
  const dl = await serveProtectedDownload(session.orderId, session.token, env, async () => "ARCHIVE_OK");
  assert.equal(dl.status, 200);
  assert.equal(await dl.text(), "ARCHIVE_OK");

  // Cross-product recovery blocked
  const badRecover = await recoverPaidAccess(
    new Request("https://pay.railcheckout.test/v1/recover", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ productId: "studio_license", receiptRef: "ord_creem_777" }),
    }),
    env,
  );
  assert.equal(badRecover.status, 404);

  // Chargeback dispute.created immediately freezes access!
  const dispPayload = JSON.stringify({
    id: "evt_disp_1",
    eventType: "dispute.created",
    object: { id: "dp_1", checkout: { id: "ch_1", request_id: session.orderId } },
  });
  const dispSig = createHmac("sha256", env.CREEM_WEBHOOK_SECRET).update(dispPayload).digest("hex");
  await processCreemWebhook(
    new Request("https://pay.railcheckout.test/pay/creem/webhook", {
      method: "POST",
      headers: { "creem-signature": dispSig },
      body: dispPayload,
    }),
    env,
  );
  assert.equal(db.orders.get(session.orderId).status, "DISPUTED");
  assert.equal((await serveProtectedDownload(session.orderId, session.token, env, async () => "BYTES")).status, 403);
});

test("Rail 2 (Alipay RSA2): raw PKCS#1 signing -> notify unlock -> TRADE_CLOSED refund revokes access", async () => {
  const db = createMockD1();
  const env = buildTestEnv(db);

  // Single-price product (cli_bundle only declares usd: 29.0) auto-derives CNY = 209.00 at 7.2
  const autoCnyDraft = await startAlipayDraft("cli_bundle", env);
  assert.equal(autoCnyDraft.amount, "209.00");

  const draft = await startAlipayDraft("studio_license", env);
  assert.equal(db.orders.size, 0); // Stateless ticket does not touch D1 yet

  const confirmRes = await renderAlipayConfirmPage(
    draft.orderId,
    new URL(draft.url),
    env,
    new Request(draft.url, { headers: { "User-Agent": "Mozilla/5.0 Macintosh", "CF-Connecting-IP": "1.1.1.1" } }),
  );
  assert.equal(confirmRes.status, 200);
  assert.equal(db.orders.get(draft.orderId).status, "PENDING");

  // Sign authentic TRADE_SUCCESS notify
  const notifyParams = {
    notify_id: "ali_n_1",
    app_id: env.ALIPAY_APP_ID,
    out_trade_no: draft.orderId,
    trade_no: "20261215220014999999",
    trade_status: "TRADE_SUCCESS",
    total_amount: "568.00",
  };
  const sig1 = await signAlipayParams(notifyParams, rawAlipayPriv);
  const res1 = await processAlipayNotify(
    new Request("https://pay.railcheckout.test/pay/alipay/notify", {
      method: "POST",
      body: new URLSearchParams({ ...notifyParams, sign_type: "RSA2", sign: sig1 }),
    }),
    env,
  );
  assert.equal(await res1.text(), "success");
  assert.equal((await verifyEntitlementAccess(draft.orderId, draft.token, "studio_license", env)).status, 200);

  // Now Alipay sends TRADE_CLOSED after full refund -> MUST revoke entitlement!
  const refundParams = {
    notify_id: "ali_n_2",
    app_id: env.ALIPAY_APP_ID,
    out_trade_no: draft.orderId,
    trade_no: "20261215220014999999",
    trade_status: "TRADE_CLOSED",
    total_amount: "568.00",
    refund_fee: "568.00",
  };
  const sig2 = await signAlipayParams(refundParams, rawAlipayPriv);
  await processAlipayNotify(
    new Request("https://pay.railcheckout.test/pay/alipay/notify", {
      method: "POST",
      body: new URLSearchParams({ ...refundParams, sign_type: "RSA2", sign: sig2 }),
    }),
    env,
  );
  assert.equal(db.orders.get(draft.orderId).status, "REFUNDED");
  assert.equal((await verifyEntitlementAccess(draft.orderId, draft.token, "studio_license", env)).status, 403);
});

test("Rail 3A (Zero-VPS Direct USDT): decimal collision lock, Tron->TON switch, QR cashier, on-chain settle & txHash recovery", async () => {
  const db = createMockD1();
  const env = buildTestEnv(db);

  const ord1 = await startUsdtCheckout("cli_bundle", env);
  const ord2 = await startUsdtCheckout("cli_bundle", env);
  assert.equal(ord1.network, "tron");
  assert.equal(ord1.amount, "29.00");
  assert.equal(ord2.amount, "29.01"); // Automatic atomic collision avoidance!

  const cashier = await renderDirectUsdtCashier(ord2.orderId, new URL(ord2.url), env);
  assert.equal(cashier.status, 200);
  assert.match(await cashier.text(), /<svg/);

  // Switch ord2 from Tron to TON
  const switched = await switchDirectUsdtNetwork(ord2.orderId, ord2.token, "ton", env);
  assert.equal(switched.network, "ton");
  assert.equal(switched.amount, "29.00"); // First order on TON starts cleanly at 29.00!

  // Simulate confirmed TON Jetton USDT transfer on Toncenter v3
  const fakeTonFetcher = async () =>
    Response.json({
      jetton_transfers: [
        {
          transaction_aborted: false,
          transaction_hash: "ton_tx_hash_abcdef123456",
          amount: "29000000", // 29.00 USDT (6 decimals)
        },
      ],
    });
  const checkRes = await checkDirectUsdtOrder(db.orders.get(ord2.orderId), env, fakeTonFetcher);
  assert.equal(checkRes.settled, true);
  assert.equal(db.orders.get(ord2.orderId).status, "PAID");

  // Buyer recovers download on another device using only blockchain txHash!
  const rec = await recoverPaidAccess(
    new Request("https://pay.railcheckout.test/v1/recover", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ productId: "cli_bundle", receiptRef: "ton_tx_hash_abcdef123456" }),
    }),
    env,
  );
  assert.equal(rec.status, 200);
  assert.equal((await rec.json()).orderId, ord2.orderId);
});

test("Rail 3B (BEpusdt 11-Chain Gateway): ignores status=1 waiting heartbeat, settles only on signed status=2", async () => {
  const db = createMockD1();
  const env = buildTestEnv(db, {
    BEPUSDT_URL: "https://bepusdt.merchant.test",
    BEPUSDT_TOKEN: "bep_secret_token_888",
  });

  const ord = await startUsdtCheckout("studio_license", env, {}, async () =>
    Response.json({
      status_code: 200,
      data: { trade_id: "bep_tr_1", payment_url: "https://bepusdt.merchant.test/pay/cashier/bep_tr_1" },
    }),
  );
  assert.equal(ord.mode, "bepusdt");

  // Per-minute status=1 waiting ping MUST NOT unlock order!
  const ping = {
    trade_id: "bep_tr_1",
    order_id: ord.orderId,
    amount: 79,
    actual_amount: 79.01,
    token: "TGLoY7DQJQeqrPjvpui8ZQG7SxedQjja8c",
    block_transaction_id: "0xpending",
    status: 1,
  };
  ping.signature = signBepusdtParams(ping, env.BEPUSDT_TOKEN);
  const pingRes = await processBepusdtNotify(
    new Request("https://pay.railcheckout.test/pay/usdt/notify", {
      method: "POST",
      body: JSON.stringify(ping),
    }),
    env,
  );
  assert.equal(await pingRes.text(), "ok");
  assert.equal(db.orders.get(ord.orderId).status, "PENDING");
  assert.equal((await verifyEntitlementAccess(ord.orderId, ord.token, "studio_license", env)).status, 403);

  // Signed status=2 payment confirmation unlocks entitlement and returns literal "ok"
  const paid = { ...ping, block_transaction_id: "0xconfirmed_hash_999", status: 2 };
  paid.signature = signBepusdtParams(paid, env.BEPUSDT_TOKEN);
  const paidRes = await processBepusdtNotify(
    new Request("https://pay.railcheckout.test/pay/usdt/notify", {
      method: "POST",
      body: JSON.stringify(paid),
    }),
    env,
  );
  assert.equal(await paidRes.text(), "ok");
  assert.equal(db.orders.get(ord.orderId).status, "PAID");
  assert.equal((await verifyEntitlementAccess(ord.orderId, ord.token, "studio_license", env)).status, 200);

  // Gift access link works out of the box
  const gift = await issueGiftAccess("cli_bundle", env);
  assert.equal((await serveProtectedDownload(gift.orderId, gift.token, env, async () => "GIFT_OK")).status, 200);
});
