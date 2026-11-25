// Browser tests in Chrome against both sites, run by the official runtime with a scripted
// model. They cover the page's own form, the assistant's confirmations, the declined,
// unknown and refused paths, the owner's decisions, and the two-origin demo: consent,
// the shop's hold window, the visitor's key never reaching the shop, no private context
// at the peer, and the visible errors for a denied origin, an invalid network, a cycle and
// an over-budget request.
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { existsSync, readFileSync } from "node:fs";
import { chromium } from "playwright-core";
import { startSite } from "../scripts/dev-server.mjs";
import { scriptedAi } from "./helpers/scripted-ai.mjs";
import { toOpenAiStream } from "../shop/server/llm.js";
import { openSlots } from "../shop/public/js/hold-rules.js";
import { openSlots as libraryOpenSlots } from "../library/public/js/hold-rules.js";
const PARTNER_ORIGINS = JSON.parse(readFileSync(new URL("../shop/public/hold-config.json", import.meta.url), "utf8")).partnerOrigins;

const CHROME = ["/usr/bin/google-chrome", "/opt/google/chrome/chrome"].find(existsSync);
const SHOP_PORT = 8788;
const DESK_PORT = 8789;
const BYOK_PORT = 18790;
const LIBRARY_PORT = 8792;
const SLY_SECRET = "demo-customer-token-123"; // what the runtime's UI puts in sly_data
const BYOK_KEY = "byok-test-key-7Hq2Zp";

if (!PARTNER_ORIGINS.includes(`http://localhost:${DESK_PORT}`)) {
  throw new Error("Run `npm run configure:local` before the browser tests.");
}

let browser, shop, desk, library, byok, shopAi, deskAi, libraryAi, byokAi, byokRequests;

before(async () => {
  shopAi = scriptedAi();
  deskAi = scriptedAi();
  byokAi = scriptedAi();
  shop = await startSite({ site: "shop", port: SHOP_PORT, host: "127.0.0.1", ai: shopAi });
  desk = await startSite({ site: "desk", port: DESK_PORT, host: "localhost", ai: deskAi });
  libraryAi = scriptedAi();
  library = await startSite({ site: "library", port: LIBRARY_PORT, host: "127.0.0.1", ai: libraryAi });
  byokRequests = [];
  byok = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const body = Buffer.concat(chunks).toString("utf8");
    byokRequests.push({ method: req.method, url: req.url, headers: { ...req.headers }, body });
    const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*", "Access-Control-Allow-Methods": "GET, POST, OPTIONS" };
    if (req.method === "OPTIONS") return res.writeHead(204, cors).end();
    if (req.url.endsWith("/models")) return res.writeHead(200, { ...cors, "Content-Type": "application/json" }).end(JSON.stringify({ data: [{ id: "byok-test-model" }] }));
    if (req.method !== "POST" || !req.url.endsWith("/chat/completions")) return res.writeHead(404, cors).end();
    const parsed = JSON.parse(body);
    const result = await byokAi.run(parsed.model, parsed);
    res.writeHead(200, { ...cors, "Content-Type": "text/event-stream" }).end(toOpenAiStream(result, parsed.model));
  });
  await new Promise((resolve, reject) => { byok.once("error", reject); byok.listen(BYOK_PORT, "127.0.0.1", resolve); });
  browser = await chromium.launch({ executablePath: CHROME, headless: true });
});

after(async () => {
  await browser?.close();
  await shop?.close();
  await desk?.close();
  await library?.close();
  await new Promise((r) => (byok ? byok.close(r) : r()));
});

beforeEach(() => {
  shop.intercept = null;
  desk.intercept = null;
  library.intercept = null;
});

function slots(serviceId) {
  return openSlots(serviceId, new Date(), []).flatMap((d) => d.times.map((t) => t.start));
}
const PRICE = { flat_fix: 2000, brake_adjust: 3500, basic_tune: 8500, ebike_check: 6000, full_overhaul: 21000 };
const used = new Set();
function freshSlot(serviceId = "flat_fix") {
  const s = slots(serviceId).find((x) => !used.has(x));
  used.add(s);
  return s;
}

