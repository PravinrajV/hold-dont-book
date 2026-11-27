// The third site, Alder Bend Tool Library: the shared hold capability in holds/, run with
// nothing but the library's own config. These tests drive the library's copy of the
// server and rules, and check the reuse itself: same bytes, no code of its own.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { makeEnv, call, rid, ownerToken, freshIp } from "./helpers/http.mjs";
import { TestD1 } from "./helpers/d1.mjs";
import { configProblems } from "../holds/check-config.mjs";
import { handleApi as libraryApi } from "../library/server/api.js";
import { handleLlm as libraryLlm } from "../library/server/llm.js";
import { openSlots, slotProblem, hoursTable, CODE_PATTERN, CAPACITY } from "../library/public/js/hold-rules.js";
import * as shopRules from "../shop/public/js/hold-rules.js";

const ROOT = new URL("../", import.meta.url);
const read = (p) => readFileSync(new URL(p, ROOT), "utf8");
const NOW = new Date("2026-12-01T15:00:00Z"); // Tue 10:00 AM library time; the library opens Wed 4 PM
const WED_16 = "2026-12-02T21:00:00.000Z";
const WED_17 = "2026-12-02T22:00:00.000Z";
const FEE = { table_saw: 1000, drill_press: 500, sewing_machine: 500, printer_3d: 800, pressure_washer: 800 };

let person = 0;
function ask(over = {}) {
  person += 1;
  const serviceId = over.serviceId || "table_saw";
  return { requestId: rid(), serviceId, slotStart: WED_16, expectedPriceCents: FEE[serviceId], name: "Jo Park", contact: `jo${person}@example.com`, channel: "page", ...over };
}
const env = () => makeEnv({ handleApi: libraryApi });
const create = (e, over = {}, now = NOW) => call(e, now, "POST", "/api/holds", ask(over), { ip: freshIp() });
const owner = (token) => ({ Authorization: `Owner ${token}` });

