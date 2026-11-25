-- Hold requests for one hold site. There is no bookings table on purpose.
-- A new database gets this whole file. An existing one from before contact_key needs
-- holds/server/migrations/0001-contact-key.sql once.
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
  caller_origin TEXT,
  contact_key TEXT
);
CREATE INDEX IF NOT EXISTS holds_slot ON holds (status, slot_start);
CREATE INDEX IF NOT EXISTS holds_created ON holds (created_at);
CREATE INDEX IF NOT EXISTS holds_person ON holds (service_id, contact_key, status);

CREATE TABLE IF NOT EXISTS counters (
  key TEXT PRIMARY KEY,
  value INTEGER NOT NULL,
  expires_at TEXT NOT NULL
);
