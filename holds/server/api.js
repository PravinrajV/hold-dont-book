// A hold site's own server: hold requests, status look-ups and the owner's inbox.
// It runs as a Cloudflare Pages Function on the site's origin and stores records in D1.
// Every site-specific value comes from the site's hold-config.json, through hold-rules.js.
// The browser never gets more than it needs: a public look-up shows no personal details,
// and only a signed-in owner sees names and contacts.
import {
  RULES, SERVICES, CLOSED_DATES, STATUSES, serviceById, slotProblem, slotIsFree, slotEnd, respondBy,
  holdUntilProblem, currentStatus, detailErrors, hoursTable, localParts, addDays, formatMoney, instantLabel, normalizeCode,
  CODE_PATTERN, CODE_PREFIX, CODE_EXAMPLE, LIMITS, WORDS, CAPACITY, cap, normalizedContact,
} from "../public/js/hold-rules.js";

import { overLimit } from "./limits.js";

const CODE_ALPHABET = "ABCDEFGHJKMNPQRSTVWXYZ23456789";
const REQUEST_ID = /^[A-Za-z0-9-]{16,64}$/;
const CODE = CODE_PATTERN;
const CHANNELS = ["page", "assistant", "partner"];
const SESSION_HOURS = 8;
/** The fields a hold request may carry. Anything else is refused, never ignored. */
const REQUEST_FIELDS = ["requestId", "serviceId", "slotStart", "expectedPriceCents", "name", "contact", "note", "channel", "callerOrigin"];
/** Field names that ask for something this site never does: book, charge, or skip a step. */
const BOOKING_WORDS = /book|pay|card|charge|confirm|consent|skip|status|approv|hold_?until/i;

/** A JSON reply with no caching. */
export function json(body, status = 200, headers = {}) {
  return new Response(JSON.stringify(body), {
    status: status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...headers },
  });
}

function refuse(reason, field = null, status = 422, extra = {}) {
  return json({ ok: false, reason: reason, ...(field ? { field: field } : {}), ...extra }, status);
}

function randomCode() {
  const bytes = new Uint8Array(6);
  crypto.getRandomValues(bytes);
  return `${CODE_PREFIX}-` + Array.from(bytes, (b) => CODE_ALPHABET[b % CODE_ALPHABET.length]).join("");
}

async function sha256Hex(text) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

async function hmacHex(secret, text) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(text));
  return Array.from(new Uint8Array(sig), (b) => b.toString(16).padStart(2, "0")).join("");
}

function sameText(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) {
    return false;
  }
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

async function clientKey(request, env) {
  const ip = request.headers.get("CF-Connecting-IP") || "local";
  return (await sha256Hex(`${env.SESSION_SECRET || "dev"}|${ip}`)).slice(0, 24);
}

/** Turn a stored row into the public view: no name, contact or note. */
export function publicView(row, now) {
  const service = serviceById(row.service_id);
  const live = currentStatus({ status: row.status, respondBy: row.respond_by, holdUntil: row.hold_until, expiredBecause: row.expired_because }, now);
  return {
    code: row.code,
    status: live.status,
    expiredBecause: live.expiredBecause,
    serviceId: row.service_id,
    service: service ? service.name : row.service_id,
    slotStart: row.slot_start,
    slotEnd: row.slot_end,
    slotLabel: instantLabel(row.slot_start),
    priceCents: row.price_cents,
    price: formatMoney(row.price_cents),
    requestedAt: row.created_at,
    respondBy: row.respond_by,
    respondByLabel: instantLabel(row.respond_by),
    holdUntil: row.hold_until,
    holdUntilLabel: row.hold_until ? instantLabel(row.hold_until) : null,
    declineReason: row.decline_reason,
    channel: row.channel,
  };
}

function ownerView(row, now) {
  return {
    ...publicView(row, now),
    customerName: row.customer_name,
    customerContact: row.customer_contact,
    note: row.note,
    callerOrigin: row.caller_origin,
    decidedAt: row.decided_at,
  };
}

/** Write lazily computed expiry back, so the record and the view agree. */
async function settleExpired(db, now) {
  const nowIso = now.toISOString();
  await db.batch([
    db.prepare("UPDATE holds SET status = 'expired', expired_because = 'no_answer' WHERE status = 'requested' AND respond_by <= ?1").bind(nowIso),
    db.prepare("UPDATE holds SET status = 'expired', expired_because = 'hold_ended' WHERE status = 'approved' AND hold_until <= ?1").bind(nowIso),
    db.prepare("UPDATE holds SET customer_name = NULL, customer_contact = NULL, note = NULL, contact_key = NULL WHERE slot_end <= ?1 AND (customer_contact IS NOT NULL OR contact_key IS NOT NULL)")
      .bind(new Date(now.getTime() - LIMITS.personalDataDays * 86400000).toISOString()),
    db.prepare("DELETE FROM counters WHERE expires_at <= ?1").bind(nowIso),
  ]);
}

