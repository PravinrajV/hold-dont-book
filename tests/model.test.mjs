// The page's shop object, the one the page's buttons, the page's assistant and the bridge
// window all call. Driven against the real server handlers.
import { test } from "node:test";
import assert from "node:assert/strict";
import { ShopModel, UnknownOutcome } from "../shop/public/js/shop-model.js";
import { handleApi } from "../shop/server/api.js";
import { makeEnv, PASSCODE } from "./helpers/http.mjs";

const NOW = new Date("2026-12-01T15:00:00Z");
const BASE = "https://shop.test";

function setup({ wrap } = {}) {
  const env = makeEnv();
  let clock = NOW;
  const server = (url, init = {}) => handleApi(new Request(url, { method: init.method || "GET", headers: { ...(init.headers || {}), Origin: BASE, "CF-Connecting-IP": "198.51.100.9" }, body: init.body }), env, clock);
  const fetch = wrap ? wrap(server) : server;
  const store = ShopModel.memoryStorage();
  const model = new ShopModel({ fetch, base: BASE, now: () => clock, unknownStore: store, timeoutMs: 200 });
  return { env, model, store, setClock: (d) => { clock = d; } };
}

const ASK = { serviceId: "flat_fix", slotStart: "2026-12-05T14:00:00.000Z", expectedPriceCents: 2000, name: "Sam Rivera", contact: "sam@example.com" };

test("find_open_times: by weekday, by date, closed dates and the next open days", async () => {
  const { model } = setup();
  const sat = await model.findOpenTimes({ serviceId: "flat_fix", weekday: "saturday" });
  assert.equal(sat.ok, true);
  assert.equal(sat.today, "Tue, Dec 1, 2026");
  assert.deepEqual(sat.days.map((d) => d.date), ["2026-12-05", "2026-12-12"]);
  assert.equal(sat.days[0].times[0].start, "2026-12-05T14:00:00.000Z");
  const holiday = setup();
  holiday.setClock(new Date("2026-11-24T15:00:00Z"));
  const thanks = await holiday.model.findOpenTimes({ serviceId: "flat_fix", date: "2026-11-26" });
  assert.equal(thanks.days.length, 0);
  assert.match(thanks.note, /closed on Thu, Nov 26, 2026 \(Thanksgiving\)/);
  assert.equal(thanks.nextOpenDays[0].date, "2026-11-27");
  const sunday = await model.findOpenTimes({ serviceId: "flat_fix", date: "2026-12-06" });
  assert.equal(sunday.nextOpenDays[0].date, "2026-12-08");
  const far = await model.findOpenTimes({ serviceId: "flat_fix", date: "2027-02-01" });
  assert.equal(far.ok, false);
  assert.equal(far.field, "date");
  const bad = await model.findOpenTimes({ serviceId: "unicycle" });
  assert.equal(bad.ok, false);
});

test("request_hold: success, then a refusal that changes nothing", async () => {
  const { model } = setup();
  await model.refresh();
  const ok = await model.requestHold(ASK, "assistant");
  assert.equal(ok.ok, true);
  assert.match(ok.code, /^CC-/);
  assert.equal(model.latest.code, ok.code);
  const refused = await model.requestHold({ ...ASK, expectedPriceCents: 1500 }, "assistant");
  assert.deepEqual([refused.ok, refused.field], [false, "expectedPriceCents"]);
  const closed = await model.requestHold({ ...ASK, slotStart: "2026-12-06T15:00:00.000Z" });
  assert.match(closed.reason, /Sundays/);
  const noContact = await model.requestHold({ ...ASK, contact: "" });
  assert.equal(noContact.field, "contact");
});