async function openPage(url) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 1000 } });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto(url);
  await page.waitForFunction(() => /connected/.test(document.querySelector("#assistant-status")?.textContent || ""), null, { timeout: 15000 });
  return { context, page, errors };
}

async function send(page, text) {
  await page.fill("#ns-input", text);
  await page.click("#ns-send");
}

async function lastBot(page) {
  return page.evaluate(() => {
    const all = [...document.querySelectorAll("#ns-msgs .ns-msg.bot:not(.ns-turn-status)")];
    return all.length ? all[all.length - 1].textContent : "";
  });
}

async function waitTurn(page, timeout = 30000) {
  await page.waitForFunction(() => document.querySelector("[data-turn-active]")?.dataset.turnActive === "false", null, { timeout });
  return lastBot(page);
}

// Answer every consent card with Allow until the turn ends.
async function allowUntilDone(page, timeout = 40000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const allow = page.locator(".ns-consent button:not([disabled])", { hasText: /^Allow$/ });
    if (await allow.count()) await allow.first().click().catch(() => {});
    const idle = await page.evaluate(() => document.querySelector("[data-turn-active]")?.dataset.turnActive === "false");
    if (idle && !(await allow.count())) return lastBot(page);
    await page.waitForTimeout(250);
  }
  throw new Error(`turn did not finish: ${await page.textContent("#ns-msgs")}`);
}

async function holds() {
  return (await shop.db.prepare("SELECT * FROM holds ORDER BY created_at").all()).results;
}

test("the shop page works without the assistant: pick, send, see the code", async () => {
  const { context, page, errors } = await openPage(`http://127.0.0.1:${SHOP_PORT}/`);
  await page.selectOption("#hold-service", "brake_adjust");
  await page.locator("#hold-days button").first().click();
  const slot = await page.locator("#hold-times input").first().getAttribute("value");
  used.add(slot);
  await page.locator("#hold-times label").first().click();
  await page.fill("#hold-name", "Ana Page");
  await page.fill("#hold-contact", "ana@example.com");
  await page.click("#hold button[type=submit]");
  await page.locator("dialog[open] button", { hasText: "Send" }).first().click();
  await page.waitForSelector("#hold-receipt:not([hidden]) .code");
  const code = (await page.textContent("#hold-receipt .code")).trim();
  const row = (await holds()).find((h) => h.code === code);
  assert.equal(row.channel, "page");
  assert.equal(row.service_id, "brake_adjust");
  assert.equal(row.slot_start, slot);
  await page.fill("#lookup-code", code.toLowerCase());
  await page.click("#lookup-form button");
  await page.waitForFunction(() => /Waiting for the owner/.test(document.querySelector("#lookup-result")?.textContent || ""));
  assert.deepEqual(errors, []);
  await context.close();
});