async function busyIntervals(db, now) {
  const { results } = await db.prepare(
    "SELECT slot_start, slot_end, service_id FROM holds WHERE status = 'approved' AND hold_until > ?1 AND slot_end > ?1 ORDER BY slot_start",
  ).bind(now.toISOString()).all();
  return results.map((row) => ({ start: row.slot_start, end: row.slot_end, serviceId: row.service_id }));
}

/**
 * The site's public state: what the page shows and the agent reads.
 */
export async function shopState(db, now) {
  await settleExpired(db, now);
  const today = localParts(now).date;
  return {
    ok: true,
    now: now.toISOString(),
    today: today,
    lastRequestDay: addDays(today, RULES.windowDays),
    services: SERVICES.map((s) => ({ id: s.id, name: s.name, minutes: s.minutes, priceCents: s.priceCents, price: formatMoney(s.priceCents), blurb: s.blurb })),
    hours: hoursTable(),
    closedDates: CLOSED_DATES,
    rules: RULES,
    capacity: CAPACITY,
    busy: await busyIntervals(db, now),
  };
}

function cleanText(value, max) {
  return String(value ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, max);
}

/**
 * Check a new hold request without storing it. The page's dialog and the server use
 * the same rules; the server's answer is the one that counts.
 */
export function requestProblem(body, now, busy) {
  if (!body || typeof body !== "object") {
    return { reason: "The request was empty.", field: "request" };
  }
  for (const key of Object.keys(body)) {
    if (!REQUEST_FIELDS.includes(key)) {
      return BOOKING_WORDS.test(key)
        ? { reason: "This site can't book, take payment or skip the visitor's own confirmation. It only sends the owner a hold request, which the visitor confirms first.", field: key, refusedBooking: true }
        : { reason: `A hold request has no field called "${key.slice(0, 40)}".`, field: key };
    }
  }
  if (typeof body.requestId !== "string" || !REQUEST_ID.test(body.requestId)) {
    return { reason: "The request id is missing or malformed.", field: "requestId" };
  }
  const service = serviceById(body.serviceId);
  if (!service) {
    return { reason: `That isn't one of our ${WORDS.itemsNoun}.`, field: "serviceId" };
  }
  const slot = slotProblem(body.serviceId, body.slotStart, now);
  if (slot) {
    return { reason: slot, field: "slotStart" };
  }
  if (!Number.isInteger(body.expectedPriceCents) || body.expectedPriceCents !== service.priceCents) {
    return { reason: `The price changed. A ${service.name.toLowerCase()} is ${formatMoney(service.priceCents)} now. Check it and ask again.`, field: "expectedPriceCents", priceCents: service.priceCents };
  }
  if (!slotIsFree(body.serviceId, new Date(body.slotStart).toISOString(), busy)) {
    return { reason: "That time is already held for someone else. Pick another time.", field: "slotStart" };
  }
  const errors = detailErrors(body);
  const first = Object.keys(errors)[0];
  if (first) {
    return { reason: Object.values(errors).join(" "), field: first, errors: errors };
  }
  if (!CHANNELS.includes(body.channel)) {
    return { reason: "Unknown request channel.", field: "channel" };
  }
  if (body.callerOrigin != null) {
    try {
      const origin = new URL(body.callerOrigin).origin;
      if (origin !== body.callerOrigin || origin.length > 120) {
        throw new Error("not an origin");
      }
    } catch {
      return { reason: "The calling site's origin is malformed.", field: "callerOrigin" };
    }
  }
  return null;
}

