// The site-funded default router: CORS, no Authorization forwarding, caps, and the
// OpenAI streaming format the runtime reads.
import { test } from "node:test";
import assert from "node:assert/strict";
import { TestD1 } from "./helpers/d1.mjs";
import { handleLlm, toOpenAiStream, LLM_LIMITS, DEFAULT_MODEL } from "../shop/server/llm.js";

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

test("the daily neuron cap stops calls with a plain message, CORS included", async () => {
  const ai = spyAi({ response: "ok", usage: { neurons: 4000 } });
  const e = env(ai);
  assert.equal((await post(e, { messages: msgs }, {}, "1.1.1.1")).status, 200);
  assert.equal((await post(e, { messages: msgs }, {}, "1.1.1.2")).status, 200);
  const over = await post(e, { messages: msgs }, {}, "1.1.1.3");
  assert.equal(over.status, 429);
  assert.equal(over.headers.get("Access-Control-Allow-Origin"), SHOP);
  assert.match(await over.text(), /allowance is used up.*own key/);
  assert.equal(ai.calls.length, 2);
  const tomorrow = await post(e, { messages: msgs }, {}, "1.1.1.3", new Date("2026-12-02T15:00:00Z"));
  assert.equal(tomorrow.status, 200);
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