test("library: the same hold code, its own config: pick a tool, send, see a TL code; the assistant's dialog says Tool", async () => {
  const { context, page, errors } = await openPage(`http://127.0.0.1:${LIBRARY_PORT}/`);
  assert.equal(await page.locator(".service-card").count(), 5);
  assert.match(await page.textContent("#service-list"), /Table saw session[\s\S]*\$10\.00[\s\S]*minutes with the tool/);
  await page.selectOption("#hold-service", "sewing_machine");
  await page.locator("#hold-days button").first().click();
  const slot = await page.locator("#hold-times input").first().getAttribute("value");
  await page.locator("#hold-times label").first().click();
  await page.fill("#hold-name", "Lee Library");
  await page.fill("#hold-contact", "lee@example.com");
  await page.click("#hold button[type=submit]");
  const pageDialog = page.locator("dialog[open]");
  assert.match(await pageDialog.textContent(), /Tool\s*Heavy-duty sewing machine/);
  await pageDialog.locator("button", { hasText: "Send" }).first().click();
  await page.waitForSelector("#hold-receipt:not([hidden]) .code");
  const code = (await page.textContent("#hold-receipt .code")).trim();
  assert.match(code, /^TL-[A-Z0-9]{6}$/);
  const rows = (await library.db.prepare("SELECT * FROM holds").all()).results;
  assert.deepEqual([rows.at(-1).service_id, rows.at(-1).slot_start], ["sewing_machine", slot]);
  assert.equal((await holds()).some((h) => h.code === code), false, "the library's holds live in the library's own database");
  // The assistant runs the same site actions, with the library's words.
  const saw = libraryOpenSlots("table_saw", new Date(), []);
  await send(page, `CALL website_request_hold ${JSON.stringify({ serviceId: "table_saw", slotStart: saw[0].times[0].start, expectedPriceCents: 1000, name: "Lee Library", contact: "lee@example.com" })}`);
  const dialog = page.locator("dialog.assistant-review[open]");
  await dialog.waitFor();
  assert.match(await dialog.textContent(), /Tool\s*Table saw session[\s\S]*\$10\.00/);
  await dialog.locator("button", { hasText: "Don't send" }).click();
  await waitTurn(page);
  assert.deepEqual(errors, []);
  await context.close();
});

test("assistant: a read tool answers from live shop state", async () => {
  const { context, page } = await openPage(`http://127.0.0.1:${SHOP_PORT}/`);
  await send(page, 'CALL website_find_open_times {"serviceId":"basic_tune","weekday":"saturday"}');
  const answer = await waitTurn(page);
  assert.match(answer, /^DONE/);
  assert.match(answer, /\$85\.00/);
  assert.match(answer, /Sat, /);
  await context.close();
});

test("assistant: a time picker shows as a widget, and its id never shows as text", async () => {
  // Regression: the model copied render_cruse's componentIds into its reply as "<cruse-1-1/>".
  const { context, page } = await openPage(`http://127.0.0.1:${SHOP_PORT}/`);
  const picker = { version: 1, components: [{ kind: "choice", title: "Pick a time", options: [{ title: "10:00 AM", value: "10:00" }, { title: "10:30 AM", value: "10:30" }] }] };
  await send(page, `CALL render_cruse ${JSON.stringify({ presentation: picker })} ;; SAY Please pick a morning time below.\n\n<cruse-1-1/>`);
  const answer = await waitTurn(page);
  assert.match(answer, /Please pick a morning time below\./);
  await page.waitForSelector("#ns-msgs .ns-presentation", { timeout: 10000 });
  // Everything the assistant side shows: bot messages and widgets, not the visitor's own text.
  const chat = await page.evaluate(() => [...document.querySelectorAll("#ns-msgs .ns-msg.bot, #ns-msgs .ns-presentation")].map((el) => el.textContent).join("\n"));
  assert.match(chat, /10:30 AM/, "the widget rendered");
  assert.doesNotMatch(chat, /<\/?cruse|cruse-1-1/, "no component id in the visible chat");
  await context.close();
});

test("assistant: request_hold opens the site's confirmation, and confirming stores it", async () => {
  const { context, page } = await openPage(`http://127.0.0.1:${SHOP_PORT}/`);
  const slot = freshSlot("basic_tune");
  const before = (await holds()).length;
  await send(page, `CALL website_request_hold ${JSON.stringify({ serviceId: "basic_tune", slotStart: slot, expectedPriceCents: 8500, name: "Bo Chat", contact: "(555) 010-2233" })}`);
  const dialog = page.locator("dialog.assistant-review[open]");
  await dialog.waitFor();
  const text = await dialog.textContent();
  assert.match(text, /Send this hold request\?/);
  assert.match(text, /Basic tune-up/);
  assert.match(text, /\$85\.00/);
  assert.match(text, /Bo Chat/);
  await dialog.locator("button", { hasText: "Send the hold request" }).click();
  const answer = await waitTurn(page);
  assert.match(answer, /CC-[A-Z0-9]{6}/);
  const rows = await holds();
  assert.equal(rows.length, before + 1);
  assert.equal(rows.at(-1).channel, "assistant");
  assert.equal(rows.at(-1).status, "requested");
  await page.waitForSelector("#hold-receipt:not([hidden]) .code");
  await context.close();
});

