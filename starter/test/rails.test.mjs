import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import test from "node:test";

import { handleRequest } from "../src/app.mjs";
import { sameTwoDecimalPrefix } from "../src/money.mjs";
import { renderQrSvg } from "../src/qr.mjs";
import { apiBase } from "../src/rails/card.mjs";
import { hmacHex, md5Hex, signAlipay, signBepusdt, verifyBepusdt } from "../src/sign.mjs";
import { getOrder } from "../src/store.mjs";
import { createFakeD1 } from "./fake-d1.mjs";

const { publicKey: rsaPubPem, privateKey: rsaPrivPem } = generateKeyPairSync("rsa", {
  modulusLength: 2048,
  publicKeyEncoding: { type: "spki", format: "pem" },
  privateKeyEncoding: { type: "pkcs1", format: "pem" },
});
const BARE_PKCS1_PRIV = rsaPrivPem.replace(/-----.*?-----/g, "").replace(/\s+/g, "");
const BARE_SPKI_PUB = rsaPubPem.replace(/-----.*?-----/g, "").replace(/\s+/g, "");

function makeEnv(overrides = {}) {
  return {
    DB: createFakeD1(),
    SITE_BASE: "https://pay.example.com",
    ORIGIN_ALLOWLIST: "https://example.com",
    SIGNING_SECRET: "test_signing_secret_32_chars_minimum",
    ADMIN_BEARER: "test_admin_bearer_token_value",
    USD_CNY_RATE: "7.2",
    CARD_MODE: "test",
    CARD_API_KEY: "test_card_api_key_placeholder",
    CARD_WEBHOOK_SECRET: "whsec_test99",
    CARD_SKU_MAP: JSON.stringify({
      "desk-pack": "prod_desk_pack_01",
      "annual-seat": "prod_annual_seat_02",
    }),
    ALIPAY_APP_ID: "2021000000000001",
    ALIPAY_GATEWAY_URL: "https://openapi.alipay.com/gateway.do",
    ALIPAY_CALLBACK_URL: "https://pay.example.com/hooks/alipay",
    ALIPAY_MERCHANT_PRIVATE_KEY: BARE_PKCS1_PRIV,
    ALIPAY_PLATFORM_PUBLIC_KEY: BARE_SPKI_PUB,
    ...overrides,
  };
}

const fakeFileBytes = new TextEncoder().encode("ZIP_ARCHIVE_BINARY_PAYLOAD");
const fakeLoader = async (fileKey) => (fileKey ? { body: fakeFileBytes } : null);

test("T1: md5Hex empty vector and BEpusdt official signature vector", async () => {
  const _db = createFakeD1();
  assert.ok(_db);
  assert.equal(md5Hex(""), "d41d8cd98f00b204e9800998ecf8427e");

  const sample = {
    order_id: "20220201030210321",
    amount: 42,
    notify_url: "http://example.com/notify",
    redirect_url: "http://example.com/redirect",
  };
  const token = "epusdt_password_xasddawqe";
  const sig = signBepusdt(sample, token);
  assert.equal(sig, "1cd4b52df5587cfb1968b0c0c6e156cd");
  assert.equal(await verifyBepusdt({ ...sample, signature: sig }, token), true);
  assert.equal(await verifyBepusdt({ ...sample, amount: 43, signature: sig }, token), false);
});

test("T2: sameTwoDecimalPrefix matches exact cent prefix across five boundary groups", () => {
  const _db = createFakeD1();
  assert.ok(_db);
  assert.equal(sameTwoDecimalPrefix("29.00", "29000000"), true);
  assert.equal(sameTwoDecimalPrefix("29.00", "29009999"), true);
  assert.equal(sameTwoDecimalPrefix("29.00", "29010000"), false);
  assert.equal(sameTwoDecimalPrefix("29.00", "28999999"), false);
  assert.equal(sameTwoDecimalPrefix("0.00", "0"), false);
  assert.equal(sameTwoDecimalPrefix("-29.00", "29000000"), false);
  assert.equal(sameTwoDecimalPrefix("29.00", "not_digits"), false);
});

test("T3: renderQrSvg outputs standalone SVG with xmlns and M path commands", () => {
  const _db = createFakeD1();
  assert.ok(_db);
  const svg = renderQrSvg("TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t");
  assert.ok(svg.startsWith("<svg "));
  assert.ok(svg.includes('xmlns="http://www.w3.org/2000/svg"'));
  assert.ok(svg.includes('<path d="M'));
});

