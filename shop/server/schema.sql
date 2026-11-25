-- Cobble & Chain hold requests. There is no bookings table on purpose.
CREATE TABLE IF NOT EXISTS holds (
  code TEXT PRIMARY KEY,
  request_id TEXT NOT NULL UNIQUE,
  service_id TEXT NOT NULL,
  slot_start TEXT NOT NULL,
  slot_end TEXT NOT NULL,
  price_cents INTEGER NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('requested', 'approved', 'declined', 'expired')),
  expired_because TEXT,
  created_at TEXT NOT NULL,
  respond_by TEXT NOT NULL,
  decided_at TEXT,
  hold_until TEXT,
  decline_reason TEXT,
  customer_name TEXT,
  customer_contact TEXT,
  note TEXT,
  channel TEXT NOT NULL,
  caller_origin TEXT
);
CREATE INDEX IF NOT EXISTS holds_slot ON holds (status, slot_start);
CREATE INDEX IF NOT EXISTS holds_created ON holds (created_at);

CREATE TABLE IF NOT EXISTS counters (
  key TEXT PRIMARY KEY,
  value INTEGER NOT NULL,
  expires_at TEXT NOT NULL
);
