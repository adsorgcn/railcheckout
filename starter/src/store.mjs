import { toCents } from "./money.mjs";

const nowIso = () => new Date().toISOString();
const changed = (res) => Number(res?.meta?.changes || 0) > 0;

// Insert a new order row with initial state open.
export async function openOrder(env, row) {
  const created = row.created_at || nowIso();
  await env.DB.prepare(
    `INSERT INTO rc_orders (
       id, access_key, sku, rail, chain, ccy, amount, pay_to,
       state, provider_ref, provider_session, pay_url, created_at, expires_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'open', ?, ?, ?, ?, ?)`,
  )
    .bind(
      row.id,
      row.access_key,
      row.sku,
      row.rail,
      row.chain ?? null,
      row.ccy,
      row.amount,
      row.pay_to ?? null,
      row.provider_ref ?? null,
      row.provider_session ?? null,
      row.pay_url ?? null,
      created,
      row.expires_at ?? null,
    )
    .run();
}

// Attach remote checkout session ID and redirect URL to an existing order.
export async function attachSession(env, id, session, url) {
  const res = await env.DB.prepare(
    "UPDATE rc_orders SET provider_session = ?, pay_url = ? WHERE id = ?",
  )
    .bind(session, url, id)
    .run();
  return changed(res);
}

// Fetch an order by ID, optionally restricted to a specific rail.
export async function getOrder(env, id, rail) {
  if (!id) return null;
  if (rail) {
    const row = await env.DB.prepare("SELECT * FROM rc_orders WHERE id = ? AND rail = ?")
      .bind(id, rail)
      .first();
    return row || null;
  }
  const row = await env.DB.prepare("SELECT * FROM rc_orders WHERE id = ?").bind(id).first();
  return row || null;
}

// Fetch an order by its remote provider session ID.
export async function getBySession(env, session) {
  if (!session) return null;
  const row = await env.DB.prepare("SELECT * FROM rc_orders WHERE provider_session = ?")
    .bind(session)
    .first();
  return row || null;
}

// Fetch an order by rail and unique provider reference.
export async function getByRef(env, rail, ref) {
  if (!rail || !ref) return null;
  const row = await env.DB.prepare(
    "SELECT * FROM rc_orders WHERE rail = ? AND provider_ref = ?",
  )
    .bind(rail, ref)
    .first();
  return row || null;
}

// Atomically settle an open or void order when unpaid and provider_ref is unique on that rail.
export async function settle(env, id, rail, ref, nextState = "paid") {
  const ts = nowIso();
  const closed = nextState === "paid" ? null : ts;
  const res = await env.DB.prepare(
    `UPDATE rc_orders
     SET state = ?, provider_ref = ?, paid_at = ?, closed_at = ?
     WHERE id = ?
       AND rail = ?
       AND state IN ('open', 'void')
       AND paid_at IS NULL
       AND provider_ref IS NULL
       AND NOT EXISTS (SELECT 1 FROM rc_orders WHERE rail = ? AND provider_ref = ?)`,
  )
    .bind(nextState, ref, ts, closed, id, rail, rail, ref)
    .run();
  return changed(res);
}

// Transition an open or paid order into frozen state.
export async function freeze(env, id) {
  const res = await env.DB.prepare(
    "UPDATE rc_orders SET state = 'frozen', closed_at = ? WHERE id = ? AND state IN ('open', 'paid')",
  )
    .bind(nowIso(), id)
    .run();
  return changed(res);
}

// Transition a paid or frozen order into refunded state.
export async function markRefunded(env, id) {
  const res = await env.DB.prepare(
    "UPDATE rc_orders SET state = 'refunded', closed_at = ? WHERE id = ? AND state IN ('paid', 'frozen')",
  )
    .bind(nowIso(), id)
    .run();
  return changed(res);
}

// Close an Alipay order into the given terminal state with closed_at timestamp.
export async function closeAlipay(env, id, state) {
  const res = await env.DB.prepare(
    "UPDATE rc_orders SET state = ?, closed_at = ? WHERE id = ? AND rail = 'alipay'",
  )
    .bind(state, nowIso(), id)
    .run();
  return changed(res);
}

// Transition an open order into void state.
export async function voidOrder(env, id) {
  const res = await env.DB.prepare(
    "UPDATE rc_orders SET state = 'void', closed_at = ? WHERE id = ? AND state = 'open'",
  )
    .bind(nowIso(), id)
    .run();
  return changed(res);
}

// Record an idempotent webhook event key and return true only when newly inserted.
export async function recordEvent(env, key, id, kind) {
  const res = await env.DB.prepare(
    "INSERT OR IGNORE INTO rc_events (event_key, order_id, kind, created_at) VALUES (?, ?, ?, ?)",
  )
    .bind(key, id ?? null, kind, nowIso())
    .run();
  return changed(res);
}

