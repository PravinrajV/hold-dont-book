// Counters for rate limits and the daily model allowance, kept in D1 so every
// instance of a site sees the same count.

/**
 * Count one use of a limited thing, and say whether it is over the limit.
 *
 * :param db: The D1 database.
 * :param key: The counter key.
 * :param limit: The most allowed in the window.
 * :param windowMs: The window length.
 * :param now: The current Date.
 * :return: True when this use is over the limit.
 */
export async function overLimit(db, key, limit, windowMs, now) {
  const nowIso = now.toISOString();
  const expires = new Date(now.getTime() + windowMs).toISOString();
  const row = await db.prepare(
    `INSERT INTO counters (key, value, expires_at) VALUES (?1, 1, ?2)
     ON CONFLICT(key) DO UPDATE SET
       value = CASE WHEN counters.expires_at <= ?3 THEN 1 ELSE counters.value + 1 END,
       expires_at = CASE WHEN counters.expires_at <= ?3 THEN ?2 ELSE counters.expires_at END
     RETURNING value`,
  ).bind(key, expires, nowIso).first();
  return row.value > limit;
}
