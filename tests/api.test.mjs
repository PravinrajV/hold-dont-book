// The shop's server: hold requests, look-ups, the owner's decisions, expiry and limits.
import { test } from "node:test";
import assert from "node:assert/strict";
import { makeEnv, call, rid, ownerToken, freshIp, PASSCODE } from "./helpers/http.mjs";

const NOW = new Date("2026-12-01T15:00:00Z"); // Tue 10:00 AM shop time
const WED_10 = "2026-12-02T15:00:00.000Z";
const THU_10 = "2026-12-03T15:00:00.000Z";
const later = (h) => new Date(NOW.getTime() + h * 3600000);

// Each request comes from a different person unless a test says otherwise: one person
// may have only one open hold per item.
let person = 0;
function ask(over = {}) {
  person += 1;
  return { requestId: rid(), serviceId: "basic_tune", slotStart: THU_10, expectedPriceCents: 8500, name: "Sam Rivera", contact: `sam${person}@example.com`, note: "Squeaky brakes", channel: "page", ...over };
}

async function create(env, over = {}, now = NOW) {
  return call(env, now, "POST", "/api/holds", ask(over), { ip: freshIp() });
}

const owner = (token) => ({ Authorization: `Owner ${token}` });

test("GET /api/shop gives services, hours, rules and no personal data", async () => {
  const env = makeEnv();
  const r = await call(env, NOW, "GET", "/api/shop");
  assert.equal(r.status, 200);
  assert.equal(r.data.today, "2026-12-01");
  assert.equal(r.data.services.length, 5);
  assert.equal(r.data.services.find((s) => s.id === "basic_tune").priceCents, 8500);
  assert.deepEqual(r.data.busy, []);
  assert.equal(r.headers.get("Access-Control-Allow-Origin"), null, "business endpoints send no CORS header");
});

test("a valid request is stored as requested, with a code and a respond-by time", async () => {
  const env = makeEnv();
  const r = await create(env);
  assert.equal(r.status, 201);
  assert.equal(r.data.ok, true);
  assert.match(r.data.hold.code, /^CC-[A-Z0-9]{6}$/);
  assert.equal(r.data.hold.status, "requested");
  assert.equal(r.data.hold.priceCents, 8500);
  assert.equal(r.data.hold.respondBy, "2026-12-02T15:00:00.000Z");
  assert.equal(r.data.hold.customerName, undefined, "the public view has no name");
  assert.equal(r.data.hold.customerContact, undefined);
  const look = await call(env, NOW, "GET", `/api/holds/${r.data.hold.code.toLowerCase()}`);
  assert.equal(look.status, 200);
  assert.equal(look.data.hold.code, r.data.hold.code);
  assert.equal(look.data.hold.note, undefined);
  assert.equal(JSON.stringify(look.data).includes("@example.com"), false);
});

test("a pending request does not block the time; only an approved hold does", async () => {
  const env = makeEnv();
  await create(env);
  const second = await create(env);
  assert.equal(second.status, 201);
});

test("the same request id is idempotent and never makes a second hold", async () => {
  const env = makeEnv();
  const body = ask();
  const a = await call(env, NOW, "POST", "/api/holds", body, { ip: freshIp() });
  const b = await call(env, NOW, "POST", "/api/holds", body, { ip: freshIp() });
  assert.equal(a.status, 201);
  assert.equal(b.status, 200);
  assert.equal(b.data.repeated, true);
  assert.equal(b.data.hold.code, a.data.hold.code);
  const other = await call(env, NOW, "POST", "/api/holds", { ...body, slotStart: WED_10 }, { ip: freshIp() });
  assert.equal(other.status, 409);
  const broken = await call(env, NOW, "POST", "/api/holds", { ...body, slotStart: "garbage" }, { ip: freshIp() });
  assert.equal(broken.status, 409);
  const byReq = await call(env, NOW, "GET", `/api/holds/by-request/${body.requestId}`);
  assert.deepEqual([byReq.data.arrived, byReq.data.hold.code], [true, a.data.hold.code]);
  const none = await call(env, NOW, "GET", `/api/holds/by-request/${rid(42)}`);
  assert.deepEqual(none.data, { ok: true, arrived: false });
});