// Record a refund row with state ok if its refund_key has not been seen yet.
export async function recordRefund(env, key, id, amount) {
  const res = await env.DB.prepare(
    "INSERT OR IGNORE INTO rc_refunds (refund_key, order_id, amount, state, created_at) VALUES (?, ?, ?, 'ok', ?)",
  )
    .bind(key, id, amount, nowIso())
    .run();
  return changed(res);
}

// Sum integer cents across all successful refund rows for an order.
export async function refundedCents(env, id) {
  const { results } = await env.DB.prepare(
    "SELECT amount FROM rc_refunds WHERE order_id = ? AND state = 'ok'",
  )
    .bind(id)
    .all();
  let sum = 0;
  for (const r of results || []) {
    sum += toCents(r.amount) || 0;
  }
  return sum;
}

// Count paid orders for a given SKU.
export async function countPaid(env, sku) {
  const row = await env.DB.prepare(
    "SELECT COUNT(*) AS cnt FROM rc_orders WHERE sku = ? AND state = 'paid'",
  )
    .bind(sku)
    .first();
  return Number(row?.cnt || 0);
}

// Find a paid order for a SKU matching either internal order ID or external provider_ref.
export async function findPaidByRef(env, sku, ref) {
  if (!sku || !ref) return null;
  const row = await env.DB.prepare(
    "SELECT * FROM rc_orders WHERE sku = ? AND state = 'paid' AND (id = ? OR provider_ref = ?) LIMIT 1",
  )
    .bind(sku, ref, ref)
    .first();
  return row || null;
}

// Count restore lookup misses for an IP digest since the given ISO timestamp.
export async function restoreMisses(env, digest, sinceIso) {
  const row = await env.DB.prepare(
    "SELECT COUNT(*) AS cnt FROM rc_restore_misses WHERE ip_digest = ? AND created_at >= ?",
  )
    .bind(digest, sinceIso)
    .first();
  return Number(row?.cnt || 0);
}

// Append a restore miss timestamp for an IP digest.
export async function recordMiss(env, digest) {
  await env.DB.prepare(
    "INSERT INTO rc_restore_misses (ip_digest, created_at) VALUES (?, ?)",
  )
    .bind(digest, nowIso())
    .run();
}

// Aggregate order counts and integer cent totals grouped by sku, rail, ccy, and state.
export async function ledger(env) {
  const { results } = await env.DB.prepare(
    `SELECT sku, rail, ccy, state,
            COUNT(*) AS count,
            COALESCE(SUM(CAST(REPLACE(amount, '.', '') AS INTEGER)), 0) AS cents
     FROM rc_orders
     GROUP BY sku, rail, ccy, state
     ORDER BY sku, rail, ccy, state`,
  ).all();
  return (results || []).map((r) => ({
    sku: r.sku,
    rail: r.rail,
    ccy: r.ccy,
    state: r.state,
    count: Number(r.count || 0),
    cents: Number(r.cents || 0),
  }));
}

// List open USDT order amounts currently locked on a specific chain and recipient address.
export async function pendingAmounts(env, chain, payTo) {
  const { results } = await env.DB.prepare(
    "SELECT amount FROM rc_orders WHERE rail = 'usdt' AND state = 'open' AND chain = ? AND pay_to = ?",
  )
    .bind(chain, payTo)
    .all();
  return (results || []).map((r) => r.amount);
}

// List up to 25 open direct-mode USDT orders on tron or ton.
export async function pendingDirectOrders(env) {
  const { results } = await env.DB.prepare(
    "SELECT * FROM rc_orders WHERE rail = 'usdt' AND state = 'open' AND chain IN ('tron', 'ton') LIMIT 25",
  ).all();
  return results || [];
}

// Update chain, recipient address, and locked amount on an open USDT order.
export async function setChain(env, id, chain, payTo, amount) {
  const res = await env.DB.prepare(
    "UPDATE rc_orders SET chain = ?, pay_to = ?, amount = ? WHERE id = ? AND rail = 'usdt' AND state = 'open'",
  )
    .bind(chain, payTo, amount, id)
    .run();
  return changed(res);
}

// Void any open USDT orders whose expires_at timestamp is strictly earlier than nowIsoValue.
export async function expireStaleUsdt(env, nowIsoValue = nowIso()) {
  const res = await env.DB.prepare(
    "UPDATE rc_orders SET state = 'void', closed_at = ? WHERE rail = 'usdt' AND state = 'open' AND expires_at IS NOT NULL AND expires_at < ?",
  )
    .bind(nowIsoValue, nowIsoValue)
    .run();
  return changed(res);
}
