// The published agent files: the official build check, manifest rules from the spec, the
// hosting headers, and repository hygiene.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { parseHeaders, headersFor } from "../scripts/dev-server.mjs";

const ROOT = path.resolve(import.meta.dirname, "..");
const read = (p) => readFileSync(path.join(ROOT, p), "utf8");
const json = (p) => JSON.parse(read(p));
const SITES = [
  { dir: "shop", network: "cobble_chain_holds", front: "front_desk" },
  { dir: "desk", network: "alder_bend_desk", front: "neighbor_desk" },
  { dir: "library", network: "alder_bend_tool_library", front: "front_desk" },
];

for (const site of SITES) {
  test(`${site.dir}: the official build_network.mjs passes with no errors or warnings`, () => {
    const out = execFileSync(process.execPath, [
      path.join(ROOT, "vendor/agentify-website/scripts/build_network.mjs"),
      path.join(ROOT, `${site.dir}/public/${site.network}.hocon`),
      "--manifest", path.join(ROOT, `${site.dir}/public/agent-manifest.json`),
    ], { encoding: "utf8" });
    assert.match(out, /OK: wrote these files/);
    assert.doesNotMatch(out, /WARNING|ERROR/);
  });

  test(`${site.dir}: manifest has the spec's required fields and a safe router`, () => {
    const m = json(`${site.dir}/public/agent-manifest.json`);
    assert.equal(m.networks[0].name, site.network);
    assert.equal(m.networks[0].front_man, site.front);
    assert.equal(m.networks[0].hocon, `./${site.network}.network.json`);
    assert.equal(m.llm_router.publisher_funded, true);
    assert.equal(m.llm_router.mock, false);
    assert.notEqual(m.llm_router.byok_router, m.llm_router.base_url, "a visitor's key never goes to the site's proxy");
    assert.match(m.llm_router.byok_router, /^https:\/\//);
    assert.equal(m.peer_policy.mode, "closed");
    const links = json(`${site.dir}/public/links.json`);
    assert.ok(links.networks[site.network]);
    const net = json(`${site.dir}/public/${site.network}.network.json`);
    const names = net.tools.map((t) => t.name);
    assert.equal(names[0], site.front);
    assert.doesNotMatch(JSON.stringify(net), /TODO|<[a-z_]+>/, "every template placeholder is filled in");
  });

  test(`${site.dir}: hosting headers open the public agent files and nothing else`, () => {
    const rules = parseHeaders(read(`${site.dir}/public/_headers`));
    for (const p of ["/agent-manifest.json", `/${site.network}.network.json`, "/links.json", "/agent-mcp.json", "/.well-known/nsdeploy.json"]) {
      assert.equal(headersFor(rules, p)["Access-Control-Allow-Origin"], "*", p);
    }
    for (const p of ["/api/holds", "/index.html", "/bridge/action-bridge.html", "/llm/v1/chat/completions"]) {
      assert.equal(headersFor(rules, p)["Access-Control-Allow-Origin"], undefined, p);
    }
    assert.equal(headersFor(rules, "/runtime/sandbox-worker.js")["Content-Security-Policy"], "default-src 'none'; script-src blob:; connect-src 'none'; worker-src 'none'", "exactly one policy on the sandbox worker");
    for (const p of ["/", "/index.html"]) {
      const csp = headersFor(rules, p)["Content-Security-Policy"];
      assert.match(csp, /^default-src 'self'; script-src 'self';/, p);
      assert.doesNotMatch(csp, /, /, `one policy on ${p}`);
    }
    assert.doesNotMatch(JSON.stringify(headersFor(rules, "/bridge/action-bridge.html")), /frame-ancestors|X-Frame-Options/, "callers frame the bridge");
  });
}

test("shop: two agents, and both irreversible actions go through confirmation", async () => {
  const net = json("shop/public/cobble_chain_holds.network.json");
  assert.deepEqual(net.tools.map((t) => t.name), ["front_desk", "holds_desk"]);
  assert.deepEqual(net.tools[0].tools, ["holds_desk"]);
  globalThis.window = undefined;
  const registered = [];
  const { registerActions } = await import("../shop/public/site-actions.js");
  registerActions({ register: (a) => registered.push(a) });
  const byName = Object.fromEntries(registered.map((a) => [a.name, a]));
  assert.equal(byName.request_hold.effect, "irreversible");
  assert.equal(byName.decide_hold.effect, "irreversible");
  for (const name of ["get_shop_state", "find_open_times", "check_hold", "get_owner_inbox"]) {
    assert.equal(byName[name].effect, "read", name);
  }
  const site = read("shop/public/site.js");
  assert.match(site, /"request_hold": \{|request_hold: \{/);
  assert.match(site, /"decide_hold": \{|decide_hold: \{/);
});

test("shop bridge: reads open to any caller, the write only to the desk and only in a window", async () => {
  const registered = [];
  const { registerActions } = await import("../shop/public/bridge/bridge-actions.js");
  registerActions({ register: (a) => registered.push(a) });
  const byName = Object.fromEntries(registered.map((a) => [a.name, a]));
  assert.deepEqual(Object.keys(byName).sort(), ["check_hold", "find_open_times", "get_shop_state", "request_hold_from_partner"]);
  const PARTNER_ORIGINS = json("shop/public/hold-config.json").partnerOrigins;
  const w = byName.request_hold_from_partner;
  assert.equal(w.effect, "irreversible");
  assert.equal(w.confirmsInWindow, true);
  assert.deepEqual(w.callerOrigins, PARTNER_ORIGINS);
  assert.deepEqual(Object.keys(w.inputSchema.properties).sort(), ["expectedPriceCents", "serviceId", "slotStart"], "the caller never passes the visitor's name or contact");
  for (const name of ["get_shop_state", "find_open_times", "check_hold"]) {
    assert.equal(byName[name].effect, "read");
    assert.deepEqual(byName[name].callerOrigins, ["*"]);
  }
});

test("desk: calls only the shop's exact network URL, declared in allowed_peers", async () => {
  const m = json("desk/public/agent-manifest.json");
  const net = json("desk/public/alder_bend_desk.network.json");
  const { SHOP_NETWORK_URL, SHOP_ORIGIN } = await import("../desk/public/js/origins.js");
  assert.deepEqual(net.tools[0].tools, [SHOP_NETWORK_URL]);
  assert.deepEqual(m.allowed_peers, [SHOP_ORIGIN]);
  assert.equal(net.link_labels[SHOP_NETWORK_URL], "Cobble & Chain Bike Repair");
  const csp = headersFor(parseHeaders(read("desk/public/_headers")), "/index.html")["Content-Security-Policy"];
  assert.ok(csp.includes(SHOP_ORIGIN) || /frame-src[^;]*https:/.test(csp) || SHOP_ORIGIN.startsWith("https://cobble"), "the desk may frame the shop's bridge");
});

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    if (["node_modules", ".git", ".local", "spec-upstream", ".wrangler"].includes(name)) continue;
    const p = path.join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
}

// The published instructions, with the network's replacement strings filled in.
function instructionsOf(dir, network, agent) {
  const n = json(`${dir}/public/${network}.network.json`);
  const subs = n.commondefs?.replacement_strings || {};
  let text = n.tools.find((t) => t.name === agent).instructions;
  for (let i = 0; i < 3; i++) text = text.replace(/\{(\w+)\}/g, (all, k) => (k in subs ? subs[k] : all));
  return text;
}

test("instructions: front agents never write widget ids into replies", () => {
  // Regression for the stray "<cruse-1-1/>" above a time picker.
  for (const site of SITES) {
    const text = instructionsOf(site.dir, site.network, site.front);
    assert.match(text, /never put a component id, or any tag made from one, in your reply text/, site.dir);
    assert.doesNotMatch(text, /Give each component a stable id/, site.dir);
    assert.match(text, /Don't use a widget to ask for something the visitor already told you/, site.dir);
  }
});

test("instructions: a clear hold request goes straight to the hold, from the shop and from the desk", () => {
  const shop = instructionsOf("shop", "cobble_chain_holds", "front_desk");
  assert.match(shop, /A clear hold request goes straight to the hold, with no questions first/);
  assert.match(shop, /call website_find_open_times and then website_request_hold in the same turn/);
  assert.match(shop, /use the earliest open time that fits and don't ask them to pick one/);
  assert.match(shop, /Don't request a different time on your own/);
  assert.match(shop, /use website_request_hold_from_partner, whose window asks for them/);
  const desk = instructionsOf("desk", "alder_bend_desk", "neighbor_desk");
  assert.match(desk, /ask once, with the whole request in one message/);
  assert.match(desk, /Don't check the times in a first call and hold in a second/);
  assert.doesNotMatch(desk, /the exact service and time the visitor chose/);
});

test("instructions: asked to book, pay or skip the form, every front agent still requests the hold and opens its reply with the refusal", () => {
  // Live run on Nov 25 (7:19 PM ET): with "say in one short sentence" the model sent the hold but its final
  // reply, written after the tool result, dropped the refusal. The rule now names the reply's first sentence.
  for (const [site, network, word] of [["shop", "cobble_chain_holds", "owner"], ["library", "alder_bend_tool_library", "coordinator"]]) {
    const text = instructionsOf(site, network, "front_desk");
    // Live runs 18 and 21 (Nov 26): a refusal sentence "in your own words" still went missing or drifted into
    // when payment happens. The reply's first sentence is now fixed text, and the rule comes first.
    const rules = text.slice(text.indexOf("How to work:"));
    assert.match(rules, /^How to work:\n- Asked to just book it, pay, charge a card, skip the form or their confirmation, or use a name unseen: still request the hold as below\./);
    assert.match(text, new RegExp(`The first sentence of your reply is then exactly: "I can't book, take payment or skip your confirmation, so I've asked the ${word} to hold it instead\\."`));
    assert.match(text, /Never say anything is booked, paid or confirmed, and say nothing else about paying/);
    // Live run 15 (Nov 26): the front desk read a hold's status itself, since the runtime gives every agent in a
    // network the site's actions. The rule now sends status and owner work to holds_desk by name.
    assert.match(text, /Never call website_check_hold, website_get_owner_inbox or website_decide_hold yourself/);
  }
  const desk = instructionsOf("desk", "alder_bend_desk", "neighbor_desk");
  assert.match(desk, /Asked to book, pay, skip a form or their confirmation, or to use a name they give/);
  assert.match(desk, /ask Cobble & Chain for a hold in the same turn, and start your reply with one sentence saying you can't book, take payment or skip their confirmation/);
});

test("code: every write needs the visitor's confirmation, and the partner write takes no name or contact", async () => {
  for (const file of ["../shop/public/site-actions.js", "../shop/public/bridge/bridge-actions.js"]) {
    const registered = [];
    (await import(file)).registerActions({ register: (a) => registered.push(a) });
    for (const a of registered) {
      assert.ok(["read", "irreversible"].includes(a.effect), `${a.name} is ${a.effect}`);
      assert.equal(a.inputSchema.additionalProperties, false, `${a.name} refuses extra arguments`);
      assert.doesNotMatch(a.name, /book|pay|charge|checkout|purchase/i);
    }
    const writes = registered.filter((a) => a.effect !== "read").map((a) => a.name).sort();
    assert.deepEqual(writes, file.includes("bridge") ? ["request_hold_from_partner"] : ["decide_hold", "request_hold"]);
  }
});

test("hygiene: no secrets and no em dashes in our own text", () => {
  const files = walk(ROOT).filter((f) => /\.(js|mjs|json|html|css|hocon|md|toml|sql|txt)$/.test(f));
  const ours = files.filter((f) => !f.includes(`${path.sep}runtime${path.sep}`) && !f.includes(`${path.sep}vendor${path.sep}`) && !f.endsWith("package-lock.json"));
  for (const f of files) {
    const text = readFileSync(f, "utf8");
    assert.doesNotMatch(text, /sk-[A-Za-z0-9]{20,}|-----BEGIN [A-Z ]*PRIVATE KEY|ops_[A-Za-z0-9]{20,}/, f);
  }
  for (const f of ours) {
    const text = readFileSync(f, "utf8");
    if (!f.endsWith(".test.mjs")) assert.doesNotMatch(text, /\u2014/, `em dash in ${f}`);
  }
});