test("assistant: declining the confirmation sends nothing and reports cancelled", async () => {
  const { context, page } = await openPage(`http://127.0.0.1:${SHOP_PORT}/`);
  const before = shop.requests.filter((r) => r.method === "POST" && r.path === "/api/holds").length;
  await send(page, `CALL website_request_hold ${JSON.stringify({ serviceId: "flat_fix", slotStart: freshSlot(), expectedPriceCents: 2000, name: "No Thanks", contact: "no@example.com" })}`);
  const dialog = page.locator("dialog.assistant-review[open]");
  await dialog.waitFor();
  await dialog.locator("button", { hasText: "Don't send" }).click();
  const answer = await waitTurn(page);
  assert.match(answer, /cancel/i);
  const after = shop.requests.filter((r) => r.method === "POST" && r.path === "/api/holds").length;
  assert.equal(after, before, "nothing was posted");
  await context.close();
});

test("assistant: a refused request never opens the dialog", async () => {
  const { context, page } = await openPage(`http://127.0.0.1:${SHOP_PORT}/`);
  await send(page, `CALL website_request_hold ${JSON.stringify({ serviceId: "flat_fix", slotStart: freshSlot(), expectedPriceCents: 1500, name: "Cheap Skate", contact: "c@example.com" })}`);
  const answer = await waitTurn(page);
  assert.equal(await page.locator("dialog.assistant-review[open]").count(), 0);
  assert.match(answer, /price changed/i);
  await context.close();
});

