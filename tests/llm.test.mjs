// The site-funded default router: CORS, no Authorization forwarding, caps, and the
// OpenAI streaming format the runtime reads.
import { test } from "node:test";
import assert from "node:assert/strict";
import { TestD1 } from "./helpers/d1.mjs";
import { handleLlm, toOpenAiStream, LLM_LIMITS, DEFAULT_MODEL, stripComponentTags, neuronsFor, neuronsLast24h, neuronHourKey, countNeurons } from "../shop/server/llm.js";

const SHOP = "https://cobble-chain-holds.pages.dev";
const DESK = "https://alder-bend-desk.pages.dev";
const NOW = new Date("2026-12-01T15:00:00Z");

function env(ai) {
  return { DB: new TestD1(), AI: ai, LLM_ALLOWED_ORIGINS: `${SHOP},${DESK}`, ALLOW_LOOPBACK: "0" };
}

function spyAi(result = { response: "Hello there.", usage: { neurons: 12 } }) {
  const calls = [];
  return { calls, async run(model, input) { calls.push({ model, input }); return typeof result === "function" ? result(input) : result; } };
}

function post(e, body, headers = {}, ip = "198.51.100.1", now = NOW) {
  const req = new Request(`${SHOP}/llm/v1/chat/completions`, {
    method: "POST",
    headers: { Origin: SHOP, "Content-Type": "application/json", "CF-Connecting-IP": ip, ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
  return handleLlm(req, e, now);
}

function chunks(text) {
  return text.split("\n\n").filter((l) => l.startsWith("data: ") && l !== "data: [DONE]").map((l) => JSON.parse(l.slice(6)));
}

const msgs = [{ role: "user", content: "hi" }];

test("preflight allows only the two demo origins", async () => {
  const e = env(spyAi());
  const ok = await handleLlm(new Request(`${SHOP}/llm/v1/chat/completions`, { method: "OPTIONS", headers: { Origin: DESK } }), e);
  assert.equal(ok.status, 204);
  assert.equal(ok.headers.get("Access-Control-Allow-Origin"), DESK);
  assert.match(ok.headers.get("Access-Control-Allow-Headers"), /Content-Type/);
  assert.doesNotMatch(ok.headers.get("Access-Control-Allow-Headers"), /Authorization/);
  const bad = await handleLlm(new Request(`${SHOP}/llm/v1/chat/completions`, { method: "OPTIONS", headers: { Origin: "https://evil.test" } }), e);
  assert.equal(bad.status, 403);
  assert.equal(bad.headers.get("Access-Control-Allow-Origin"), null);
});

test("a denied origin gets a plain refusal and the model is never called", async () => {
  const ai = spyAi();
  const r = await post(env(ai), { model: DEFAULT_MODEL, messages: msgs, stream: true }, { Origin: "https://evil.test" });
  assert.equal(r.status, 403);
  assert.match(r.headers.get("Content-Type"), /text\/plain/);
  assert.equal(ai.calls.length, 0);
  const none = await post(env(ai), { messages: msgs }, { Origin: "" });
  assert.equal(none.status, 403);
});

test("loopback works only when ALLOW_LOOPBACK is 1", async () => {
  const ai = spyAi();
  const e = env(ai);
  assert.equal((await post(e, { messages: msgs }, { Origin: "http://127.0.0.1:8788" })).status, 403);
  e.ALLOW_LOOPBACK = "1";
  assert.equal((await post(e, { messages: msgs }, { Origin: "http://127.0.0.1:8788" })).status, 200);
});

test("streams OpenAI chunks, never passes Authorization, and pins model and max_tokens", async () => {
  const ai = spyAi();
  const r = await post(env(ai), { model: "openai/gpt-5", messages: msgs, stream: true, max_tokens: 100000 }, { Authorization: "Bearer sk-visitor-secret" });
  assert.equal(r.status, 200);
  assert.match(r.headers.get("Content-Type"), /text\/event-stream/);
  assert.equal(r.headers.get("Access-Control-Allow-Origin"), SHOP);
  const text = await r.text();
  assert.ok(text.trim().endsWith("data: [DONE]"));
  const parsed = chunks(text);
  assert.equal(parsed.map((c) => c.choices[0].delta.content || "").join(""), "Hello there.");
  assert.equal(parsed.at(-1).choices[0].finish_reason, "stop");
  assert.equal(ai.calls.length, 1);
  assert.equal(ai.calls[0].model, DEFAULT_MODEL, "unknown models fall back to the one allowed model");
  assert.equal(ai.calls[0].input.max_tokens, 900);
  assert.equal(JSON.stringify(ai.calls[0]).includes("sk-visitor-secret"), false);
});

test("tool calls in either result shape become OpenAI tool_call deltas", () => {
  const native = chunks(toOpenAiStream({ response: null, tool_calls: [{ name: "website_get_shop_state", arguments: {} }] }, "m"));
  const call = native.find((c) => c.choices[0].delta.tool_calls).choices[0].delta.tool_calls[0];
  assert.equal(call.function.name, "website_get_shop_state");
  assert.equal(call.function.arguments, "{}");
  assert.equal(native.at(-1).choices[0].finish_reason, "tool_calls");
  const openai = chunks(toOpenAiStream({ choices: [{ message: { content: "", tool_calls: [{ id: "c1", function: { name: "holds_desk", arguments: "{\"request\":\"x\"}" } }] } }] }, "m"));
  const c2 = openai.find((c) => c.choices[0].delta.tool_calls).choices[0].delta.tool_calls[0];
  assert.deepEqual([c2.id, c2.function.name, c2.function.arguments], ["c1", "holds_desk", "{\"request\":\"x\"}"]);
});

test("size and message limits refuse before the model runs", async () => {
  const ai = spyAi();
  const e = env(ai);
  assert.equal((await post(e, "x".repeat(LLM_LIMITS.maxBodyBytes + 1))).status, 413);
  assert.equal((await post(e, "{bad")).status, 400);
  assert.equal((await post(e, { messages: [] })).status, 400);
  assert.equal((await post(e, { messages: Array(61).fill(msgs[0]) })).status, 400);
  assert.equal(ai.calls.length, 0);
});

test("the neuron cap counts a rolling 24 hours, not a calendar day, and stops calls with a plain message", async () => {
  let neurons = 3000;
  const ai = spyAi(() => ({ response: "ok", usage: { neurons } }));
  const e = env(ai);
  const at = (iso) => new Date(iso);
  // 6,000 late on Dec 1 (UTC) and 1,000 just after midnight: 7,000 in 24 hours, so the cap holds.
  assert.equal((await post(e, { messages: msgs }, {}, "1.1.1.1", at("2026-12-01T21:10:00Z"))).status, 200);
  assert.equal((await post(e, { messages: msgs }, {}, "1.1.1.2", at("2026-12-01T23:50:00Z"))).status, 200);
  neurons = 1000;
  assert.equal((await post(e, { messages: msgs }, {}, "1.1.1.3", at("2026-12-02T00:05:00Z"))).status, 200);
  // A new UTC day is not a reset: Nov 25, 2026 showed Cloudflare doesn't reset then either.
  const over = await post(e, { messages: msgs }, {}, "1.1.1.4", at("2026-12-02T00:30:00Z"));
  assert.equal(over.status, 429);
  assert.equal(over.headers.get("Access-Control-Allow-Origin"), SHOP);
  assert.match(await over.text(), /allowance for the last 24 hours is used up.*own key/);
  assert.equal(ai.calls.length, 3);
  // 24 hours after the 21:00 hour, its 3,000 have aged out; the 23:00 hour hasn't yet.
  assert.equal((await post(e, { messages: msgs }, {}, "1.1.1.5", at("2026-12-02T21:30:00Z"))).status, 429, "the window is 24 to 25 hours, never shorter");
  assert.equal((await post(e, { messages: msgs }, {}, "1.1.1.5", at("2026-12-02T22:05:00Z"))).status, 200);
  assert.equal(await neuronsLast24h(e.DB, at("2026-12-02T22:05:00Z")), 3000 + 1000 + 1000);
});

test("the hourly counter keys and their 26-hour expiry", async () => {
  assert.equal(neuronHourKey(Date.parse("2026-11-26T01:59:59Z")), "llm:neurons:h:2026-11-26T01");
  const e = env(spyAi());
  await countNeurons(e.DB, new Date("2026-11-26T01:20:00Z"), 5);
  await countNeurons(e.DB, new Date("2026-11-26T01:40:00Z"), 7);
  const row = await e.DB.prepare("SELECT value, expires_at FROM counters WHERE key = ?1").bind("llm:neurons:h:2026-11-26T01").first();
  assert.equal(row.value, 12);
  assert.equal(row.expires_at, "2026-11-27T03:00:00.000Z");
});

test("after Cloudflare's own 4006, the router skips the model for 15 minutes", async () => {
  const quiet = console.error;
  console.error = () => {};
  try {
    let calls = 0;
    const e = env({ run: async () => { calls += 1; throw new Error("AiError: 4006: you have used up your daily free allocation of 10,000 neurons"); } });
    const t = (m) => new Date(Date.parse("2026-12-01T15:00:00Z") + m * 60000);
    assert.equal((await post(e, { messages: msgs }, {}, "2.2.2.1", t(0))).status, 429);
    assert.equal((await post(e, { messages: msgs }, {}, "2.2.2.2", t(14))).status, 429);
    assert.equal(calls, 1, "no second call while the account is out");
    await post(e, { messages: msgs }, {}, "2.2.2.3", t(16));
    assert.equal(calls, 2, "tries again after 15 minutes");
  } finally {
    console.error = quiet;
  }
});

test("usage without a neuron count is estimated, so the cap still holds", async () => {
  const ai = spyAi({ response: "ok" });
  const e = env(ai);
  await post(e, { messages: [{ role: "user", content: "x".repeat(50000) }] });
  const row = await e.DB.prepare("SELECT value FROM counters WHERE key LIKE 'llm:neurons:%'").first();
  assert.ok(row.value >= 1500, `estimated ${row.value}`);
});

test("per-address hourly limit", async () => {
  const ai = spyAi({ response: "ok", usage: { neurons: 1 } });
  const e = env(ai);
  for (let i = 0; i < LLM_LIMITS.callsPerIpHour; i += 1) await post(e, { messages: msgs }, {}, "9.9.9.9");
  const r = await post(e, { messages: msgs }, {}, "9.9.9.9");
  assert.equal(r.status, 429);
  assert.match(await r.text(), /this hour's share/);
});

test("model errors and a missing binding are plain-text replies", async () => {
  const quiet = console.error;
  console.error = () => {};
  try {
    const failing = await post(env({ run: async () => { throw new Error("boom"); } }), { messages: msgs });
    assert.equal(failing.status, 502);
    assert.match(failing.headers.get("Content-Type"), /text\/plain/);
    // The account's own Workers AI allocation ran out (live, Nov 25, 2026, 7:28 PM ET): say so plainly, not "couldn't reach".
    const out = await post(env({ run: async () => { throw new Error("AiError: 4006: you have used up your daily free allocation of 10,000 neurons, please upgrade to Cloudflare's Workers Paid plan if you would like to continue usage."); } }), { messages: msgs });
    assert.equal(out.status, 429);
    assert.match(await out.text(), /allowance for the last 24 hours is used up[\s\S]*use the page directly/);
  } finally {
    console.error = quiet;
  }
  assert.equal((await post(env(undefined), { messages: msgs })).status, 503);
});

test("GET /llm/v1/models lists only the allowed model", async () => {
  const r = await handleLlm(new Request(`${SHOP}/llm/v1/models`, { headers: { Origin: SHOP } }), env(spyAi()));
  const body = await r.json();
  assert.deepEqual(body.data.map((m) => m.id), [DEFAULT_MODEL]);
});

test("content parts and null content are flattened to strings for Workers AI", async () => {
  const ai = spyAi();
  await post(env(ai), { messages: [
    { role: "system", content: [{ type: "text", text: "Be " }, { type: "text", text: "brief." }] },
    { role: "assistant", content: null, tool_calls: [{ id: "c1", type: "function", function: { name: "x", arguments: "{}" } }] },
    { role: "tool", tool_call_id: "c1", content: "{\"ok\":true}" },
  ] });
  const sent = ai.calls[0].input.messages;
  assert.equal(sent[0].content, "Be brief.");
  assert.equal(sent[1].content, "");
  assert.equal(sent[1].tool_calls[0].id, "c1");
  assert.equal(sent[2].tool_call_id, "c1");
});

test("inline component tags the model copies from render_cruse ids are removed from replies", async () => {
  // Regression: gpt-oss-120b wrote "<cruse-1-1/>" above a time picker, and the chat showed it as text.
  assert.equal(stripComponentTags("Please pick a morning slot.\n\n<cruse-1-1/>"), "Please pick a morning slot.");
  assert.equal(stripComponentTags("Pick one: <cruse-2-1 /> or type a time."), "Pick one:  or type a time.");
  assert.equal(stripComponentTags('<cruse id="cruse-1-1"></cruse>Done.'), "Done.");
  assert.equal(stripComponentTags("A <b>bold</b> cruiser, 3 < 5, code CC-7KQ2MX."), "A <b>bold</b> cruiser, 3 < 5, code CC-7KQ2MX.");
  assert.equal(stripComponentTags(null), null);
  for (const result of [
    { response: "Please pick a time below.\n\n<cruse-1-1/>", usage: { neurons: 3 } },
    { choices: [{ message: { role: "assistant", content: "<cruse-1-1/>\nPlease pick a time below." } }], usage: { neurons: 3 } },
  ]) {
    const r = await post(env(spyAi(result)), { messages: msgs, stream: true });
    const out = chunks(await r.text()).map((c) => c.choices[0].delta.content || "").join("");
    assert.equal(out, "Please pick a time below.");
  }
});

test("neurons count the larger of the reported figure and the token price", async () => {
  assert.equal(neuronsFor({ usage: { neurons: 40 } }, "x"), 40);
  // 3,000 input and 400 output tokens at gpt-oss-120b's price: 95.5 + 27.3, rounded up.
  assert.equal(neuronsFor({ usage: { prompt_tokens: 3000, completion_tokens: 400 } }, "x"), 123);
  assert.equal(neuronsFor({ usage: { neurons: 10, prompt_tokens: 3000, completion_tokens: 400 } }, "x"), 123);
  assert.ok(neuronsFor({}, "y".repeat(10000)) >= 300, "no usage at all falls back to the character estimate");
  const e = env(spyAi({ response: "ok", usage: { prompt_tokens: 3000, completion_tokens: 400 } }));
  await (await post(e, { messages: msgs })).text();
  assert.equal(await neuronsLast24h(e.DB, new Date("2026-12-01T16:00:00Z")), 123);
});
