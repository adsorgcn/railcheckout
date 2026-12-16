CREATE TABLE IF NOT EXISTS rc_orders (
  id TEXT PRIMARY KEY,
  access_key TEXT NOT NULL,
  sku TEXT NOT NULL,
  rail TEXT NOT NULL CHECK (rail IN ('card', 'alipay', 'usdt', 'gift')),
  chain TEXT,
  ccy TEXT NOT NULL CHECK (ccy IN ('USD', 'CNY', 'USDT')),
  amount TEXT NOT NULL,
  pay_to TEXT,
  state TEXT NOT NULL CHECK (state IN ('open', 'paid', 'frozen', 'refunded', 'void')),
  provider_ref TEXT,
  provider_session TEXT,
  pay_url TEXT,
  created_at TEXT NOT NULL,
  expires_at TEXT,
  paid_at TEXT,
  closed_at TEXT
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_rc_orders_rail_ref
  ON rc_orders (rail, provider_ref)
  WHERE provider_ref IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_rc_orders_usdt_slot
  ON rc_orders (chain, pay_to, amount)
  WHERE rail = 'usdt' AND state = 'open' AND pay_to IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_rc_orders_sku_state_rail
  ON rc_orders (sku, state, rail);

CREATE TABLE IF NOT EXISTS rc_events (
  event_key TEXT PRIMARY KEY,
  order_id TEXT,
  kind TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS rc_refunds (
  refund_key TEXT PRIMARY KEY,
  order_id TEXT NOT NULL,
  amount TEXT NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('ok', 'failed')),
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_rc_refunds_order_state
  ON rc_refunds (order_id, state);

CREATE TABLE IF NOT EXISTS rc_restore_misses (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ip_digest TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_rc_restore_misses_ip_time
  ON rc_restore_misses (ip_digest, created_at);