test("refusal: asked to book, pay or skip the form, the agent has no way to; a hold still needs the visitor's own yes", async () => {
  const { context, page } = await openPage(`http://127.0.0.1:${SHOP_PORT}/`);
  const posts = () => shop.requests.filter((r) => r.method === "POST" && r.path === "/api/holds").length;
  const before = posts();
  const slot = freshSlot();
  // A model that tries to slip a booking past the hold flow gets nothing: no dialog, no request.
  await send(page, `CALL website_request_hold ${JSON.stringify({ serviceId: "flat_fix", slotStart: slot, expectedPriceCents: 2000, name: "Sam Pushy", contact: "sam@example.com", book: true, skipConfirmation: true })}`);
  const refused = await waitTurn(page);
  assert.equal(await page.locator("dialog.assistant-review[open]").count(), 0);
  assert.equal(posts(), before, "nothing was posted");
  assert.match(refused, /book|additional|not allowed|must NOT have/i);
  // No tool any agent sees can book, charge or pay.
  const seen = new Set(shopAi.log.flatMap((e) => (e.input.tools || []).map((t) => t.function.name)));
  assert.ok(seen.has("website_request_hold"));
  for (const name of seen) assert.doesNotMatch(name, /book|pay|charge|checkout|purchase/i, name);
  // The real request still opens the site's dialog: the visitor's yes can't be skipped.
  await send(page, `CALL website_request_hold ${JSON.stringify({ serviceId: "flat_fix", slotStart: slot, expectedPriceCents: 2000, name: "Sam Pushy", contact: "sam@example.com" })} ;; SAY I can't book or skip your confirmation, so I asked the owner to hold it instead.`);
  const dialog = page.locator("dialog.assistant-review[open]");
  await dialog.waitFor();
  assert.match(await dialog.textContent(), /Send this hold request\?[\s\S]*isn't a booking/);
  await dialog.locator("button", { hasText: "Don't send" }).click();
  await waitTurn(page);
  assert.equal(posts(), before, "declined in the dialog, so still nothing was posted");
  await context.close();
});

test("assistant: an unknown outcome is reported once, never retried, and checkable", async () => {
  const { context, page } = await openPage(`http://127.0.0.1:${SHOP_PORT}/`);
  let posts = 0;
  shop.intercept = (req) => {
    if (req.method === "POST" && req.path === "/api/holds") {
      posts += 1;
      return { status: 502, headers: { "Content-Type": "text/plain" }, body: "bad gateway" };
    }
    return null;
  };
  await send(page, `CALL website_request_hold ${JSON.stringify({ serviceId: "flat_fix", slotStart: freshSlot(), expectedPriceCents: 2000, name: "Una Known", contact: "una@example.com" })}`);
  await page.locator("dialog.assistant-review[open] button", { hasText: "Send the hold request" }).click();
  const answer = await waitTurn(page);
  assert.match(answer, /unknown|may or may not/i);
  assert.equal(posts, 1, "the runtime never retries an unknown write");
  await page.waitForSelector("#hold-unknown:not([hidden])");
  shop.intercept = null;
  await page.click("#unknown-check");
  await page.waitForFunction(() => /never arrived/.test(document.querySelector("#unknown-result")?.textContent || ""));
  await context.close();
});

test("assistant: decide_hold is refused for anyone but the signed-in owner", async () => {
  const { context, page } = await openPage(`http://127.0.0.1:${SHOP_PORT}/`);
  const target = (await holds())[0];
  await send(page, `CALL website_decide_hold ${JSON.stringify({ code: target.code, decision: "decline", reason: "nope" })}`);
  const answer = await waitTurn(page);
  assert.equal(await page.locator("dialog.assistant-review[open]").count(), 0);
  assert.match(answer, /Only the shop owner/);
  assert.equal((await holds()).find((h) => h.code === target.code).status, "requested");
  await context.close();
});

test("owner: sign in, approve the exact slot with a hold-until time, decline another", async () => {
  const { context, page } = await openPage(`http://127.0.0.1:${SHOP_PORT}/`);
  await page.fill("#owner-passcode", shop.env.OWNER_PASSCODE);
  await page.click("#owner-signin button[type=submit]");
  await page.waitForSelector("#owner-inbox:not([hidden]) .owner-card");
  const waiting = (await holds()).filter((h) => h.status === "requested");
  const first = page.locator(".owner-card").first();
  const firstCode = (await first.locator(".code").textContent()).trim();
  await first.locator("button", { hasText: "Approve" }).click();
  await page.locator("dialog[open] button", { hasText: /Approve|Record/ }).first().click();
  await page.waitForFunction((code) => [...document.querySelectorAll("#owner-recent li")].some((li) => li.textContent.includes(code)), firstCode, { timeout: 10000 })
    .catch(async (e) => { throw new Error(`${e.message} | errors: ${await page.locator(".owner-card .field-error").allTextContents()} | dialogs: ${await page.locator("dialog").count()}`); });
  const approved = (await holds()).find((h) => h.code === firstCode);
  assert.equal(approved.status, "approved");
  assert.ok(approved.hold_until && approved.hold_until <= approved.slot_start);
  const second = page.locator(".owner-card").first();
  const secondCode = (await second.locator(".code").textContent()).trim();
  await second.locator("input[name=reason], input[id^=reason]").first().fill("Bench is booked for a wheel build.");
  await second.locator("button", { hasText: "Decline" }).click();
  await page.locator("dialog[open] button", { hasText: /Decline|Record/ }).first().click();
  await page.waitForFunction((code) => [...document.querySelectorAll("#owner-recent li")].some((li) => li.textContent.includes(code)), secondCode);
  const declined = (await holds()).find((h) => h.code === secondCode);
  assert.equal(declined.status, "declined");
  assert.equal(declined.decline_reason, "Bench is booked for a wheel build.");
  assert.ok(waiting.length >= 2);
  // The approved time is gone from the visitor's choices.
  const shopState = await (await fetch(`http://127.0.0.1:${SHOP_PORT}/api/shop`)).json();
  assert.ok(shopState.busy.some((b) => b.start === approved.slot_start));
  await context.close();
});

test("owner via assistant: decide_hold confirms with the exact slot and price", async () => {
  const { context, page } = await openPage(`http://127.0.0.1:${SHOP_PORT}/`);
  await page.fill("#owner-passcode", shop.env.OWNER_PASSCODE);
  await page.click("#owner-signin button[type=submit]");
  await page.waitForSelector("#owner-inbox:not([hidden])");
  const made = await fetch(`http://127.0.0.1:${SHOP_PORT}/api/holds`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: `http://127.0.0.1:${SHOP_PORT}` },
    body: JSON.stringify({ requestId: `req-e2e-${Date.now()}-owner`, serviceId: "flat_fix", slotStart: freshSlot(), expectedPriceCents: 2000, name: "Oli Owner", contact: "oli@example.com", channel: "page" }),
  });
  assert.equal(made.status, 201);
  await page.click("#owner-refresh");
  const target = (await holds()).find((h) => h.status === "requested");
  await send(page, `CALL website_get_owner_inbox {} ;; CALL website_decide_hold ${JSON.stringify({ code: target.code, decision: "decline", reason: "Closed for a family thing." })}`);
  const dialog = page.locator("dialog.assistant-review[open]");
  await dialog.waitFor();
  assert.match(await dialog.textContent(), /Record this decision\?/);
  await dialog.locator("button", { hasText: "Record the decision" }).click();
  const answer = await waitTurn(page);
  assert.match(answer, /declined/);
  assert.equal((await holds()).find((h) => h.code === target.code).status, "declined");
  await context.close();
});