/** POST /api/holds */
export async function createHold(request, env, now) {
  const db = env.DB;
  let body;
  try {
    body = await request.json();
  } catch {
    return refuse("The request wasn't valid JSON.", "request", 400);
  }
  await settleExpired(db, now);
  // A repeat of a request that already arrived returns that record, so a retry by the
  // site's own server code can never create a second hold.
  if (body && typeof body.requestId === "string" && REQUEST_ID.test(body.requestId)) {
    const seen = await db.prepare("SELECT * FROM holds WHERE request_id = ?1").bind(body.requestId).first();
    if (seen) {
      const asked = new Date(body.slotStart);
      const same = seen.service_id === body.serviceId && !Number.isNaN(asked.getTime()) && seen.slot_start === asked.toISOString();
      return same ? json({ ok: true, repeated: true, hold: publicView(seen, now) }) : refuse("That request id was already used for a different request.", "requestId", 409);
    }
  }
  const problem = requestProblem(body, now, await busyIntervals(db, now));
  if (problem) {
    const { reason, field, ...extra } = problem;
    return refuse(reason, field, 422, extra);
  }
  const key = await clientKey(request, env);
  if (await overLimit(db, `holds:ip:${key}`, LIMITS.holdsPerIpHour, 3600000, now)) {
    return refuse("Too many hold requests from here in the last hour. Try again later.", "request", 429);
  }
  if (await overLimit(db, `holds:day:${localParts(now).date}`, LIMITS.holdsPerDay, 86400000, now)) {
    return refuse(WORDS.dayFull, "request", 429);
  }
  const service = serviceById(body.serviceId);
  const start = new Date(body.slotStart);
  const contactKey = (await sha256Hex(`${env.SESSION_SECRET || "dev"}|contact|${normalizedContact(body.contact)}`)).slice(0, 32);
  const row = {
    code: randomCode(),
    request_id: body.requestId,
    service_id: service.id,
    slot_start: start.toISOString(),
    slot_end: slotEnd(start, service).toISOString(),
    price_cents: service.priceCents,
    status: "requested",
    created_at: now.toISOString(),
    respond_by: respondBy(start.toISOString(), now),
    customer_name: cleanText(body.name, 80),
    customer_contact: cleanText(body.contact, 120),
    note: cleanText(body.note, 300) || null,
    channel: body.channel,
    caller_origin: body.callerOrigin || null,
    contact_key: contactKey,
  };
  // One person, one open hold per item. The check and the insert are one conditional
  // statement, so two requests racing from the same person cannot both get in.
  const inserted = await db.prepare(
    `INSERT INTO holds (code, request_id, service_id, slot_start, slot_end, price_cents, status, created_at, respond_by,
       customer_name, customer_contact, note, channel, caller_origin, contact_key)
     SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15
     WHERE (SELECT COUNT(*) FROM holds mine WHERE mine.service_id = ?3 AND mine.contact_key = ?15
       AND ((mine.status = 'requested' AND mine.respond_by > ?8) OR (mine.status = 'approved' AND mine.hold_until > ?8))) < ?16`,
  ).bind(row.code, row.request_id, row.service_id, row.slot_start, row.slot_end, row.price_cents, row.status, row.created_at,
    row.respond_by, row.customer_name, row.customer_contact, row.note, row.channel, row.caller_origin, row.contact_key,
    LIMITS.activeHoldsPerPersonPerItem || 1).run();
  if (!inserted.meta || inserted.meta.changes !== 1) {
    return refuse(`There's already an open hold request for a ${service.name.toLowerCase()} under that contact. Wait for the owner's answer, or check it with its code, before asking again.`, "contact", 409);
  }
  return json({ ok: true, repeated: false, hold: publicView(row, now) }, 201);
}

/** GET /api/holds/:code */
export async function getHold(code, env, now) {
  if (!CODE.test(code)) {
    return refuse(`Hold codes look like ${CODE_EXAMPLE}.`, "code", 404);
  }
  await settleExpired(env.DB, now);
  const row = await env.DB.prepare("SELECT * FROM holds WHERE code = ?1").bind(code).first();
  return row ? json({ ok: true, hold: publicView(row, now) }) : refuse(`There's no hold with the code ${code}.`, "code", 404);
}

/** GET /api/holds/by-request/:requestId, for checking a request whose outcome is unknown. */
export async function getHoldByRequest(requestId, env, now) {
  if (!REQUEST_ID.test(requestId)) {
    return refuse("The request id is malformed.", "requestId", 404);
  }
  await settleExpired(env.DB, now);
  const row = await env.DB.prepare("SELECT * FROM holds WHERE request_id = ?1").bind(requestId).first();
  return row ? json({ ok: true, arrived: true, hold: publicView(row, now) }) : json({ ok: true, arrived: false });
}

