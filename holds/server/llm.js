// The site-funded default router (spec section 4, "Default inference"). Visitors can chat
// without a key. It forwards OpenAI-format chat calls to Cloudflare Workers AI through the
// account's AI binding, so no provider key exists anywhere in this code or the browser.
// It never reads or forwards a browser Authorization header. A hard allowance over a rolling
// 24 hours keeps it inside the free Workers AI tier; past that it says so in plain text.
import { overLimit } from "./limits.js";

export const DEFAULT_MODEL = "@cf/openai/gpt-oss-120b";
export const ALLOWED_MODELS = [DEFAULT_MODEL];
export const LLM_LIMITS = {
  callsPerIpHour: 120,
  // Cloudflare's free allocation is 10,000 neurons, and on Nov 25, 2026 it didn't reset at
  // 00:00 UTC, so the cap counts a rolling window instead of a calendar day.
  neuronsPer24h: 7000,
  // After Cloudflare says the allocation is used up (error 4006), skip the model this long.
  accountOutMinutes: 15,
  maxBodyBytes: 120000,
  maxMessages: 60,
};

function corsHeaders(origin, env) {
  return allowedOrigin(origin, env)
    ? { "Access-Control-Allow-Origin": origin, "Access-Control-Allow-Methods": "POST, GET, OPTIONS", "Access-Control-Allow-Headers": "Content-Type", "Access-Control-Max-Age": "600", Vary: "Origin" }
    : { Vary: "Origin" };
}

/** Only the two demo origins, plus loopback for local runs. */
export function allowedOrigin(origin, env) {
  if (!origin) {
    return false;
  }
  const list = String(env.LLM_ALLOWED_ORIGINS || "").split(",").map((s) => s.trim()).filter(Boolean);
  if (list.includes(origin)) {
    return true;
  }
  return env.ALLOW_LOOPBACK === "1" && /^http:\/\/(localhost|127\.0\.0\.1|\[::1\]):\d+$/.test(origin);
}

const ALLOWANCE_USED_UP = "The free assistant's allowance for the last 24 hours is used up. Add your own key in AI model settings, or use the page directly. Everything on the page still works.";