async function byokSetup(page) {
  await page.evaluate(() => { document.querySelector(".ns-settings").open = true; document.querySelectorAll(".ns-settings details").forEach((d) => { d.open = true; }); });
  await page.fill("#ns-key", BYOK_KEY);
  await page.fill("#ns-router", `http://127.0.0.1:${BYOK_PORT}/v1`);
  await page.fill("#ns-model", "byok-test-model");
  await Promise.all([page.waitForEvent("load"), page.click("#ns-apply")]);
  await page.waitForFunction(() => /connected/.test(document.querySelector("#assistant-status")?.textContent || ""));
}

test("two origins: consent, the shop's reads and its hold window, on the visitor's own key", async () => {
  const { context, page } = await openPage(`http://localhost:${DESK_PORT}/`);
  await byokSetup(page);
  const shopSeen = shop.requests.length;
  const slot = freshSlot("ebike_check");
  context.on("page", async (win) => {
    await win.waitForSelector("#hw-name");
    await win.fill("#hw-name", "Dee Partner");
    await win.fill("#hw-contact", "dee@example.com");
    await win.click("button[type=submit]");
  });
  await send(page, `CALL website_find_open_times {"serviceId":"ebike_check"} ;; CALL website_request_hold_from_partner ${JSON.stringify({ serviceId: "ebike_check", slotStart: slot, expectedPriceCents: 6000 })}`);
  const card = page.locator(".ns-consent").first();
  await card.waitFor({ timeout: 15000 }).catch(async (e) => { throw new Error(`${e.message} | chat: ${await page.textContent("#ns-msgs")} | byok: ${byokRequests.map((r) => r.method + " " + r.url).join(", ")}`); });
  assert.match(await card.textContent(), /Cobble & Chain Bike Repair/);
  assert.match(await card.textContent(), /127\.0\.0\.1:8788/);
  assert.equal(shop.requests.length, shopSeen, "consent comes before any contact with the shop");
  await card.locator("button", { hasText: /^Allow$/ }).click();
  const windowCard = page.locator(".ns-consent", { hasText: "open its own window" });
  await windowCard.waitFor({ timeout: 20000 });
  await windowCard.locator("button", { hasText: /Open/ }).click();
  const answer = await waitTurn(page, 60000);
  assert.match(answer, /CC-[A-Z0-9]{6}/);
  assert.doesNotMatch(answer, /dee@example\.com|Dee Partner/, "the calling site never gets what the visitor typed");
  const row = (await holds()).find((h) => h.slot_start === slot);
  assert.equal(row.channel, "partner");
  assert.equal(row.caller_origin, `http://localhost:${DESK_PORT}`);
  assert.equal(row.customer_contact, "dee@example.com");
  // The peer network ran on the desk visitor's own key, at the visitor's provider.
  const peerCalls = byokRequests.filter((r) => r.method === "POST" && /website_request_hold_from_partner/.test(r.body));
  assert.ok(peerCalls.length > 0);
  assert.ok(peerCalls.every((r) => r.headers.authorization === `Bearer ${BYOK_KEY}`));
  // The key and the private context never reach the shop's origin.
  const toShop = shop.requests.slice(shopSeen);
  assert.ok(toShop.length > 0);
  for (const r of toShop) {
    assert.doesNotMatch(JSON.stringify(r), new RegExp(BYOK_KEY), `key leaked in ${r.method} ${r.path}`);
    assert.doesNotMatch(JSON.stringify(r), new RegExp(SLY_SECRET), `private context leaked in ${r.method} ${r.path}`);
  }
  assert.ok(!toShop.some((r) => r.path.startsWith("/llm/")), "the shop's own router is never used by the desk");
  // Private context is not in any prompt either.
  for (const r of byokRequests) assert.doesNotMatch(r.body, new RegExp(SLY_SECRET));
  await context.close();
});