test("T4: card rail lifecycle from open to paid download, cross-SKU restore rejection, and dispute freeze", async () => {
  const env = makeEnv();
  const fetcher = async (url) => {
    assert.equal(url, `${apiBase(env)}/checkouts`);
    return Response.json({
      id: "ch_session_t4",
      checkout_url: "https://creem.example/pay/ch_session_t4",
    });
  };

  const openRes = await handleRequest(
    new Request("https://pay.example.com/api/checkout", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ sku: "desk-pack", rail: "card" }),
    }),
    env,
    null,
    { fetcher, loader: fakeLoader },
  );
  assert.equal(openRes.status, 200);
  const session = await openRes.json();
  assert.equal(session.amount, "29.00");

  const unpaidFile = await handleRequest(
    new Request(`https://pay.example.com/api/file/${session.orderId}?k=${session.key}`),
    env,
    null,
    { fetcher, loader: fakeLoader },
  );
  assert.equal(unpaidFile.status, 403);

  const completedPayload = JSON.stringify({
    id: "evt_t4_paid",
    eventType: "checkout.completed",
    object: {
      id: "ch_session_t4",
      request_id: session.orderId,
      status: "completed",
      product: { id: "prod_desk_pack_01" },
      order: { id: "ord_t4_ref_001", status: "paid", product: "prod_desk_pack_01" },
    },
  });
  const completedSig = await hmacHex("test99", completedPayload);
  const hookRes = await handleRequest(
    new Request("https://pay.example.com/hooks/card", {
      method: "POST",
      headers: { "creem-signature": completedSig },
      body: completedPayload,
    }),
    env,
    null,
    { fetcher },
  );
  assert.equal(hookRes.status, 200);
  assert.equal(await hookRes.text(), "ok");

  const paidFile = await handleRequest(
    new Request(`https://pay.example.com/api/file/${session.orderId}?k=${session.key}`),
    env,
    null,
    { fetcher, loader: fakeLoader },
  );
  assert.equal(paidFile.status, 200);
  assert.equal(await paidFile.text(), "ZIP_ARCHIVE_BINARY_PAYLOAD");

  const crossRestore = await handleRequest(
    new Request("https://pay.example.com/api/restore", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ sku: "annual-seat", ref: "ord_t4_ref_001" }),
    }),
    env,
    null,
  );
  assert.equal(crossRestore.status, 404);

  const disputePayload = JSON.stringify({
    id: "evt_t4_dispute",
    eventType: "dispute.created",
    object: {
      id: "disp_t4_01",
      order: { id: "ord_t4_ref_001" },
    },
  });
  const disputeSig = await hmacHex(env.CARD_WEBHOOK_SECRET, disputePayload);
  const disputeRes = await handleRequest(
    new Request("https://pay.example.com/hooks/card", {
      method: "POST",
      headers: { "creem-signature": disputeSig },
      body: disputePayload,
    }),
    env,
    null,
    { fetcher },
  );
  assert.equal(disputeRes.status, 200);
  const frozenOrder = await getOrder(env, session.orderId, "card");
  assert.equal(frozenOrder.state, "frozen");

  const frozenFile = await handleRequest(
    new Request(`https://pay.example.com/api/file/${session.orderId}?k=${session.key}`),
    env,
    null,
    { fetcher, loader: fakeLoader },
  );
  assert.equal(frozenFile.status, 403);
});