function text(body, status, origin, env) {
  return new Response(body, { status: status, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store", ...corsHeaders(origin, env) } });
}

const HOUR = 3600000;
const NEURON_PREFIX = "llm:neurons:h:";

/** The counter key for the UTC hour that contains this time, such as llm:neurons:h:2026-11-26T01. */
export function neuronHourKey(time) {
  return `${NEURON_PREFIX}${new Date(time).toISOString().slice(0, 13)}`;
}

/**
 * Neurons counted in the last 24 hours. Sums the current hour and the 24 before it, so the
 * window is between 24 and 25 hours long and never shorter than Cloudflare's.
 */
export async function neuronsLast24h(db, now) {
  const row = await db.prepare(
    "SELECT COALESCE(SUM(value), 0) AS spent FROM counters WHERE key >= ?1 AND key <= ?2 AND key LIKE 'llm:neurons:h:%'",
  ).bind(neuronHourKey(now.getTime() - 24 * HOUR), neuronHourKey(now)).first();
  return Number(row?.spent) || 0;
}

/** Add one call's neurons to the current hour's counter. Kept 26 hours, then cleared. */
export async function countNeurons(db, now, neurons) {
  const hourStart = Math.floor(now.getTime() / HOUR) * HOUR;
  await db.prepare(
    `INSERT INTO counters (key, value, expires_at) VALUES (?1, ?2, ?3)
     ON CONFLICT(key) DO UPDATE SET value = counters.value + ?2`,
  ).bind(neuronHourKey(now), neurons, new Date(hourStart + 26 * HOUR).toISOString()).run();
}

/**
 * Turn one Workers AI result into OpenAI streaming chunks.
 *
 * :param result: The binding's result: either OpenAI-shaped (choices) or Workers AI's
 *   own shape ({response, tool_calls}).
 * :param model: The model name to report.
 * :return: The SSE body text.
 */
export function toOpenAiStream(result, model) {
  const id = `chatcmpl-${crypto.randomUUID()}`;
  const created = Math.floor(Date.now() / 1000);
  let content = "";
  let toolCalls = [];
  if (result && Array.isArray(result.choices)) {
    const message = result.choices[0]?.message || {};
    content = message.content || "";
    toolCalls = (message.tool_calls || []).map((call) => ({ id: call.id, name: call.function?.name, arguments: call.function?.arguments }));
  } else if (result) {
    content = typeof result.response === "string" ? result.response : (result.response == null ? "" : JSON.stringify(result.response));
    toolCalls = (result.tool_calls || []).map((call) => ({ id: call.id, name: call.name, arguments: call.arguments }));
  }
  const chunk = (delta, finish) => `data: ${JSON.stringify({ id: id, object: "chat.completion.chunk", created: created, model: model, choices: [{ index: 0, delta: delta, finish_reason: finish }] })}\n\n`;
  let out = chunk({ role: "assistant", content: "" }, null);
  if (content) {
    out += chunk({ content: content }, null);
  }
  toolCalls.forEach((call, index) => {
    const args = typeof call.arguments === "string" ? call.arguments : JSON.stringify(call.arguments ?? {});
    out += chunk({ tool_calls: [{ index: index, id: call.id || `call_${index}_${created}`, type: "function", function: { name: call.name, arguments: args } }] }, null);
  });
  out += chunk({}, toolCalls.length ? "tool_calls" : "stop");
  out += "data: [DONE]\n\n";
  return out;
}

/**
 * Route one /llm request.
 */
export async function handleLlm(request, env, now = new Date()) {
  const url = new URL(request.url);
  const origin = request.headers.get("Origin") || "";
  if (request.method === "OPTIONS") {
    return new Response(null, { status: allowedOrigin(origin, env) ? 204 : 403, headers: corsHeaders(origin, env) });
  }
  if (url.pathname.replace(/\/+$/, "") === "/llm/v1/models" && request.method === "GET") {
    return new Response(JSON.stringify({ object: "list", data: ALLOWED_MODELS.map((id) => ({ id: id, object: "model", owned_by: "workers-ai" })) }), {
      headers: { "Content-Type": "application/json", ...corsHeaders(origin, env) },
    });
  }
  if (url.pathname.replace(/\/+$/, "") !== "/llm/v1/chat/completions" || request.method !== "POST") {
    return text("Not found.", 404, origin, env);
  }
  if (!allowedOrigin(origin, env)) {
    return text("This free assistant router only answers this site's own pages.", 403, origin, env);
  }
  if (!env.AI) {
    return text("The free assistant router isn't connected on this server. Add your own key in AI model settings.", 503, origin, env);
  }
  const raw = await request.text();
  if (raw.length > LLM_LIMITS.maxBodyBytes) {
    return text("That conversation is too long for the free router. Start a new chat.", 413, origin, env);
  }
  let body;
  try {
    body = JSON.parse(raw);
  } catch {
    return text("The model request wasn't valid JSON.", 400, origin, env);
  }
  if (!Array.isArray(body.messages) || body.messages.length === 0 || body.messages.length > LLM_LIMITS.maxMessages) {
    return text("The model request needs between 1 and 60 messages.", 400, origin, env);
  }
  // One model only: the one the network files name. Anything else runs on it too.
  const model = env.LLM_MODEL || DEFAULT_MODEL;
  const ip = request.headers.get("CF-Connecting-IP") || "local";
  // LLM_DB lets several sites share one counter, so one daily cap covers them all.
  const db = env.LLM_DB || env.DB;
  if (await overLimit(db, `llm:ip:${ip}`, LLM_LIMITS.callsPerIpHour, 3600000, now)) {
    return text("You've used this hour's share of the free assistant. Try again later, add your own key in AI model settings, or use the page directly.", 429, origin, env);
  }
  const cap = Number(env.NEURONS_PER_24H) > 0 ? Number(env.NEURONS_PER_24H) : LLM_LIMITS.neuronsPer24h;
  const accountOut = await db.prepare("SELECT 1 AS out FROM counters WHERE key = 'llm:account-out' AND expires_at > ?1").bind(now.toISOString()).first();
  if (accountOut || (await neuronsLast24h(db, now)) >= cap) {
    return text(ALLOWANCE_USED_UP, 429, origin, env);
  }
  const input = { messages: body.messages.map(plainMessage), max_tokens: 900, temperature: 0.2 };
  if (Array.isArray(body.tools) && body.tools.length) {
    input.tools = body.tools;
  }
  let result;
  try {
    result = await env.AI.run(model, input);
  } catch (error) {
    console.error("workers ai error", error);
    // Cloudflare's own free allocation can run out before this site's counter does: it covers
    // the whole account and doesn't reset on the UTC day this counter uses (seen Nov 25, 2026).
    if (/\b4006\b|daily free allocation/i.test(String(error?.message || error))) {
      await db.prepare(
        `INSERT INTO counters (key, value, expires_at) VALUES ('llm:account-out', 1, ?1)
         ON CONFLICT(key) DO UPDATE SET value = 1, expires_at = ?1`,
      ).bind(new Date(now.getTime() + LLM_LIMITS.accountOutMinutes * 60000).toISOString()).run();
      return text(ALLOWANCE_USED_UP, 429, origin, env);
    }
    return text("The free assistant router couldn't reach its model just now. Try again in a minute, or add your own key in AI model settings.", 502, origin, env);
  }
  result = withoutComponentTags(result);
  const neurons = neuronsFor(result, raw);
  await countNeurons(db, now, neurons);
  console.log(JSON.stringify({ llm: model, neurons: neurons, messages: body.messages.length, tools: input.tools ? input.tools.length : 0 }));
  return new Response(toOpenAiStream(result, model), {
    headers: { "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-store", ...corsHeaders(origin, env) },
  });
}

/**
 * Workers AI wants every message's content as a string. The runtime sends OpenAI content
 * parts and null content on tool-call turns, so flatten those and keep everything else.
 */
export function plainMessage(message) {
  const out = { ...message };
  if (Array.isArray(message.content)) {
    out.content = message.content.map((part) => (typeof part === "string" ? part : part?.text ?? "")).join("");
  } else if (message.content == null) {
    out.content = "";
  } else if (typeof message.content !== "string") {
    out.content = JSON.stringify(message.content);
  }
  return out;
}

/** A cautious estimate when the binding reports no usage: about 30 neurons per 1,000 characters. */
function estimateNeurons(raw, result) {
  return Math.ceil(((raw.length + JSON.stringify(result || {}).length) / 1000) * 30);
}

// Workers AI's published price for gpt-oss-120b, in neurons per token
// ($0.35 and $0.75 per million tokens at $0.011 per 1,000 neurons).
const NEURONS_PER_INPUT_TOKEN = 31818 / 1e6;
const NEURONS_PER_OUTPUT_TOKEN = 68182 / 1e6;

/**
 * Neurons to count against the daily allowance for one call. Takes the largest of the
 * binding's own neuron figure, the token price and the character estimate, so the cap
 * never runs behind what the account is billed.
 */
export function neuronsFor(result, raw) {
  const usage = result?.usage || {};
  const reported = Number(usage.neurons) || 0;
  const tokens = (Number(usage.prompt_tokens) || 0) * NEURONS_PER_INPUT_TOKEN + (Number(usage.completion_tokens) || 0) * NEURONS_PER_OUTPUT_TOKEN;
  const estimate = reported || tokens ? 0 : estimateNeurons(raw, result);
  return Math.max(1, Math.ceil(Math.max(reported, tokens, estimate)));
}

// The runtime tells the model the ids of the widgets it attached (render_cruse returns
// componentIds such as "cruse-1-1"). Some models then write the id into their reply as an
// inline tag, "<cruse-1-1/>", which the chat shows as literal text. The widget already
// renders on its own, so drop any tag named after a component before the reply goes out.
const COMPONENT_TAG = /<\/?\s*cruse[\w.-]*(?:\s[^<>]*)?\/?>/gi;

/** Remove inline component tags from reply text; keeps everything else as is. */
export function stripComponentTags(content) {
  if (typeof content !== "string" || !/<\/?\s*cruse/i.test(content)) return content;
  return content.replace(COMPONENT_TAG, "").replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}

/** The same result with component tags removed from its reply text, in either shape. */
export function withoutComponentTags(result) {
  if (!result || typeof result !== "object") return result;
  if (Array.isArray(result.choices)) {
    return { ...result, choices: result.choices.map((choice) => (choice?.message && typeof choice.message.content === "string"
      ? { ...choice, message: { ...choice.message, content: stripComponentTags(choice.message.content) } }
      : choice)) };
  }
  if (typeof result.response === "string") {
    return { ...result, response: stripComponentTags(result.response) };
  }
  return result;
}