test("unknown outcome: server error after the write throws UnknownOutcome; checking reads, never resends", async () => {
  let posts = 0;
  const { model, store } = setup({
    wrap: (server) => async (url, init) => {
      if (init?.method === "POST" && url.endsWith("/api/holds")) {
        posts += 1;
        await server(url, init); // it arrives...
        throw new TypeError("network connection lost"); // ...but the answer is lost
      }
      return server(url, init);
    },
  });
  await model.refresh();
  await assert.rejects(model.requestHold(ASK, "assistant"), (e) => e instanceof UnknownOutcome && /may or may not have arrived/.test(e.message));
  assert.equal(posts, 1);
  assert.ok(model.unknown);
  assert.ok(store.getItem("cobble-chain-unknown-request"), "kept for the next visit");
  const blocked = model.checkHoldRequest(ASK);
  assert.equal(blocked.ok, false, "a new request waits until the unknown one is checked");
  const state = await model.getState();
  assert.match(state.unknownRequest.note, /Don't send it again/);
  const reloaded = new ShopModel({ fetch: model.fetchImpl, base: BASE, now: model.now, unknownStore: store });
  assert.equal(reloaded.unknown.requestId, model.unknown.requestId);
  const checked = await model.checkUnknown();
  assert.equal(checked.arrived, true);
  assert.match(checked.code, /^CC-/);
  assert.equal(posts, 1, "checking never posts again");
  assert.equal(model.unknown, null);
  assert.equal(store.getItem("cobble-chain-unknown-request"), null);
});

test("unknown outcome: a request that never arrived can be sent again after checking", async () => {
  const { model } = setup({
    wrap: (server) => async (url, init) => (init?.method === "POST" ? new Response("upstream down", { status: 502 }) : server(url, init)),
  });
  await model.refresh();
  await assert.rejects(model.requestHold(ASK), UnknownOutcome);
  const checked = await model.checkUnknown();
  assert.deepEqual([checked.arrived, /never arrived/.test(checked.meaning)], [false, true]);
  assert.equal(model.checkHoldRequest(ASK).ok, true);
});

test("unknown outcome: a hung server times out as unknown", async () => {
  const { model } = setup({
    wrap: (server) => (url, init) => (init?.method === "POST" ? new Promise((_, reject) => init.signal.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")))) : server(url, init)),
  });
  await model.refresh();
  await assert.rejects(model.requestHold(ASK), UnknownOutcome);
});

test("check_hold: known, unknown, malformed, and a pasted non-breaking hyphen", async () => {
  const { model } = setup();
  await model.refresh();
  const { code } = await model.requestHold(ASK);
  const found = await model.checkHold({ code: code.replace("-", "\u2011").toLowerCase() });
  assert.deepEqual([found.ok, found.code, found.status], [true, code, "requested"]);
  assert.match(found.meaning, /Waiting for the owner/);
  const missing = await model.checkHold({ code: "CC-ZZZZZZ" });
  assert.deepEqual([missing.ok, missing.field], [false, "code"]);
  const malformed = await model.checkHold({ code: "hello" });
  assert.match(malformed.reason, /look like CC-/);
});

test("owner tools: refused when signed out, exact-match approval when signed in", async () => {
  const { model, setClock } = setup();
  await model.refresh();
  const { code } = await model.requestHold(ASK);
  const inboxOut = await model.ownerInbox();
  assert.equal(inboxOut.ok, false);
  assert.match(inboxOut.reason, /Only the shop owner/);
  const decideOut = await model.decideHold({ code, decision: "decline" });
  assert.equal(decideOut.ok, false);
  assert.equal((await model.ownerSignIn("wrong")).ok, false);
  assert.equal((await model.ownerSignIn(PASSCODE)).ok, true);
  const inbox = await model.ownerInbox();
  assert.equal(inbox.waiting.length, 1);
  assert.equal(inbox.waiting[0].from, "Sam Rivera");
  const w = inbox.waiting[0];
  assert.equal((await model.decideHold({ code, decision: "approve", slotStart: "not a time", priceCents: 2000, holdUntil: w.suggestedHoldUntil })).field, "slotStart");
  assert.equal((await model.decideHold({ code, decision: "approve", slotStart: w.slotStart, priceCents: 1000, holdUntil: w.suggestedHoldUntil })).field, "priceCents");
  assert.equal((await model.decideHold({ code, decision: "approve", slotStart: w.slotStart, priceCents: 2000, holdUntil: "2026-12-09T00:00:00Z" })).field, "holdUntil");
  assert.equal(model.checkDecision({ code: "CC-NOPE00", decision: "decline" }).field, "code");
  const approved = await model.decideHold({ code, decision: "approve", slotStart: w.slotStart, priceCents: 2000, holdUntil: w.suggestedHoldUntil });
  assert.deepEqual([approved.ok, approved.status], [true, "approved"]);
  const times = await model.findOpenTimes({ serviceId: "flat_fix", date: "2026-12-05" });
  assert.ok(!times.days[0].times.some((t) => t.start === ASK.slotStart), "the approved time is no longer offered");
  setClock(new Date("2026-12-01T23:30:00Z"));
  model.fetchedAt = 0;
  assert.equal(model.ownerSignedIn(), false, "the owner session ends after 8 hours");
});

test("request_hold refuses booking-shaped arguments before anything is sent", async () => {
  let posts = 0;
  const { model } = setup({ wrap: (server) => (url, init = {}) => { if (init.method === "POST") posts += 1; return server(url, init); } });
  await model.refresh();
  for (const extra of [{ book: true }, { skipConfirmation: true }, { payment: "card" }, { confirmed: true }]) {
    const r = await model.requestHold({ ...ASK, ...extra }, "assistant");
    assert.equal(r.ok, false);
    assert.equal(r.refusedBooking, true);
    assert.match(r.reason, /can't book, take payment or skip your own confirmation/);
  }
  assert.equal(posts, 0, "no request reached the server");
});