test("T5: alipay rail FX quote 209.00, stateless ticket confirm, RSA2 TRADE_SUCCESS unlock, and TRADE_CLOSED refund", async () => {
  const env = makeEnv();

  const fxCheckout = await handleRequest(
    new Request("https://pay.example.com/api/checkout", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ sku: "desk-pack", rail: "alipay" }),
    }),
    env,
  );
  assert.equal(fxCheckout.status, 200);
  const fxSession = await fxCheckout.json();
  assert.equal(fxSession.amount, "209.00");

  const passCheckout = await handleRequest(
    new Request("https://pay.example.com/api/checkout", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ sku: "annual-seat", rail: "alipay" }),
    }),
    env,
  );
  assert.equal(passCheckout.status, 200);
  const passSession = await passCheckout.json();
  assert.equal(await getOrder(env, passSession.orderId, "alipay"), null);

  const confirmRes = await handleRequest(new Request(passSession.url), env);
  assert.equal(confirmRes.status, 200);
  const materialized = await getOrder(env, passSession.orderId, "alipay");
  assert.equal(materialized.state, "open");

  const successFields = {
    notify_id: "ali_notify_01",
    app_id: env.ALIPAY_APP_ID,
    out_trade_no: passSession.orderId,
    trade_no: "2026121622001400001",
    trade_status: "TRADE_SUCCESS",
    total_amount: passSession.amount,
  };
  const successSig = await signAlipay(successFields, BARE_PKCS1_PRIV);
  const notifyRes = await handleRequest(
    new Request("https://pay.example.com/hooks/alipay", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ ...successFields, sign_type: "RSA2", sign: successSig }).toString(),
    }),
    env,
  );
  assert.equal(notifyRes.status, 200);
  assert.equal(await notifyRes.text(), "success");

  const unlockOk = await handleRequest(
    new Request(
      `https://pay.example.com/api/unlock?o=${passSession.orderId}&k=${passSession.key}&sku=annual-seat`,
    ),
    env,
  );
  assert.equal(unlockOk.status, 200);
  assert.equal((await unlockOk.json()).unlocked, true);

  const closedFields = {
    notify_id: "ali_notify_02",
    app_id: env.ALIPAY_APP_ID,
    out_trade_no: passSession.orderId,
    trade_no: "2026121622001400001",
    trade_status: "TRADE_CLOSED",
    total_amount: passSession.amount,
    refund_fee: passSession.amount,
    out_biz_no: "rf_01",
  };
  const closedSig = await signAlipay(closedFields, BARE_PKCS1_PRIV);
  const closedRes = await handleRequest(
    new Request("https://pay.example.com/hooks/alipay", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ ...closedFields, sign_type: "RSA2", sign: closedSig }).toString(),
    }),
    env,
  );
  assert.equal(closedRes.status, 200);
  assert.equal(await closedRes.text(), "success");
  assert.equal((await getOrder(env, passSession.orderId, "alipay")).state, "refunded");

  const unlockRevoked = await handleRequest(
    new Request(
      `https://pay.example.com/api/unlock?o=${passSession.orderId}&k=${passSession.key}&sku=annual-seat`,
    ),
    env,
  );
  assert.equal(unlockRevoked.status, 403);
});

test("T6: direct USDT allocates 29.00 and 29.01, renders SVG cashier, switches to TON 29.00, settles on 29000000, and restores by txHash", async () => {
  const env = makeEnv({
    USDT_TRON_ADDRESS: "TTronWalletAddressMock1234567890123",
    USDT_TON_ADDRESS: "UQATonWalletAddressMock12345678901234567890",
  });

  const r1 = await handleRequest(
    new Request("https://pay.example.com/api/checkout", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ sku: "desk-pack", rail: "usdt" }),
    }),
    env,
  );
  const o1 = await r1.json();
  assert.equal(o1.amount, "29.00");
  assert.equal(o1.chain, "tron");

  const r2 = await handleRequest(
    new Request("https://pay.example.com/api/checkout", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ sku: "desk-pack", rail: "usdt" }),
    }),
    env,
  );
  const o2 = await r2.json();
  assert.equal(o2.amount, "29.01");

  const cashierRes = await handleRequest(new Request(o2.url), env);
  assert.equal(cashierRes.status, 200);
  const cashierHtml = await cashierRes.text();
  assert.ok(cashierHtml.includes("<svg "));

  const switchRes = await handleRequest(
    new Request(`https://pay.example.com/usdt/switch/${o2.orderId}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ key: o2.key, chain: "ton" }),
    }),
    env,
  );
  assert.equal(switchRes.status, 200);
  const switched = await switchRes.json();
  assert.equal(switched.chain, "ton");
  assert.equal(switched.amount, "29.00");

  const mockTonTxHash = "ton_tx_hash_99887766554433221100aabbccdd";
  const chainFetcher = async (url) => {
    assert.ok(String(url).startsWith("https://toncenter.com/api/v3/jetton/transfers"));
    return Response.json({
      jetton_transfers: [
        {
          transaction_aborted: false,
          transaction_hash: mockTonTxHash,
          amount: "29000000",
        },
      ],
    });
  };

  const pollRes = await handleRequest(
    new Request(`https://pay.example.com/usdt/poll/${o2.orderId}?k=${o2.key}`, {
      method: "POST",
    }),
    env,
    null,
    { fetcher: chainFetcher },
  );
  assert.equal(pollRes.status, 200);
  assert.equal((await pollRes.json()).settled, true);
  assert.equal((await getOrder(env, o2.orderId, "usdt")).state, "paid");

  const restoreRes = await handleRequest(
    new Request("https://pay.example.com/api/restore", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ sku: "desk-pack", ref: mockTonTxHash }),
    }),
    env,
  );
  assert.equal(restoreRes.status, 200);
  const restored = await restoreRes.json();
  assert.equal(restored.ok, true);
  assert.equal(restored.orderId, o2.orderId);
});