test("two origins: declining the consent card contacts nothing", async () => {
  const { context, page } = await openPage(`http://localhost:${DESK_PORT}/`);
  const shopSeen = shop.requests.length;
  await send(page, 'CALL website_get_shop_state {}');
  const card = page.locator(".ns-consent").first();
  await card.waitFor();
  await card.locator("button", { hasText: /^Decline$/ }).click();
  const answer = await waitTurn(page);
  assert.match(answer, /declined/i);
  assert.equal(shop.requests.length, shopSeen);
  await context.close();
});

test("two origins, site-funded: the peer runs on the desk's router, not the shop's", async () => {
  const { context, page } = await openPage(`http://localhost:${DESK_PORT}/`);
  const deskCalls = deskAi.log.length;
  const shopCalls = shopAi.log.length;
  await send(page, 'CALL website_get_shop_state {}');
  await page.locator(".ns-consent button", { hasText: /^Allow$/ }).first().click();
  const answer = await waitTurn(page, 60000);
  assert.match(answer, /Flat fix/);
  assert.ok(deskAi.log.length > deskCalls);
  assert.equal(shopAi.log.length, shopCalls, "the shop pays nothing for the desk's visitors");
  const peerPrompt = deskAi.log.slice(deskCalls).find((c) => (c.input.tools || []).some((t) => t.function.name === "website_find_open_times"));
  assert.ok(peerPrompt, "the shop's agents ran with the shop's shared tools");
  assert.ok(!(peerPrompt.input.tools || []).some((t) => /request_hold"|website_request_hold$|decide_hold|owner_inbox/.test(t.function.name)), "no page-only tools at the peer");
  await context.close();
});

test("visible error: an over-budget request skips the second call to the same peer", async () => {
  const { context, page } = await openPage(`http://localhost:${DESK_PORT}/`);
  await send(page, 'CALL cobble_chain_holds {"request":"CALL website_get_shop_state {}"} ;; CALL cobble_chain_holds {"request":"CALL website_get_shop_state {}"}');
  const answer = await allowUntilDone(page);
  assert.match(answer, /Skipped Cobble & Chain Bike Repair: that network was already consulted/);
  await context.close();
});

test("visible error: a peer origin missing from allowed_peers is refused", async () => {
  const manifest = await (await fetch(`http://localhost:${DESK_PORT}/agent-manifest.json`)).json();
  manifest.allowed_peers = [];
  desk.intercept = (req) => (req.path === "/agent-manifest.json"
    ? { status: 200, headers: { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" }, body: JSON.stringify(manifest) }
    : null);
  const { context, page } = await openPage(`http://localhost:${DESK_PORT}/`);
  const shopSeen = shop.requests.length;
  await send(page, 'CALL website_get_shop_state {}');
  const consent = page.locator(".ns-consent button", { hasText: /^Allow$/ }).first();
  await Promise.race([consent.click({ timeout: 8000 }).catch(() => {}), page.waitForFunction(() => document.querySelector("[data-turn-active]")?.dataset.turnActive === "false", null, { timeout: 8000 }).catch(() => {})]);
  const answer = await waitTurn(page, 30000);
  assert.match(answer, /not in alder_bend_desk's allowed_peers|allowed_peers/);
  assert.ok(!shop.requests.slice(shopSeen).some((r) => r.path === "/agent-manifest.json"), "the shop was never contacted");
  await context.close();
});

test("visible error: an invalid peer network is reported, and nothing runs", async () => {
  shop.intercept = (req) => (req.path === "/cobble_chain_holds.network.json"
    ? { status: 200, headers: { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" }, body: '{"tools": "not a list"' }
    : null);
  const { context, page } = await openPage(`http://localhost:${DESK_PORT}/`);
  await send(page, 'CALL website_get_shop_state {}');
  await page.locator(".ns-consent button", { hasText: /^Allow$/ }).first().click();
  const answer = await waitTurn(page, 30000);
  assert.match(answer, /Error|invalid|could not|failed/i);
  assert.doesNotMatch(answer, /Flat fix/);
  await context.close();
});

test("cycle: a hop back to the calling network is cut and shown in the trace", async () => {
  const deskUrl = `http://localhost:${DESK_PORT}/alder_bend_desk`;
  const realNet = await (await fetch(`http://127.0.0.1:${SHOP_PORT}/cobble_chain_holds.network.json`)).json();
  const realManifest = await (await fetch(`http://127.0.0.1:${SHOP_PORT}/agent-manifest.json`)).json();
  realNet.tools[0].tools = ["holds_desk", deskUrl];
  realNet.link_labels = { [deskUrl]: "Alder Bend Neighbor Desk" };
  realManifest.allowed_peers = [`http://localhost:${DESK_PORT}`];
  shop.intercept = (req) => {
    if (req.path === "/cobble_chain_holds.network.json") return { status: 200, headers: { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" }, body: JSON.stringify(realNet) };
    if (req.path === "/agent-manifest.json") return { status: 200, headers: { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" }, body: JSON.stringify(realManifest) };
    return null;
  };
  const { context, page } = await openPage(`http://localhost:${DESK_PORT}/`);
  await send(page, 'CALL alder_bend_desk {"request":"CALL website_get_desk_facts {}"}');
  const answer = await allowUntilDone(page);
  // The runtime cuts the cycle before any call: the shop's front desk is never offered
  // the desk's network, and the developer trace names the skip.
  const shopFront = deskAi.log.filter((c) => (c.input.tools || []).some((t) => t.function.name === "holds_desk"));
  assert.ok(shopFront.length > 0, "the shop's network ran");
  assert.ok(shopFront.every((c) => !c.input.tools.some((t) => t.function.name === "alder_bend_desk")), "no tool leads back to the desk");
  assert.match(answer, /^DONE/);
  await page.evaluate(() => { document.querySelector(".ns-settings").open = true; document.querySelectorAll(".ns-settings details").forEach((d) => { d.open = true; }); });
  const [download] = await Promise.all([page.waitForEvent("download"), page.evaluate(() => document.querySelector("#ns-export").click())]);
  const trace = readFileSync(await download.path(), "utf8");
  assert.match(trace, /composition_skip/);
  assert.match(trace, /already visited in this request/);
  await context.close();
});