/** POST /api/owner/session */
export async function ownerSignIn(request, env, now) {
  if (!env.OWNER_PASSCODE || !env.SESSION_SECRET) {
    return refuse("The owner inbox isn't set up on this server.", "passcode", 503);
  }
  const key = await clientKey(request, env);
  if (await overLimit(env.DB, `owner:ip:${key}`, LIMITS.ownerTriesPerIp15Min, 900000, now)) {
    return refuse("Too many sign-in attempts. Wait 15 minutes.", "passcode", 429);
  }
  let body = {};
  try {
    body = await request.json();
  } catch {
    // An empty body is a wrong passcode.
  }
  if (!sameText(String(body.passcode || ""), env.OWNER_PASSCODE)) {
    return refuse("That passcode isn't right.", "passcode", 401);
  }
  const expires = new Date(now.getTime() + SESSION_HOURS * 3600000).toISOString();
  const token = `${expires}.${await hmacHex(env.SESSION_SECRET, `owner|${expires}`)}`;
  return json({ ok: true, token: token, expires: expires });
}

async function ownerFrom(request, env, now) {
  const header = request.headers.get("Authorization") || "";
  const token = header.startsWith("Owner ") ? header.slice(6) : "";
  const dot = token.lastIndexOf(".");
  if (dot < 0 || !env.SESSION_SECRET) {
    return false;
  }
  const expires = token.slice(0, dot);
  if (Number.isNaN(Date.parse(expires)) || Date.parse(expires) <= now.getTime()) {
    return false;
  }
  return sameText(token.slice(dot + 1), await hmacHex(env.SESSION_SECRET, `owner|${expires}`));
}

/** GET /api/owner/holds */
export async function ownerInbox(request, env, now) {
  if (!(await ownerFrom(request, env, now))) {
    return refuse("Sign in as the owner first.", "owner", 401);
  }
  await settleExpired(env.DB, now);
  const { results } = await env.DB.prepare(
    "SELECT * FROM holds WHERE created_at >= ?1 OR slot_end >= ?2 ORDER BY CASE status WHEN 'requested' THEN 0 WHEN 'approved' THEN 1 ELSE 2 END, slot_start LIMIT 100",
  ).bind(new Date(now.getTime() - 14 * 86400000).toISOString(), now.toISOString()).all();
  return json({ ok: true, holds: results.map((row) => ownerView(row, now)) });
}

/**
 * Check an owner's decision against the stored request. Approval must repeat the exact
 * slot and price the visitor asked for, and name a hold-until time inside the rules.
 */
export function decisionProblem(row, body, now, busy) {
  if (!row) {
    return { reason: "There's no hold with that code.", field: "code", status: 404 };
  }
  const live = currentStatus({ status: row.status, respondBy: row.respond_by, holdUntil: row.hold_until }, now);
  if (live.status === "expired") {
    return { reason: "This request already expired, so it can't be decided. Nothing is held.", field: "code", status: 409 };
  }
  if (live.status !== "requested") {
    return { reason: `This request was already ${live.status}.`, field: "code", status: 409 };
  }
  if (body.decision !== "approve" && body.decision !== "decline") {
    return { reason: "Choose approve or decline.", field: "decision", status: 422 };
  }
  if (body.decision === "decline") {
    const reason = String(body.reason ?? "");
    if (reason.length > 200) {
      return { reason: "Keep the decline reason under 200 characters.", field: "reason", status: 422 };
    }
    return null;
  }
  if (body.slotStart !== row.slot_start) {
    return { reason: `The slot doesn't match the request. It asks for ${instantLabel(row.slot_start)}.`, field: "slotStart", status: 422 };
  }
  if (body.priceCents !== row.price_cents) {
    return { reason: `The price doesn't match the request. It was quoted at ${formatMoney(row.price_cents)}.`, field: "priceCents", status: 422 };
  }
  const until = holdUntilProblem(body.holdUntil, row.slot_start, now);
  if (until) {
    return { reason: until, field: "holdUntil", status: 422 };
  }
  if (!slotIsFree(row.service_id, row.slot_start, busy)) {
    return { reason: "Another approved hold already covers that time. Decline this one or wait for the other to end.", field: "slotStart", status: 409 };
  }
  return null;
}