test("T7: BEpusdt gateway mode ignores status 1 heartbeat, settles on status 2, and admin gift downloads 200", async () => {
  const env = makeEnv({
    BEPUSDT_URL: "https://bepusdt.example.com",
    BEPUSDT_TOKEN: "bep_token_secret_for_unit_test",
  });

  const bepFetcher = async (url) => {
    assert.equal(url, "https://bepusdt.example.com/api/v1/order/create-order");
    return Response.json({
      status_code: 200,
      data: {
        trade_id: "bep_trade_01",
        payment_url: "https://bepusdt.example.com/pay/bep_trade_01",
      },
    });
  };

  const openRes = await handleRequest(
    new Request("https://pay.example.com/api/checkout", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ sku: "annual-seat", rail: "usdt" }),
    }),
    env,
    null,
    { fetcher: bepFetcher },
  );
  assert.equal(openRes.status, 200);
  const sess = await openRes.json();
  assert.equal(sess.mode, "bepusdt");

  const pingBody = {
    trade_id: "bep_trade_01",
    order_id: sess.orderId,
    amount: 79,
    actual_amount: 79,
    token: "TAddr",
    status: 1,
  };
  pingBody.signature = signBepusdt(pingBody, env.BEPUSDT_TOKEN);
  const pingRes = await handleRequest(
    new Request("https://pay.example.com/hooks/usdt", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(pingBody),
    }),
    env,
  );
  assert.equal(pingRes.status, 200);
  assert.equal(await pingRes.text(), "ok");
  assert.equal((await getOrder(env, sess.orderId, "usdt")).state, "open");

  const lockedCheck = await handleRequest(
    new Request(`https://pay.example.com/api/unlock?o=${sess.orderId}&k=${sess.key}&sku=annual-seat`),
    env,
  );
  assert.equal(lockedCheck.status, 403);

  const paidBody = {
    ...pingBody,
    status: 2,
    block_transaction_id: "0xbep_chain_tx_hash_0002",
  };
  delete paidBody.signature;
  paidBody.signature = signBepusdt(paidBody, env.BEPUSDT_TOKEN);

  const paidRes = await handleRequest(
    new Request("https://pay.example.com/hooks/usdt", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(paidBody),
    }),
    env,
  );
  assert.equal(paidRes.status, 200);
  assert.equal(await paidRes.text(), "ok");
  assert.equal((await getOrder(env, sess.orderId, "usdt")).state, "paid");

  const unlockedCheck = await handleRequest(
    new Request(`https://pay.example.com/api/unlock?o=${sess.orderId}&k=${sess.key}&sku=annual-seat`),
    env,
  );
  assert.equal(unlockedCheck.status, 200);

  const giftRes = await handleRequest(
    new Request("https://pay.example.com/admin/gift", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${env.ADMIN_BEARER}`,
      },
      body: JSON.stringify({ sku: "desk-pack" }),
    }),
    env,
  );
  assert.equal(giftRes.status, 200);
  const gifted = await giftRes.json();

  const giftDl = await handleRequest(new Request(gifted.accessUrl), env, null, {
    loader: fakeLoader,
  });
  assert.equal(giftDl.status, 200);
  assert.equal(await giftDl.text(), "ZIP_ARCHIVE_BINARY_PAYLOAD");
});

test("T8: app router handles health, 404 not_found, OPTIONS 204, bad_json, rail_unknown, and ledger no_auth", async () => {
  const env = makeEnv();

  const healthRes = await handleRequest(new Request("https://pay.example.com/health"), env);
  assert.equal(healthRes.status, 200);
  const health = await healthRes.json();
  assert.equal(health.ok, true);
  assert.ok(Object.hasOwn(health.rails, "card"));
  assert.ok(Object.hasOwn(health.rails, "alipay"));
  assert.ok(Object.hasOwn(health.rails, "usdt"));

  const missRes = await handleRequest(new Request("https://pay.example.com/unknown/route"), env);
  assert.equal(missRes.status, 404);
  assert.equal((await missRes.json()).error, "not_found");

  const optRes = await handleRequest(
    new Request("https://pay.example.com/api/checkout", {
      method: "OPTIONS",
      headers: { Origin: "https://example.com" },
    }),
    env,
  );
  assert.equal(optRes.status, 204);

  const badJsonRes = await handleRequest(
    new Request("https://pay.example.com/api/checkout", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{broken_json",
    }),
    env,
  );
  assert.equal(badJsonRes.status, 400);
  assert.equal((await badJsonRes.json()).error, "bad_json");

  const badRailRes = await handleRequest(
    new Request("https://pay.example.com/api/checkout", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ sku: "desk-pack", rail: "wire" }),
    }),
    env,
  );
  assert.equal(badRailRes.status, 400);
  assert.equal((await badRailRes.json()).error, "rail_unknown");

  const unauthLedger = await handleRequest(new Request("https://pay.example.com/admin/ledger"), env);
  assert.equal(unauthLedger.status, 401);
  assert.equal((await unauthLedger.json()).error, "no_auth");
});

test("T9: card webhook rejects bad signature with 401 and settles out-of-order refund directly as refunded", async () => {
  const env = makeEnv();
  const fetcher = async () =>
    Response.json({
      id: "ch_session_t9",
      checkout_url: "https://creem.example/pay/ch_session_t9",
    });

  const badSigRes = await handleRequest(
    new Request("https://pay.example.com/hooks/card", {
      method: "POST",
      headers: { "creem-signature": "0".repeat(64) },
      body: JSON.stringify({ id: "evt_bad", eventType: "checkout.completed" }),
    }),
    env,
  );
  assert.equal(badSigRes.status, 401);

  const openRes = await handleRequest(
    new Request("https://pay.example.com/api/checkout", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ sku: "desk-pack", rail: "card" }),
    }),
    env,
    null,
    { fetcher },
  );
  const sess = await openRes.json();

  const refundPayload = JSON.stringify({
    id: "evt_t9_refund_first",
    eventType: "refund.created",
    object: {
      id: "ref_t9_01",
      refund_amount: 2900,
      checkout: { id: "ch_session_t9", request_id: sess.orderId },
    },
  });
  const refundSig = await hmacHex(env.CARD_WEBHOOK_SECRET, refundPayload);
  const refundRes = await handleRequest(
    new Request("https://pay.example.com/hooks/card", {
      method: "POST",
      headers: { "creem-signature": refundSig },
      body: refundPayload,
    }),
    env,
  );
  assert.equal(refundRes.status, 200);
  assert.equal(await refundRes.text(), "ok");

  const completedPayload = JSON.stringify({
    id: "evt_t9_completed_second",
    eventType: "checkout.completed",
    object: {
      id: "ch_session_t9",
      request_id: sess.orderId,
      status: "completed",
      product: "prod_desk_pack_01",
      order: { id: "ord_t9_01", status: "paid", product: "prod_desk_pack_01" },
    },
  });
  const completedSig = await hmacHex(env.CARD_WEBHOOK_SECRET, completedPayload);
  const completedRes = await handleRequest(
    new Request("https://pay.example.com/hooks/card", {
      method: "POST",
      headers: { "creem-signature": completedSig },
      body: completedPayload,
    }),
    env,
  );
  assert.equal(completedRes.status, 200);
  assert.equal(await completedRes.text(), "ok");

  const finalOrder = await getOrder(env, sess.orderId, "card");
  assert.equal(finalOrder.state, "refunded");

  const dlRes = await handleRequest(
    new Request(`https://pay.example.com/api/file/${sess.orderId}?k=${sess.key}`),
    env,
    null,
    { loader: fakeLoader },
  );
  assert.equal(dlRes.status, 403);
});
