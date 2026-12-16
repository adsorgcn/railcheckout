function cloneRow(row) {
  return row ? { ...row } : null;
}

function normalizeSql(sql) {
  return String(sql || "").replace(/\s+/g, " ").trim();
}

// Create an isolated in-memory D1 database double supporting store.mjs queries.
export function createFakeD1() {
  const orders = new Map();
  const events = new Map();
  const refunds = new Map();
  const misses = [];
  let missSeq = 1;

  function execute(rawSql, args) {
    const sql = normalizeSql(rawSql);

    if (sql.startsWith("INSERT INTO rc_orders ")) {
      const [
        id,
        access_key,
        sku,
        rail,
        chain,
        ccy,
        amount,
        pay_to,
        provider_ref,
        provider_session,
        pay_url,
        created_at,
        expires_at,
      ] = args;
      if (orders.has(id)) throw new Error("UNIQUE constraint failed: rc_orders.id");
      if (provider_ref !== null && provider_ref !== undefined) {
        for (const row of orders.values()) {
          if (row.rail === rail && row.provider_ref === provider_ref) {
            throw new Error("UNIQUE constraint failed: rc_orders.rail, rc_orders.provider_ref");
          }
        }
      }
      if (rail === "usdt" && pay_to !== null && pay_to !== undefined) {
        for (const row of orders.values()) {
          if (
            row.rail === "usdt" &&
            row.state === "open" &&
            row.chain === chain &&
            row.pay_to === pay_to &&
            row.amount === amount
          ) {
            throw new Error("UNIQUE constraint failed: usdt open slot");
          }
        }
      }
      orders.set(id, {
        id,
        access_key,
        sku,
        rail,
        chain: chain ?? null,
        ccy,
        amount,
        pay_to: pay_to ?? null,
        state: "open",
        provider_ref: provider_ref ?? null,
        provider_session: provider_session ?? null,
        pay_url: pay_url ?? null,
        created_at,
        expires_at: expires_at ?? null,
        paid_at: null,
        closed_at: null,
      });
      return { results: [], meta: { changes: 1 } };
    }

    if (sql === "UPDATE rc_orders SET provider_session = ?, pay_url = ? WHERE id = ?") {
      const [session, url, id] = args;
      const row = orders.get(id);
      if (!row) return { results: [], meta: { changes: 0 } };
      row.provider_session = session;
      row.pay_url = url;
      return { results: [], meta: { changes: 1 } };
    }

    if (sql === "SELECT * FROM rc_orders WHERE id = ? AND rail = ?") {
      const [id, rail] = args;
      const row = orders.get(id);
      const hit = row && row.rail === rail ? [cloneRow(row)] : [];
      return { results: hit, meta: { changes: 0 } };
    }

    if (sql === "SELECT * FROM rc_orders WHERE id = ?") {
      const row = orders.get(args[0]);
      return { results: row ? [cloneRow(row)] : [], meta: { changes: 0 } };
    }

    if (sql === "SELECT * FROM rc_orders WHERE provider_session = ?") {
      const [session] = args;
      for (const row of orders.values()) {
        if (row.provider_session === session) {
          return { results: [cloneRow(row)], meta: { changes: 0 } };
        }
      }
      return { results: [], meta: { changes: 0 } };
    }

    if (sql === "SELECT * FROM rc_orders WHERE rail = ? AND provider_ref = ?") {
      const [rail, ref] = args;
      for (const row of orders.values()) {
        if (row.rail === rail && row.provider_ref === ref) {
          return { results: [cloneRow(row)], meta: { changes: 0 } };
        }
      }
      return { results: [], meta: { changes: 0 } };
    }

    if (sql.startsWith("UPDATE rc_orders SET state = ?, provider_ref = ?, paid_at = ?, closed_at = ?")) {
      const [nextState, ref, ts, closed, id, rail, checkRail, checkRef] = args;
      const row = orders.get(id);
      if (
        !row ||
        row.rail !== rail ||
        (row.state !== "open" && row.state !== "void") ||
        row.paid_at !== null ||
        row.provider_ref !== null
      ) {
        return { results: [], meta: { changes: 0 } };
      }
      for (const other of orders.values()) {
        if (other.rail === checkRail && other.provider_ref === checkRef) {
          return { results: [], meta: { changes: 0 } };
        }
      }
      row.state = nextState;
      row.provider_ref = ref;
      row.paid_at = ts;
      row.closed_at = closed;
      return { results: [], meta: { changes: 1 } };
    }

    if (sql === "UPDATE rc_orders SET state = 'frozen', closed_at = ? WHERE id = ? AND state IN ('open', 'paid')") {
      const [ts, id] = args;
      const row = orders.get(id);
      if (!row || (row.state !== "open" && row.state !== "paid")) {
        return { results: [], meta: { changes: 0 } };
      }
      row.state = "frozen";
      row.closed_at = ts;
      return { results: [], meta: { changes: 1 } };
    }

    if (sql === "UPDATE rc_orders SET state = 'refunded', closed_at = ? WHERE id = ? AND state IN ('paid', 'frozen')") {
      const [ts, id] = args;
      const row = orders.get(id);
      if (!row || (row.state !== "paid" && row.state !== "frozen")) {
        return { results: [], meta: { changes: 0 } };
      }
      row.state = "refunded";
      row.closed_at = ts;
      return { results: [], meta: { changes: 1 } };
    }

    if (sql === "UPDATE rc_orders SET state = ?, closed_at = ? WHERE id = ? AND rail = 'alipay'") {
      const [nextState, ts, id] = args;
      const row = orders.get(id);
      if (!row || row.rail !== "alipay") return { results: [], meta: { changes: 0 } };
      row.state = nextState;
      row.closed_at = ts;
      return { results: [], meta: { changes: 1 } };
    }

    if (sql === "UPDATE rc_orders SET state = 'void', closed_at = ? WHERE id = ? AND state = 'open'") {
      const [ts, id] = args;
      const row = orders.get(id);
      if (!row || row.state !== "open") return { results: [], meta: { changes: 0 } };
      row.state = "void";
      row.closed_at = ts;
      return { results: [], meta: { changes: 1 } };
    }

    if (sql.startsWith("INSERT OR IGNORE INTO rc_events ")) {
      const [key, order_id, kind, created_at] = args;
      if (events.has(key)) return { results: [], meta: { changes: 0 } };
      events.set(key, { event_key: key, order_id, kind, created_at });
      return { results: [], meta: { changes: 1 } };
    }

    if (sql.startsWith("INSERT OR IGNORE INTO rc_refunds ")) {
      const [key, order_id, amount, created_at] = args;
      if (refunds.has(key)) return { results: [], meta: { changes: 0 } };
      refunds.set(key, { refund_key: key, order_id, amount, state: "ok", created_at });
      return { results: [], meta: { changes: 1 } };
    }

    if (sql === "SELECT amount FROM rc_refunds WHERE order_id = ? AND state = 'ok'") {
      const [id] = args;
      const list = [];
      for (const r of refunds.values()) {
        if (r.order_id === id && r.state === "ok") list.push({ amount: r.amount });
      }
      return { results: list, meta: { changes: 0 } };
    }

    if (sql === "SELECT COUNT(*) AS cnt FROM rc_orders WHERE sku = ? AND state = 'paid'") {
      const [sku] = args;
      let cnt = 0;
      for (const row of orders.values()) {
        if (row.sku === sku && row.state === "paid") cnt++;
      }
      return { results: [{ cnt }], meta: { changes: 0 } };
    }

    if (sql === "SELECT * FROM rc_orders WHERE sku = ? AND state = 'paid' AND (id = ? OR provider_ref = ?) LIMIT 1") {
      const [sku, refA, refB] = args;
      for (const row of orders.values()) {
        if (row.sku === sku && row.state === "paid" && (row.id === refA || row.provider_ref === refB)) {
          return { results: [cloneRow(row)], meta: { changes: 0 } };
        }
      }
      return { results: [], meta: { changes: 0 } };
    }

    if (sql === "SELECT COUNT(*) AS cnt FROM rc_restore_misses WHERE ip_digest = ? AND created_at >= ?") {
      const [digest, sinceIso] = args;
      const cnt = misses.filter((m) => m.ip_digest === digest && m.created_at >= sinceIso).length;
      return { results: [{ cnt }], meta: { changes: 0 } };
    }

    if (sql === "INSERT INTO rc_restore_misses (ip_digest, created_at) VALUES (?, ?)") {
      const [ip_digest, created_at] = args;
      misses.push({ id: missSeq++, ip_digest, created_at });
      return { results: [], meta: { changes: 1 } };
    }

    if (sql.startsWith("SELECT sku, rail, ccy, state, COUNT(*) AS count")) {
      const groups = new Map();
      for (const row of orders.values()) {
        const gKey = `${row.sku}\0${row.rail}\0${row.ccy}\0${row.state}`;
        const cents = parseInt(String(row.amount || "0").replace(".", ""), 10) || 0;
        const cur = groups.get(gKey) || {
          sku: row.sku,
          rail: row.rail,
          ccy: row.ccy,
          state: row.state,
          count: 0,
          cents: 0,
        };
        cur.count += 1;
        cur.cents += cents;
        groups.set(gKey, cur);
      }
      const sorted = [...groups.values()].sort((a, b) =>
        `${a.sku}:${a.rail}:${a.ccy}:${a.state}`.localeCompare(`${b.sku}:${b.rail}:${b.ccy}:${b.state}`),
      );
      return { results: sorted, meta: { changes: 0 } };
    }

    if (sql === "SELECT amount FROM rc_orders WHERE rail = 'usdt' AND state = 'open' AND chain = ? AND pay_to = ?") {
      const [chain, payTo] = args;
      const list = [];
      for (const row of orders.values()) {
        if (row.rail === "usdt" && row.state === "open" && row.chain === chain && row.pay_to === payTo) {
          list.push({ amount: row.amount });
        }
      }
      return { results: list, meta: { changes: 0 } };
    }

    if (sql === "SELECT * FROM rc_orders WHERE rail = 'usdt' AND state = 'open' AND chain IN ('tron', 'ton') LIMIT 25") {
      const list = [];
      for (const row of orders.values()) {
        if (row.rail === "usdt" && row.state === "open" && (row.chain === "tron" || row.chain === "ton")) {
          list.push(cloneRow(row));
          if (list.length >= 25) break;
        }
      }
      return { results: list, meta: { changes: 0 } };
    }

    if (sql === "UPDATE rc_orders SET chain = ?, pay_to = ?, amount = ? WHERE id = ? AND rail = 'usdt' AND state = 'open'") {
      const [chain, payTo, amount, id] = args;
      const row = orders.get(id);
      if (!row || row.rail !== "usdt" || row.state !== "open") {
        return { results: [], meta: { changes: 0 } };
      }
      row.chain = chain;
      row.pay_to = payTo;
      row.amount = amount;
      return { results: [], meta: { changes: 1 } };
    }

    if (sql === "UPDATE rc_orders SET state = 'void', closed_at = ? WHERE rail = 'usdt' AND state = 'open' AND expires_at IS NOT NULL AND expires_at < ?") {
      const [closedTs, cutoff] = args;
      let changes = 0;
      for (const row of orders.values()) {
        if (row.rail === "usdt" && row.state === "open" && row.expires_at && row.expires_at < cutoff) {
          row.state = "void";
          row.closed_at = closedTs;
          changes++;
        }
      }
      return { results: [], meta: { changes } };
    }

    throw new Error(`Unsupported SQL in fake-d1: ${sql}`);
  }

  return {
    prepare(sql) {
      let bound = [];
      const stmt = {
        bind(...args) {
          bound = args;
          return stmt;
        },
        async run() {
          return execute(sql, bound);
        },
        async first() {
          const { results } = execute(sql, bound);
          return results[0] ?? null;
        },
        async all() {
          return execute(sql, bound);
        },
      };
      return stmt;
    },
  };
}