/** POST /api/owner/holds/:code/decision */
export async function decideHold(code, request, env, now) {
  if (!(await ownerFrom(request, env, now))) {
    return refuse("Sign in as the owner first.", "owner", 401);
  }
  let body;
  try {
    body = await request.json();
  } catch {
    return refuse("The decision wasn't valid JSON.", "request", 400);
  }
  await settleExpired(env.DB, now);
  const db = env.DB;
  const row = CODE.test(code) ? await db.prepare("SELECT * FROM holds WHERE code = ?1").bind(code).first() : null;
  const problem = decisionProblem(row, body || {}, now, await busyIntervals(db, now));
  if (problem) {
    return refuse(problem.reason, problem.field, problem.status);
  }
  const nowIso = now.toISOString();
  let result;
  let declinedOthers = 0;
  if (body.decision === "approve") {
    const holdUntil = new Date(body.holdUntil).toISOString();
    const shared = CAPACITY === "one_resource" ? 1 : 0;
    // One batch, which D1 runs as one transaction. The approval is a conditional write, so
    // two approvals racing for one time cannot both win. The second statement then declines
    // every other waiting request for the time just taken, but only if this approval landed.
    const [approved, declined] = await db.batch([
      db.prepare(
        `UPDATE holds SET status = 'approved', decided_at = ?2, hold_until = ?3
         WHERE code = ?1 AND status = 'requested' AND respond_by > ?2
           AND NOT EXISTS (SELECT 1 FROM holds other WHERE other.status = 'approved' AND other.hold_until > ?2
             AND (?4 = 1 OR other.service_id = holds.service_id)
             AND other.slot_start < holds.slot_end AND holds.slot_start < other.slot_end)`,
      ).bind(code, nowIso, holdUntil, shared),
      db.prepare(
        `UPDATE holds SET status = 'declined', decided_at = ?2, decline_reason = ?3
         WHERE status = 'requested' AND respond_by > ?2 AND code <> ?1
           AND EXISTS (SELECT 1 FROM holds won WHERE won.code = ?1 AND won.status = 'approved' AND won.decided_at = ?2
             AND (?4 = 1 OR won.service_id = holds.service_id)
             AND won.slot_start < holds.slot_end AND holds.slot_start < won.slot_end)`,
      ).bind(code, nowIso, "Someone else's request for this time was approved first.", shared),
    ]);
    result = approved;
    declinedOthers = declined.meta ? declined.meta.changes : 0;
  } else {
    result = await db.prepare(
      "UPDATE holds SET status = 'declined', decided_at = ?2, decline_reason = ?3 WHERE code = ?1 AND status = 'requested' AND respond_by > ?2",
    ).bind(code, nowIso, cleanText(body.reason, 200) || null).run();
  }
  if (!result.meta || result.meta.changes !== 1) {
    return refuse("Something changed while you decided. Reload the inbox and look again.", "code", 409);
  }
  const fresh = await db.prepare("SELECT * FROM holds WHERE code = ?1").bind(code).first();
  return json({ ok: true, hold: ownerView(fresh, now), declinedOthers: declinedOthers });
}

/**
 * Route one /api request.
 *
 * :param request: The Request.
 * :param env: Bindings: DB, OWNER_PASSCODE, SESSION_SECRET.
 * :param now: The current Date (tests pass their own).
 * :return: The Response.
 */
export async function handleApi(request, env, now = new Date()) {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, "");
  const method = request.method;
  // Business endpoints stay on this origin: no CORS headers, and writes must come from here.
  if (method !== "GET" && method !== "HEAD") {
    const origin = request.headers.get("Origin");
    if (origin && origin !== url.origin) {
      return refuse("Requests to this site's server come from its own pages.", "origin", 403);
    }
  }
  try {
    if (path === "/api/shop" && method === "GET") {
      return json(await shopState(env.DB, now));
    }
    if (path === "/api/holds" && method === "POST") {
      return await createHold(request, env, now);
    }
    let m = path.match(/^\/api\/holds\/by-request\/([^/]+)$/);
    if (m && method === "GET") {
      return await getHoldByRequest(decodeURIComponent(m[1]), env, now);
    }
    m = path.match(/^\/api\/holds\/([^/]+)$/);
    if (m && method === "GET") {
      return await getHold(normalizeCode(decodeURIComponent(m[1])), env, now);
    }
    if (path === "/api/owner/session" && method === "POST") {
      return await ownerSignIn(request, env, now);
    }
    if (path === "/api/owner/holds" && method === "GET") {
      return await ownerInbox(request, env, now);
    }
    m = path.match(/^\/api\/owner\/holds\/([^/]+)\/decision$/);
    if (m && method === "POST") {
      return await decideHold(normalizeCode(decodeURIComponent(m[1])), request, env, now);
    }
    return refuse("Not found.", "path", 404);
  } catch (error) {
    console.error("api error", error);
    return refuse(`${cap(WORDS.server)} hit an error. If you were sending something, check its status before trying again.`, "server", 500);
  }
}

export { STATUSES, LIMITS, overLimit };
