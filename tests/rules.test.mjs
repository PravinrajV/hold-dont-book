// The shared hold rules: the page, the bridge window and the server all use these.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  zonedToDate, localParts, slotProblem, openSlots, respondBy, suggestedHoldUntil, holdUntilProblem,
  currentStatus, contactProblem, detailErrors, statusSentence, hoursTable, addDays, slotIsFree,
} from "../shop/public/js/hold-rules.js";

const NOW = new Date("2026-12-01T15:00:00Z"); // Tuesday 10:00 AM in Alder Bend (EST)
const WED_10 = "2026-12-02T15:00:00.000Z";

test("shop time converts both ways, across daylight saving", () => {
  assert.equal(zonedToDate("2026-12-02", "10:00").toISOString(), WED_10);
  assert.equal(zonedToDate("2027-03-16", "10:00").toISOString(), "2027-03-16T14:00:00.000Z");
  assert.deepEqual(localParts(new Date(WED_10)).date, "2026-12-02");
  assert.equal(localParts(new Date(WED_10)).time, "10:00");
  assert.equal(addDays("2026-12-31", 1), "2027-01-01");
});

test("a valid slot passes, and each broken rule gives its own reason", () => {
  assert.equal(slotProblem("basic_tune", WED_10, NOW), null);
  assert.match(slotProblem("tire_swap", WED_10, NOW), /isn't one of our services/);
  assert.match(slotProblem("flat_fix", "not a date", NOW), /isn't a valid date/);
  assert.match(slotProblem("flat_fix", zonedToDate("2026-12-06", "10:00").toISOString(), NOW), /closed on Sundays/);
  assert.match(slotProblem("flat_fix", zonedToDate("2026-12-07", "10:00").toISOString(), NOW), /closed on Mondays/);
  assert.match(slotProblem("flat_fix", zonedToDate("2026-12-24", "10:00").toISOString(), NOW), /Christmas Eve/);
  assert.match(slotProblem("flat_fix", zonedToDate("2026-12-02", "10:15").toISOString(), NOW), /hour or half hour/);
  assert.match(slotProblem("full_overhaul", zonedToDate("2026-12-05", "13:30").toISOString(), NOW), /has to fit between 9:00 AM and 3:00 PM/);
  assert.match(slotProblem("flat_fix", zonedToDate("2026-12-02", "09:30").toISOString(), NOW), /has to fit between/);
  assert.match(slotProblem("flat_fix", zonedToDate("2026-12-01", "11:30").toISOString(), NOW), /2 hours' notice/);
  assert.equal(slotProblem("flat_fix", zonedToDate("2026-12-01", "12:00").toISOString(), NOW), null);
  assert.match(slotProblem("flat_fix", zonedToDate("2026-12-16", "10:00").toISOString(), NOW), /14 days ahead/);
  assert.equal(slotProblem("flat_fix", zonedToDate("2026-12-15", "10:00").toISOString(), NOW), null);
});

test("open slots skip closed days, past times and held intervals", () => {
  const days = openSlots("basic_tune", NOW, []);
  assert.equal(days[0].date, "2026-12-01");
  assert.equal(days[0].times[0].time, "12:00 PM");
  assert.ok(!days.some((d) => ["2026-12-06", "2026-12-07"].includes(d.date)));
  assert.equal(days.at(-1).date, "2026-12-15");
  const held = openSlots("basic_tune", NOW, [{ start: WED_10, end: "2026-12-02T16:00:00.000Z" }]);
  const wed = held.find((d) => d.date === "2026-12-02");
  assert.ok(!wed.times.some((t) => t.start === WED_10));
  assert.ok(!wed.times.some((t) => t.start === "2026-12-02T14:30:00.000Z"), "a 60-minute job at 9:30 would overlap, and 9:30 is closed anyway");
  assert.ok(wed.times.some((t) => t.start === "2026-12-02T16:00:00.000Z"), "back to back is fine");
  assert.equal(slotIsFree("full_overhaul", "2026-12-02T14:00:00.000Z", [{ start: WED_10, end: "2026-12-02T15:30:00.000Z" }]), false);
});

test("the owner must answer within 24 hours or an hour before the slot, whichever is first", () => {
  assert.equal(respondBy(WED_10, NOW), "2026-12-02T14:00:00.000Z");
  assert.equal(respondBy("2026-12-10T15:00:00.000Z", NOW), "2026-12-02T15:00:00.000Z");
});

test("hold-until must be 30 minutes to 72 hours away and end by the slot start", () => {
  const slot = "2026-12-10T15:00:00.000Z";
  assert.equal(holdUntilProblem("2026-12-02T15:00:00Z", slot, NOW), null);
  assert.match(holdUntilProblem("2026-12-01T15:10:00Z", slot, NOW), /at least 30 minutes/);
  assert.match(holdUntilProblem("2026-12-05T15:00:00Z", slot, NOW), /at most 72 hours/);
  assert.match(holdUntilProblem("2026-12-02T16:00:00Z", WED_10, NOW), /end by the time the slot starts/);
  assert.match(holdUntilProblem("soon", slot, NOW), /isn't a valid/);
  const suggested = suggestedHoldUntil(slot, NOW);
  assert.equal(suggested, "2026-12-03T15:00:00.000Z");
  assert.equal(holdUntilProblem(suggested, slot, NOW), null);
  assert.equal(suggestedHoldUntil(WED_10, NOW), "2026-12-02T14:00:00.000Z");
});

test("expiry is lazy and says why", () => {
  const later = new Date("2026-12-03T00:00:00Z");
  assert.deepEqual(currentStatus({ status: "requested", respondBy: "2026-12-02T14:00:00Z" }, later), { status: "expired", expiredBecause: "no_answer" });
  assert.deepEqual(currentStatus({ status: "approved", holdUntil: "2026-12-02T14:00:00Z" }, later), { status: "expired", expiredBecause: "hold_ended" });
  assert.deepEqual(currentStatus({ status: "approved", holdUntil: "2026-12-04T14:00:00Z" }, later), { status: "approved", expiredBecause: null });
  assert.deepEqual(currentStatus({ status: "declined" }, later), { status: "declined", expiredBecause: null });
  assert.match(statusSentence({ status: "expired", expiredBecause: "no_answer" }), /Nobody answered/);
  assert.match(statusSentence({ status: "expired", expiredBecause: "hold_ended" }), /ran out/);
  assert.match(statusSentence({ status: "approved", holdUntil: "2026-12-04T14:00:00Z" }), /doesn't book/);
});

test("contact and details are checked plainly", () => {
  assert.equal(contactProblem("sam@example.com"), null);
  assert.equal(contactProblem("(555) 010-2233"), null);
  assert.match(contactProblem(""), /Add a phone number or email/);
  assert.match(contactProblem("sam@"), /email doesn't look right/);
  assert.match(contactProblem("555-0102"), /10 to 15 digits/);
  assert.match(contactProblem("call me"), /only have digits/);
  assert.deepEqual(Object.keys(detailErrors({ name: "", contact: "x", note: "n".repeat(301) })), ["name", "contact", "note"]);
  assert.deepEqual(detailErrors({ name: "Sam", contact: "sam@example.com" }), {});
});

test("the hours table matches the shop's week", () => {
  const table = hoursTable();
  assert.equal(table.length, 7);
  assert.deepEqual(table.find((r) => r.day === "Saturday").hours, "9:00 AM to 3:00 PM");
  assert.deepEqual(table.find((r) => r.day === "Sunday").hours, "Closed");
});
