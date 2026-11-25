-- Adds the hashed contact used to keep one person to one open hold per item.
-- Safe on a live database: it adds a column and an index and changes no rows.
-- Older rows keep contact_key NULL, so they never count against anyone.
ALTER TABLE holds ADD COLUMN contact_key TEXT;
CREATE INDEX IF NOT EXISTS holds_person ON holds (service_id, contact_key, status);