test("library: both site configs pass the checker, and broken ones are caught with plain reasons", () => {
  for (const site of ["shop", "library"]) assert.deepEqual(configProblems(JSON.parse(read(`${site}/public/hold-config.json`))), [], site);
  const good = JSON.parse(read("library/public/hold-config.json"));
  const broken = structuredClone(good);
  delete broken.words.greeting;
  broken.defaultItem = "laser_cutter";
  broken.hours[3] = { open: "20:00", close: "16:00" };
  broken.capacity = "unlimited";
  broken.surprise = true;
  const problems = configProblems(broken).join("\n");
  assert.match(problems, /missing "greeting"/);
  assert.match(problems, /capacity: should be one of one_resource, per_item/);
  assert.match(problems, /unknown key "surprise"/);
  const semantic = structuredClone(good);
  semantic.defaultItem = "laser_cutter";
  semantic.hours[3] = { open: "20:00", close: "16:00" };
  semantic.timeZone = "Mars/Olympus";
  const lines = configProblems(semantic).join("\n");
  assert.match(lines, /defaultItem: "laser_cutter" isn't one of the items/);
  assert.match(lines, /opens at 20:00 but closes at 16:00/);
  assert.match(lines, /isn't a time zone/);
});

test("library: its own hours, hour-long slots, TL codes and per-item capacity, from config alone", () => {
  assert.equal(CAPACITY, "per_item");
  assert.equal(shopRules.CAPACITY, "one_resource");
  assert.deepEqual(hoursTable().map((r) => r.day).slice(0, 4), ["Wednesday", "Thursday", "Friday", "Saturday"]);
  assert.match(slotProblem("table_saw", "2026-12-02T21:30:00.000Z", NOW), /start on the hour/);
  assert.match(slotProblem("table_saw", "2026-12-04T21:00:00.000Z", NOW), /closed on Fridays/);
  assert.match(slotProblem("pressure_washer", "2026-12-02T23:00:00.000Z", NOW), /takes 180 minutes/);
  assert.ok(CODE_PATTERN.test("TL-7KQ2MX") && !CODE_PATTERN.test("CC-7KQ2MX"));
  const wed = openSlots("table_saw", NOW, [{ start: WED_16, end: WED_17, serviceId: "drill_press" }])[0];
  assert.equal(wed.times[0].start, WED_16, "a hold on the drill press leaves the table saw free");
  const busy = openSlots("table_saw", NOW, [{ start: WED_16, end: WED_17, serviceId: "table_saw" }])[0];
  assert.notEqual(busy.times[0].start, WED_16);
});

test("library: two tools at the same time are both held; the same tool twice is not", async () => {
  const e = env();
  const saw = await create(e);
  assert.equal(saw.status, 201);
  assert.match(saw.data.hold.code, /^TL-[A-Z0-9]{6}$/);
  const press = await create(e, { serviceId: "drill_press" });
  const saw2 = await create(e);
  const token = await ownerToken(e, NOW);
  const approve = (code, serviceId) => call(e, NOW, "POST", `/api/owner/holds/${code}/decision`, { decision: "approve", slotStart: WED_16, priceCents: FEE[serviceId], holdUntil: "2026-12-02T20:00:00.000Z" }, owner(token));
  const a = await approve(saw.data.hold.code, "table_saw");
  assert.equal(a.status, 200);
  assert.equal(a.data.declinedOthers, 1, "the other table saw request for that hour is declined at once");
  assert.equal((await approve(press.data.hold.code, "drill_press")).status, 200, "the drill press is its own tool");
  assert.equal((await call(e, NOW, "GET", `/api/holds/${saw2.data.hold.code}`)).data.hold.status, "declined");
  const late = await create(e);
  assert.equal(late.status, 422);
  assert.match(late.data.reason, /already held/);
  const state = (await call(e, NOW, "GET", "/api/shop")).data;
  assert.equal(state.capacity, "per_item");
  assert.deepEqual(state.busy.map((b) => b.serviceId).sort(), ["drill_press", "table_saw"]);
});

test("library: one open request per tool per person, and the library's own words in refusals", async () => {
  const e = env();
  assert.equal((await create(e, { contact: "Ana@Example.com" })).status, 201);
  const again = await create(e, { contact: "ana+saw@example.com", slotStart: WED_17 });
  assert.equal(again.status, 409);
  assert.match(again.data.reason, /open hold request for a table saw session/);
  assert.equal((await create(e, { contact: "ana@example.com", serviceId: "drill_press" })).status, 201);
  const unknown = await create(e, { serviceId: "laser_cutter" });
  assert.match(unknown.data.reason, /isn't one of our tools/);
  const lookup = await call(e, NOW, "GET", "/api/holds/CC-7KQ2MX");
  assert.match(lookup.data.reason, /look like TL-7KQ2MX/);
});

test("library: model calls count in the shared counter (LLM_DB), so one rolling cap covers every site", async () => {
  const own = new TestD1();
  const shared = new TestD1();
  const ai = { async run() { return { response: "Hi.", usage: { neurons: 40 } }; } };
  const origin = "https://alder-bend-tool-library.pages.dev";
  const r = await libraryLlm(new Request(`${origin}/llm/v1/chat/completions`, {
    method: "POST",
    headers: { Origin: origin, "Content-Type": "application/json", "CF-Connecting-IP": "198.51.100.3" },
    body: JSON.stringify({ messages: [{ role: "user", content: "hi" }] }),
  }), { DB: own, LLM_DB: shared, AI: ai, LLM_ALLOWED_ORIGINS: origin, ALLOW_LOOPBACK: "0" }, NOW);
  assert.equal(r.status, 200);
  const sharedRow = await shared.prepare("SELECT value FROM counters WHERE key LIKE 'llm:neurons:%'").first();
  const ownRow = await own.prepare("SELECT COUNT(*) AS n FROM counters").first();
  assert.ok(sharedRow.value >= 40, "neurons counted in the shared database");
  assert.equal(ownRow.n, 0, "nothing counted in the library's own database");
  const wrangler = read("library/wrangler.toml");
  assert.match(wrangler, /binding = "LLM_DB"\s+database_name = "cobble-chain-holds"\s+database_id = "f68b4303-e6a7-47c9-bb86-71a5992e4fd7"/);
  assert.match(wrangler, /NEURONS_PER_24H = "7000"/);
  for (const site of ["shop", "desk"]) assert.match(read(`${site}/wrangler.toml`), /NEURONS_PER_24H = "7000"/);
});

test("reuse: every shared file in every hold site is byte-identical to holds/, and git tracks no library code", () => {
  const out = execFileSync(process.execPath, [new URL("scripts/sync-holds.mjs", ROOT).pathname, "--check"], { encoding: "utf8" });
  assert.match(out, /All hold sites match holds\/: library, shop/);
  const tracked = execFileSync("git", ["ls-files", "library"], { cwd: new URL(".", ROOT).pathname, encoding: "utf8" }).trim().split("\n");
  const code = tracked.filter((f) => /\.(m?js)$/.test(f));
  assert.deepEqual(code, [], "the library commits no JavaScript of its own");
  const kinds = new Set(tracked.map((f) => f.split("/").pop().replace(/^.*\./, ".")));
  for (const kind of kinds) assert.ok([".gitignore", ".json", ".hocon", ".html", ".css", ".svg", ".toml", "_headers", ".html"].includes(kind) || kind === "_headers", kind);
});

test("abuse demo: the on-camera script runs every guard against the library's real server code", () => {
  const out = execFileSync(process.execPath, [new URL("scripts/abuse-demo.mjs", ROOT).pathname], { encoding: "utf8" });
  assert.match(out, /Every guard held\./);
  assert.doesNotMatch(out, /BAD/);
  assert.equal((out.match(/^ {2}ok /gm) || []).length, 11);
});