test("refusals name the field and store nothing", async () => {
  const env = makeEnv();
  const cases = [
    [{ serviceId: "tire_swap" }, "serviceId", /isn't one of our services/],
    [{ slotStart: "2026-12-06T15:00:00.000Z" }, "slotStart", /Sundays/],
    [{ slotStart: "2026-12-01T16:00:00.000Z" }, "slotStart", /notice/],
    [{ expectedPriceCents: 7000 }, "expectedPriceCents", /price changed.*\$85/],
    [{ name: "" }, "name", /Add your name/],
    [{ contact: "nope" }, "contact", /only have digits/],
    [{ channel: "fax" }, "channel", /channel/],
    [{ requestId: "short" }, "requestId", /request id/],
    [{ callerOrigin: "https://desk.test/path" }, "callerOrigin", /origin is malformed/],
  ];
  for (const [over, field, reason] of cases) {
    const r = await create(env, over);
    assert.equal(r.status, 422, JSON.stringify(over));
    assert.equal(r.data.ok, false);
    assert.equal(r.data.field, field);
    assert.match(r.data.reason, reason);
  }
  const bad = await call(env, NOW, "POST", "/api/holds", "{not json", { ip: freshIp() });
  assert.equal(bad.status, 400);
  const token = await ownerToken(env, NOW);
  const inbox = await call(env, NOW, "GET", "/api/owner/holds", undefined, owner(token));
  assert.equal(inbox.data.holds.length, 0);
});

test("writes from another origin are refused; reads need no origin", async () => {
  const env = makeEnv();
  const r = await call(env, NOW, "POST", "/api/holds", ask(), { Origin: "https://evil.test", ip: freshIp() });
  assert.equal(r.status, 403);
  assert.equal(r.data.field, "origin");
  const read = await call(env, NOW, "GET", "/api/shop", undefined, { Origin: "https://evil.test" });
  assert.equal(read.status, 200);
});

test("unknown codes and paths give plain 404s", async () => {
  const env = makeEnv();
  const missing = await call(env, NOW, "GET", "/api/holds/CC-ZZZZZZ");
  assert.equal(missing.status, 404);
  assert.match(missing.data.reason, /no hold with the code CC-ZZZZZZ/);
  const malformed = await call(env, NOW, "GET", "/api/holds/hello");
  assert.equal(malformed.status, 404);
  assert.match(malformed.data.reason, /look like CC-/);
  const path = await call(env, NOW, "GET", "/api/nothing");
  assert.equal(path.status, 404);
});

test("owner sign-in: wrong passcode, rate limit, expired and forged tokens", async () => {
  const env = makeEnv();
  const ip = freshIp();
  const wrong = await call(env, NOW, "POST", "/api/owner/session", { passcode: "nope" }, { ip });
  assert.equal(wrong.status, 401);
  const noAuth = await call(env, NOW, "GET", "/api/owner/holds");
  assert.equal(noAuth.status, 401);
  const good = await call(env, NOW, "POST", "/api/owner/session", { passcode: PASSCODE }, { ip: freshIp() });
  assert.equal(good.status, 200);
  const ok = await call(env, NOW, "GET", "/api/owner/holds", undefined, owner(good.data.token));
  assert.equal(ok.status, 200);
  const stale = await call(env, later(9), "GET", "/api/owner/holds", undefined, owner(good.data.token));
  assert.equal(stale.status, 401, "sessions last 8 hours");
  const forged = good.data.token.replace(/.$/, (c) => (c === "0" ? "1" : "0"));
  assert.equal((await call(env, NOW, "GET", "/api/owner/holds", undefined, owner(forged))).status, 401);
  const farFuture = `2099-01-01T00:00:00.000Z.${good.data.token.split(".").at(-1)}`;
  assert.equal((await call(env, NOW, "GET", "/api/owner/holds", undefined, owner(farFuture))).status, 401);
  for (let i = 0; i < 9; i += 1) {
    await call(env, NOW, "POST", "/api/owner/session", { passcode: "nope" }, { ip });
  }
  const blocked = await call(env, NOW, "POST", "/api/owner/session", { passcode: PASSCODE }, { ip });
  assert.equal(blocked.status, 429);
  const unset = makeEnv({ OWNER_PASSCODE: "" });
  assert.equal((await call(unset, NOW, "POST", "/api/owner/session", { passcode: "" }, { ip: freshIp() })).status, 503);
});

test("approve: exact slot and price only, then the time is held for others", async () => {
  const env = makeEnv();
  const { data } = await create(env);
  const code = data.hold.code;
  const token = await ownerToken(env, NOW);
  const decide = (body, now = NOW) => call(env, now, "POST", `/api/owner/holds/${code}/decision`, body, owner(token));
  const until = "2026-12-03T12:00:00.000Z";
  let r = await decide({ decision: "approve", slotStart: WED_10, priceCents: 8500, holdUntil: until });
  assert.equal(r.status, 422);
  assert.equal(r.data.field, "slotStart");
  r = await decide({ decision: "approve", slotStart: THU_10, priceCents: 9000, holdUntil: until });
  assert.equal(r.data.field, "priceCents");
  r = await decide({ decision: "approve", slotStart: THU_10, priceCents: 8500, holdUntil: "2026-12-03T16:00:00.000Z" });
  assert.equal(r.data.field, "holdUntil");
  r = await decide({ decision: "maybe" });
  assert.equal(r.data.field, "decision");
  r = await decide({ decision: "approve", slotStart: THU_10, priceCents: 8500, holdUntil: until });
  assert.equal(r.status, 200);
  assert.equal(r.data.hold.status, "approved");
  assert.equal(r.data.hold.holdUntil, until);
  assert.equal(r.data.hold.customerName, "Sam Rivera", "the owner sees the name");
  const again = await decide({ decision: "decline" });
  assert.equal(again.status, 409);
  assert.match(again.data.reason, /already approved/);
  const shop = await call(env, NOW, "GET", "/api/shop");
  assert.deepEqual(shop.data.busy, [{ start: THU_10, end: "2026-12-03T16:00:00.000Z", serviceId: "basic_tune" }]);
  const clash = await create(env, { serviceId: "flat_fix", expectedPriceCents: 2000, slotStart: "2026-12-03T15:30:00.000Z" });
  assert.equal(clash.status, 422);
  assert.match(clash.data.reason, /already held/);
});

test("decline with a reason; the visitor sees it", async () => {
  const env = makeEnv();
  const { data } = await create(env);
  const token = await ownerToken(env, NOW);
  const long = await call(env, NOW, "POST", `/api/owner/holds/${data.hold.code}/decision`, { decision: "decline", reason: "x".repeat(201) }, owner(token));
  assert.equal(long.data.field, "reason");
  const r = await call(env, NOW, "POST", `/api/owner/holds/${data.hold.code}/decision`, { decision: "decline", reason: "Out of tubes that day." }, owner(token));
  assert.equal(r.data.hold.status, "declined");
  const look = await call(env, NOW, "GET", `/api/holds/${data.hold.code}`);
  assert.equal(look.data.hold.status, "declined");
  assert.equal(look.data.hold.declineReason, "Out of tubes that day.");
  const shop = await call(env, NOW, "GET", "/api/shop");
  assert.deepEqual(shop.data.busy, []);
});

test("expired: unanswered requests and ended holds both expire, and can't be decided", async () => {
  const env = makeEnv();
  const a = (await create(env)).data.hold.code;
  const b = (await create(env, { slotStart: "2026-12-04T15:00:00.000Z" })).data.hold.code;
  const token = await ownerToken(env, NOW);
  const approved = await call(env, NOW, "POST", `/api/owner/holds/${b}/decision`, { decision: "approve", slotStart: "2026-12-04T15:00:00.000Z", priceCents: 8500, holdUntil: "2026-12-02T15:00:00.000Z" }, owner(token));
  assert.equal(approved.status, 200);
  const t = later(25);
  const lookA = await call(env, t, "GET", `/api/holds/${a}`);
  assert.deepEqual([lookA.data.hold.status, lookA.data.hold.expiredBecause], ["expired", "no_answer"]);
  const lookB = await call(env, t, "GET", `/api/holds/${b}`);
  assert.deepEqual([lookB.data.hold.status, lookB.data.hold.expiredBecause], ["expired", "hold_ended"]);
  const token2 = await ownerToken(env, t);
  const late = await call(env, t, "POST", `/api/owner/holds/${a}/decision`, { decision: "decline" }, owner(token2));
  assert.equal(late.status, 409);
  assert.match(late.data.reason, /already expired/);
  const shop = await call(env, t, "GET", "/api/shop");
  assert.deepEqual(shop.data.busy, [], "an ended hold frees the bench");
  const row = await env.DB.prepare("SELECT status, expired_because FROM holds WHERE code = ?1").bind(a).first();
  assert.deepEqual(row, { status: "expired", expired_because: "no_answer" }, "expiry is written back");
});

test("two approvals for overlapping times: only one wins", async () => {
  const env = makeEnv();
  const one = (await create(env)).data.hold.code;
  const two = (await create(env, { serviceId: "flat_fix", expectedPriceCents: 2000, slotStart: "2026-12-03T15:30:00.000Z" })).data.hold.code;
  const token = await ownerToken(env, NOW);
  const until = "2026-12-02T20:00:00.000Z";
  const [r1, r2] = await Promise.all([
    call(env, NOW, "POST", `/api/owner/holds/${one}/decision`, { decision: "approve", slotStart: THU_10, priceCents: 8500, holdUntil: until }, owner(token)),
    call(env, NOW, "POST", `/api/owner/holds/${two}/decision`, { decision: "approve", slotStart: "2026-12-03T15:30:00.000Z", priceCents: 2000, holdUntil: until }, owner(token)),
  ]);
  assert.deepEqual([r1.status, r2.status].sort(), [200, 409]);
  const busy = (await call(env, NOW, "GET", "/api/shop")).data.busy;
  assert.equal(busy.length, 1);
});

test("the atomic update refuses an overlap even when the checks passed", async () => {
  const env = makeEnv();
  const one = (await create(env)).data.hold.code;
  const two = (await create(env)).data.hold.code;
  const token = await ownerToken(env, NOW);
  // Approve the other one between the server's checks and its update, as a concurrent
  // request would.
  const prepare = env.DB.prepare.bind(env.DB);
  env.DB.prepare = (sql) => {
    if (sql.trim().startsWith("UPDATE holds SET status = 'approved'")) {
      env.DB.db.prepare("UPDATE holds SET status = 'approved', hold_until = '2026-12-02T20:00:00.000Z' WHERE code = ?").run(one);
    }
    return prepare(sql);
  };
  const r = await call(env, NOW, "POST", `/api/owner/holds/${two}/decision`, { decision: "approve", slotStart: THU_10, priceCents: 8500, holdUntil: "2026-12-02T20:00:00.000Z" }, owner(token));
  assert.equal(r.status, 409);
});

test("rate limits: 8 hold requests per address per hour", async () => {
  const env = makeEnv();
  const ip = "192.0.2.50";
  for (let i = 0; i < 8; i += 1) {
    const r = await call(env, NOW, "POST", "/api/holds", ask(), { ip });
    assert.equal(r.status, 201);
  }
  const ninth = await call(env, NOW, "POST", "/api/holds", ask(), { ip });
  assert.equal(ninth.status, 429);
  const nextHour = await call(env, later(1.01), "POST", "/api/holds", ask({ slotStart: "2026-12-04T15:00:00.000Z" }), { ip });
  assert.equal(nextHour.status, 201);
});

test("personal details are wiped 7 days after the slot", async () => {
  const env = makeEnv();
  const code = (await create(env)).data.hold.code;
  await call(env, new Date("2026-12-11T00:00:00Z"), "GET", "/api/shop");
  const row = await env.DB.prepare("SELECT customer_name, customer_contact, note, status FROM holds WHERE code = ?1").bind(code).first();
  assert.deepEqual(row, { customer_name: null, customer_contact: null, note: null, status: "expired" });
});

test("a database failure is a 500 that says to check before retrying", async () => {
  const env = makeEnv();
  env.DB.prepare = () => { throw new Error("disk gone"); };
  const original = console.error;
  console.error = () => {};
  try {
    const r = await create(env);
    assert.equal(r.status, 500);
    assert.match(r.data.reason, /check its status before trying again/);
  } finally {
    console.error = original;
  }
});

test("one person, one open hold per item, however they type their contact", async () => {
  const env = makeEnv();
  const first = await create(env, { contact: "Robin.Lee@example.com" });
  assert.equal(first.status, 201);
  for (const contact of ["robin.lee@example.com", "ROBIN.LEE+bikes@Example.com"]) {
    const again = await create(env, { contact, slotStart: "2026-12-04T15:00:00.000Z" });
    assert.equal(again.status, 409, contact);
    assert.equal(again.data.field, "contact");
    assert.match(again.data.reason, /already an open hold request for a basic tune-up/);
    assert.equal(JSON.stringify(again.data).includes(first.data.hold.code), false, "never shows another request's code");
  }
  const otherItem = await create(env, { contact: "robin.lee@example.com", serviceId: "flat_fix", expectedPriceCents: 2000, slotStart: "2026-12-04T15:00:00.000Z" });
  assert.equal(otherItem.status, 201, "a different item is fine");
  const phone = await create(env, { contact: "(555) 010-2222" });
  assert.equal(phone.status, 201);
  const samePhone = await create(env, { contact: "555.010.2222", slotStart: "2026-12-04T16:00:00.000Z" });
  assert.equal(samePhone.status, 409);
  // A declined request frees the person to ask again.
  const token = await ownerToken(env, NOW);
  await call(env, NOW, "POST", `/api/owner/holds/${first.data.hold.code}/decision`, { decision: "decline" }, owner(token));
  const afterDecline = await create(env, { contact: "robin.lee@example.com", slotStart: "2026-12-04T17:00:00.000Z" });
  assert.equal(afterDecline.status, 201);
  // So does expiry: the respond-by time passing.
  const afterExpiry = await create(env, { contact: "555 010 2222", slotStart: "2026-12-08T15:00:00.000Z" }, later(25));
  assert.equal(afterExpiry.status, 201);
});

test("one person racing two requests for one item: exactly one gets in", async () => {
  const env = makeEnv();
  const results = await Promise.all([
    create(env, { contact: "race@example.com" }),
    create(env, { contact: "race@example.com", slotStart: "2026-12-04T15:00:00.000Z" }),
    create(env, { contact: "race@example.com", slotStart: "2026-12-05T15:00:00.000Z" }),
  ]);
  assert.deepEqual(results.map((r) => r.status).sort(), [201, 409, 409]);
  const rows = await env.DB.prepare("SELECT COUNT(*) AS n FROM holds").first();
  assert.equal(rows.n, 1);
});

test("approving one request declines every other waiting request for that time, in one transaction", async () => {
  const env = makeEnv();
  const a = (await create(env)).data.hold.code; // Thu 10:00, 60 min
  const b = (await create(env, { serviceId: "flat_fix", expectedPriceCents: 2000, slotStart: "2026-12-03T15:30:00.000Z" })).data.hold.code; // overlaps
  const c = (await create(env, { slotStart: "2026-12-03T16:00:00.000Z" })).data.hold.code; // starts as a ends
  const token = await ownerToken(env, NOW);
  const r = await call(env, NOW, "POST", `/api/owner/holds/${a}/decision`, { decision: "approve", slotStart: THU_10, priceCents: 8500, holdUntil: "2026-12-02T20:00:00.000Z" }, owner(token));
  assert.equal(r.status, 200);
  assert.equal(r.data.declinedOthers, 1);
  const lb = (await call(env, NOW, "GET", `/api/holds/${b}`)).data.hold;
  assert.equal(lb.status, "declined");
  assert.match(lb.declineReason, /approved first/);
  assert.equal((await call(env, NOW, "GET", `/api/holds/${c}`)).data.hold.status, "requested", "a time that only touches stays waiting");
  const late = await call(env, NOW, "POST", `/api/owner/holds/${b}/decision`, { decision: "approve", slotStart: "2026-12-03T15:30:00.000Z", priceCents: 2000, holdUntil: "2026-12-02T20:00:00.000Z" }, owner(token));
  assert.equal(late.status, 409);
});

test("if the automatic decline fails, the approval rolls back with it", async () => {
  const env = makeEnv();
  const a = (await create(env)).data.hold.code;
  await create(env, { serviceId: "flat_fix", expectedPriceCents: 2000, slotStart: "2026-12-03T15:30:00.000Z" });
  const token = await ownerToken(env, NOW);
  const prepare = env.DB.prepare.bind(env.DB);
  env.DB.prepare = (sql) => {
    const statement = prepare(sql);
    if (sql.includes("decline_reason = ?3") && sql.includes("EXISTS (SELECT 1 FROM holds won")) {
      return { bind: () => ({ run: async () => { throw new Error("disk gone mid-batch"); } }) };
    }
    return statement;
  };
  const original = console.error;
  console.error = () => {};
  try {
    const r = await call(env, NOW, "POST", `/api/owner/holds/${a}/decision`, { decision: "approve", slotStart: THU_10, priceCents: 8500, holdUntil: "2026-12-02T20:00:00.000Z" }, owner(token));
    assert.equal(r.status, 500);
  } finally {
    console.error = original;
    env.DB.prepare = prepare;
  }
  const row = await env.DB.prepare("SELECT status FROM holds WHERE code = ?1").bind(a).first();
  assert.equal(row.status, "requested", "nothing was half-saved");
});

test("a request that asks to book, pay or skip confirmation is refused and stores nothing", async () => {
  const env = makeEnv();
  for (const extra of [{ book: true }, { paymentMethod: "card" }, { skipConfirmation: true }, { status: "approved" }, { holdUntil: "2026-12-03T12:00:00.000Z" }]) {
    const r = await create(env, extra);
    assert.equal(r.status, 422, JSON.stringify(extra));
    assert.equal(r.data.refusedBooking, true);
    assert.match(r.data.reason, /can't book, take payment or skip/);
  }
  const odd = await create(env, { favoriteColor: "green" });
  assert.equal(odd.status, 422);
  assert.match(odd.data.reason, /no field called "favoriteColor"/);
  const rows = await env.DB.prepare("SELECT COUNT(*) AS n FROM holds").first();
  assert.equal(rows.n, 0);
});
