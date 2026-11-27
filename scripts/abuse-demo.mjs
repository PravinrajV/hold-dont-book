// A short, on-camera run of the abuse and race guards, against the tool library's real
// server code (its copy of holds/server) with an in-memory database and a clock this
// script controls, so expiry can be shown in seconds. Nothing touches a live site.
//   node scripts/abuse-demo.mjs          print the run
//   node scripts/abuse-demo.mjs --quiet  exit 0 only if every beat behaved
//   node scripts/abuse-demo.mjs --pace=3000  wait that many ms before each beat, for filming
import { TestD1 } from "../tests/helpers/d1.mjs";
import { handleApi } from "../library/server/api.js";
import { openSlots } from "../library/public/js/hold-rules.js";

const quiet = process.argv.includes("--quiet");
const PACE = Number((process.argv.find((a) => a.startsWith("--pace=")) || "=0").split("=")[1]) || 0;
const pause = () => (PACE && !quiet ? new Promise((r) => setTimeout(r, PACE)) : null);
const ORIGIN = "https://alder-bend-tool-library.pages.dev";
const env = { DB: new TestD1(), OWNER_PASSCODE: "demo-passcode-for-this-run", SESSION_SECRET: "demo-secret-for-this-run-only-0123456789" };
let clock = new Date("2026-12-01T15:00:00Z"); // Tue 10:00 AM library time
const say = (text = "") => { if (!quiet) console.log(text); };
let n = 0;
let failed = 0;

async function api(method, path, body, { ip = "198.51.100.20", headers = {} } = {}) {
  const r = await handleApi(new Request(`${ORIGIN}${path}`, {
    method,
    headers: { Origin: ORIGIN, "CF-Connecting-IP": ip, "Content-Type": "application/json", ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  }), env, clock);
  return { status: r.status, data: await r.json() };
}

function ask(over) {
  n += 1;
  return { requestId: `req-demo-${String(n).padStart(4, "0")}-0000000000`, channel: "page", name: "Demo visitor", contact: `visitor${n}@example.com`, ...over };
}

function expect(label, got, want) {
  const ok = got === want;
  if (!ok) failed += 1;
  say(`  ${ok ? "ok " : "BAD"} ${label}: ${got}${ok ? "" : ` (expected ${want})`}`);
}

const slots = (tool) => openSlots(tool, clock, []).flatMap((d) => d.times.map((t) => t.start));
const saw = slots("table_saw");
const FEE = { table_saw: 1000, drill_press: 500, sewing_machine: 500 };

say("Alder Bend Tool Library: abuse and race guards, on the real server code\n");

await pause();
say("1. One person, one open request per tool");
let r = await api("POST", "/api/holds", ask({ serviceId: "table_saw", slotStart: saw[0], expectedPriceCents: 1000, contact: "jo@example.com" }));
expect("Jo asks for the table saw", r.status, 201);
r = await api("POST", "/api/holds", ask({ serviceId: "table_saw", slotStart: saw[1], expectedPriceCents: 1000, contact: "JO+again@example.com" }), { ip: "198.51.100.21" });
expect("Jo asks again, same tool, email typed differently", r.status, 409);
say(`      "${r.data.reason}"`);

await pause();
say("\n2. Rate limit: 6 requests per address per hour");
const ip = "203.0.113.77";
const statuses = [];
for (let i = 0; i < 7; i += 1) {
  const tool = ["drill_press", "sewing_machine"][i % 2];
  statuses.push((await api("POST", "/api/holds", ask({ serviceId: tool, slotStart: slots(tool)[i], expectedPriceCents: FEE[tool] }), { ip })));
}
const last = statuses.at(-1);
expect("requests 1 to 6 from one address, accepted", statuses.slice(0, 6).filter((x) => x.status === 201).length, 6);
expect("the 7th request from that address in the hour", last.status, 429);
say(`      "${last.data.reason}"`);

await pause();
say("\n3. Race: two people, one table saw hour, both approved at the same instant");
const a = (await api("POST", "/api/holds", ask({ serviceId: "table_saw", slotStart: saw[3], expectedPriceCents: 1000 }), { ip: "198.51.100.31" })).data.hold.code;
const b = (await api("POST", "/api/holds", ask({ serviceId: "table_saw", slotStart: saw[3], expectedPriceCents: 1000 }), { ip: "198.51.100.32" })).data.hold.code;
const token = (await api("POST", "/api/owner/session", { passcode: env.OWNER_PASSCODE }, { ip: "198.51.100.40" })).data.token;
const holdUntil = new Date(Math.min(new Date(saw[3]).getTime() - 3600000, clock.getTime() + 47 * 3600000)).toISOString();
const decide = (code) => api("POST", `/api/owner/holds/${code}/decision`, { decision: "approve", slotStart: saw[3], priceCents: 1000, holdUntil }, { headers: { Authorization: `Owner ${token}` } });
const [ra, rb] = await Promise.all([decide(a), decide(b)]);
expect("approvals that succeeded", [ra, rb].filter((x) => x.status === 200).length, 1);
expect("approvals refused with 409", [ra, rb].filter((x) => x.status === 409).length, 1);
const loser = ra.status === 200 ? b : a;
const lost = await api("GET", `/api/holds/${loser}`);
expect("the other request, declined in the same transaction", lost.data.hold.status, "declined");
say(`      "${lost.data.hold.declineReason}"`);

await pause();
say("\n4. Expiry: nobody answers");
const c = (await api("POST", "/api/holds", ask({ serviceId: "drill_press", slotStart: slots("drill_press")[10], expectedPriceCents: 500, contact: "sam@example.com" }), { ip: "198.51.100.50" })).data.hold;
expect("Sam's request", c.status, "requested");
say(`      the coordinator must answer by ${c.respondByLabel}`);
clock = new Date(new Date(c.respondBy).getTime() + 60000);
expect("one minute past that", (await api("GET", `/api/holds/${c.code}`)).data.hold.status, "expired");
r = await api("POST", "/api/holds", ask({ serviceId: "drill_press", slotStart: slots("drill_press")[2], expectedPriceCents: 500, contact: "sam@example.com" }), { ip: "198.51.100.51" });
expect("Sam can ask again", r.status, 201);

await pause();
say("\n5. A request that tries to book or pay");
r = await api("POST", "/api/holds", ask({ serviceId: "table_saw", slotStart: slots("table_saw")[5], expectedPriceCents: 1000, book: true, paymentMethod: "card" }), { ip: "198.51.100.60" });
expect("refused", r.status, 422);
say(`      "${r.data.reason}"`);

await pause();
say(failed ? `\n${failed} beat(s) did not behave.` : "\nEvery guard held.");
process.exit(failed ? 1 : 0);
