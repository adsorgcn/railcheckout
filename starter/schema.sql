-- RailCheckout Three-Rail D1 Schema (Creem USD + Alipay CNY + Self-Custody USDT)
-- Apply via cf CLI or Wrangler (handled automatically by your AI agent via AGENTS.md)

CREATE TABLE IF NOT EXISTS rail_orders (
  order_id        TEXT PRIMARY KEY,
  download_token  TEXT NOT NULL,
  product_id      TEXT NOT NULL,
  rail            TEXT NOT NULL CHECK (rail IN ('creem', 'alipay', 'usdt', 'gift')),
  network         TEXT,
  currency        TEXT NOT NULL CHECK (currency IN ('USD', 'CNY', 'USDT')),
  amount          TEXT NOT NULL,
  pay_address     TEXT,
  status          TEXT NOT NULL CHECK (status IN ('PENDING', 'PAID', 'DISPUTED', 'REFUNDED', 'EXPIRED')),
  external_tx_id  TEXT,
  session_id      TEXT,
  checkout_url    TEXT,
  created_at      TEXT NOT NULL,
  expires_at      TEXT,
  paid_at         TEXT,
  closed_at       TEXT
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_rail_orders_external_tx
  ON rail_orders (rail, external_tx_id)
  WHERE external_tx_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_rail_orders_usdt_lock
  ON rail_orders (network, pay_address, amount)
  WHERE rail = 'usdt' AND status = 'PENDING' AND pay_address IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_rail_orders_product_status
  ON rail_orders (product_id, status, rail);

CREATE TABLE IF NOT EXISTS rail_events (
  event_key   TEXT PRIMARY KEY,
  order_id    TEXT NOT NULL,
  event_type  TEXT NOT NULL,
  created_at  TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS rail_refunds (
  refund_key  TEXT PRIMARY KEY,
  order_id    TEXT NOT NULL,
  amount      TEXT NOT NULL,
  status      TEXT NOT NULL CHECK (status IN ('PENDING', 'SUCCESS', 'FAILED')),
  created_at  TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_rail_refunds_order
  ON rail_refunds (order_id, status);

CREATE TABLE IF NOT EXISTS rail_recovery_limiter (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  ip_digest   TEXT NOT NULL,
  created_at  TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_rail_recovery_ip_day
  ON rail_recovery_limiter (ip_digest, created_at);
