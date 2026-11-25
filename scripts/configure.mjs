// Writes the files that depend on where the sites live, then rebuilds every network with
// the official agentify-website build script.
//   node scripts/configure.mjs prod    (the committed state: the pages.dev origins)
//   node scripts/configure.mjs local   (loopback, separate host names or ports so keys never cross)
// Hold sites (folders with public/hold-config.json) are configured from their own config's
// "deploy" block, so adding one needs no change here. The desk is the one caller site.
import { writeFileSync, readFileSync, readdirSync, existsSync } from "node:fs";
import { execFileSync } from "node:child_process";

const which = process.argv[2] || "prod";
if (!["prod", "local"].includes(which)) {
  console.error("Usage: node scripts/configure.mjs prod|local");
  process.exit(2);
}
const DESK_ORIGINS = { prod: "https://alder-bend-desk.pages.dev", local: "http://localhost:8789" };
const DESK_NETWORK = "alder_bend_desk";
const root = new URL("../", import.meta.url);
const read = (path) => readFileSync(new URL(path, root), "utf8");
const write = (path, text) => writeFileSync(new URL(path, root), text);
const json = (value) => `${JSON.stringify(value, null, 2)}\n`;
// A visitor may run their own model on this machine (Ollama, LM Studio), so every page
// allows loopback routers. Remote routers must be https.
const LOCAL_ROUTERS = "http://localhost:* http://127.0.0.1:*";

// The shared capability goes into every hold site first.
execFileSync(process.execPath, [new URL("scripts/sync-holds.mjs", root).pathname], { stdio: "inherit" });

function sampleQueries(hoconPath) {
  return JSON.parse(execFileSync(process.execPath, ["-e", `
    import("${new URL("shop/public/runtime/hocon.js", root).href}").then(async (m) => {
      const fs = await import("node:fs");
      const parsed = (m.parseHocon || m.parse || m.default)(fs.readFileSync("${new URL(hoconPath, root).pathname}", "utf8"));
      console.log(JSON.stringify(parsed.metadata.sample_queries));
    });`], { encoding: "utf8" }));
}

function setWrangler(dir, origin) {
  write(`${dir}/wrangler.toml`, read(`${dir}/wrangler.toml`)
    .replace(/LLM_ALLOWED_ORIGINS = "[^"]*"/, `LLM_ALLOWED_ORIGINS = "${origin}"`)
    .replace(/ALLOW_LOOPBACK = "[^"]*"/, `ALLOW_LOOPBACK = "${which === "local" ? "1" : "0"}"`));
}

function buildNetwork(dir, name) {
  execFileSync(process.execPath, [
    new URL("vendor/agentify-website/scripts/build_network.mjs", root).pathname,
    new URL(`${dir}/public/${name}.hocon`, root).pathname,
    "--manifest", new URL(`${dir}/public/agent-manifest.json`, root).pathname,
  ], { stdio: "inherit" });
}

const holdSites = readdirSync(new URL("./", root)).filter((d) => d !== "holds" && !d.startsWith(".") && existsSync(new URL(`${d}/public/hold-config.json`, root))).sort();
const origins = {};
for (const dir of holdSites) {
  const configPath = `${dir}/public/hold-config.json`;
  const config = JSON.parse(read(configPath));
  const d = config.deploy;
  const origin = d.origins[which];
  origins[dir] = { origin, network: d.network };
  config.partnerOrigins = d.partners[which];
  write(configPath, json(config));
  const partnerNote = config.partnerOrigins.length
    ? `Other agent sites may load this network. Only ${config.partnerOrigins.join(", ")} may ask for a hold, in a window on this site.`
    : "Other agent sites may load this network and read it. None may ask for a hold from another site.";
  write(`${dir}/public/agent-manifest.json`, json({
    brand: d.brand,
    networks: [{
      name: d.network,
      front_man: d.frontMan,
      hocon: `./${d.network}.network.json`,
      description: d.description,
      tags: d.tags,
      sample_queries: sampleQueries(`${dir}/public/${d.network}.hocon`),
    }],
    llm_router: { base_url: `${origin}/llm/v1`, publisher_funded: true, mock: false, byok_router: "https://api.otari.ai/api/v1" },
    allowed_peers: [],
    peer_policy: { mode: "closed", deny_origins: [], note: `Local agents and page-local actions only. ${partnerNote} It calls none.` },
    agent_mcp: { protocol: "nsdeploy-agent-mcp/v1", network: d.network, front_man: d.frontMan, available: false, reason: "This is a static bundle; a public MCP facade requires an application host." },
    theme: { primary: d.theme },
    linking: {
      protocol: "nsdeploy-link/v1",
      exports: [{ network: d.network, front_man: d.frontMan, aliases: [d.network, d.frontMan], url: d.network }],
      imports: [],
      link_updates: { mode: "browser-local" },
    },
    deployment: { mode: "static", self_contained_runtime: true, browser_mock: false, direct_byok: true, direct_mcp_requires_cors: true, public_mcp_facade: false },
    actions: {
      version: 1,
      module: "./site-actions.js",
      bridge: "./bridge/action-bridge.html",
      agentTools: ["get_shop_state", "find_open_times", "request_hold", "check_hold", "get_owner_inbox", "decide_hold", "request_hold_from_partner"],
    },
  }));
  write(`${dir}/public/_headers`, read(`${dir}/public/_headers`).replace(/connect-src 'self'[^;]*;/g, `connect-src 'self' https: ${LOCAL_ROUTERS};`));
  setWrangler(dir, origin);
  buildNetwork(dir, d.network);
}

// The desk calls Cobble & Chain: its network names the shop's network by its exact URL.
const shop = origins.shop;
const desk = DESK_ORIGINS[which];
const deskHoconPath = `desk/public/${DESK_NETWORK}.hocon`;
write(deskHoconPath, read(deskHoconPath).replace(/"(https?:\/\/[^"]+)\/cobble_chain_holds"/g, `"${shop.origin}/${shop.network}"`));
write("desk/public/agent-manifest.json", json({
  brand: "Alder Bend Neighbor Desk",
  networks: [{
    name: DESK_NETWORK,
    front_man: "neighbor_desk",
    hocon: `./${DESK_NETWORK}.network.json`,
    description: "A neighborhood helper on a different site. It can ask Cobble & Chain's own agents about repairs and holds, after you agree.",
    tags: ["agentified-website", "caller-site", "demo-business"],
    sample_queries: sampleQueries(deskHoconPath),
  }],
  llm_router: { base_url: `${desk}/llm/v1`, publisher_funded: true, mock: false, byok_router: "https://api.otari.ai/api/v1" },
  allowed_peers: [shop.origin],
  peer_policy: { mode: "closed", deny_origins: [], note: "Calls only Cobble & Chain, after the visitor agrees on a card, plus page-local actions." },
  agent_mcp: { protocol: "nsdeploy-agent-mcp/v1", network: DESK_NETWORK, front_man: "neighbor_desk", available: false, reason: "This is a static bundle; a public MCP facade requires an application host." },
  theme: { primary: "#3b3363" },
  linking: {
    protocol: "nsdeploy-link/v1",
    exports: [{ network: DESK_NETWORK, front_man: "neighbor_desk", aliases: [DESK_NETWORK, "neighbor_desk"], url: DESK_NETWORK }],
    imports: [],
    link_updates: { mode: "browser-local" },
  },
  deployment: { mode: "static", self_contained_runtime: true, browser_mock: false, direct_byok: true, direct_mcp_requires_cors: true, public_mcp_facade: false },
  actions: { version: 1, module: "./site-actions.js", bridge: "./bridge/action-bridge.html", agentTools: ["get_desk_facts"] },
}));
write("desk/public/js/origins.js", `// Written by scripts/configure.mjs (${which}).
export const SHOP_ORIGIN = ${JSON.stringify(shop.origin)};
export const SHOP_NETWORK_URL = ${JSON.stringify(`${shop.origin}/${shop.network}`)};
`);
// The desk's page policy names the shop: it fetches the shop's agent files and frames its bridge.
write("desk/public/_headers", read("desk/public/_headers")
  .replace(/connect-src 'self'[^;]*;/g, `connect-src 'self' https: ${LOCAL_ROUTERS};`)
  .replace(/frame-src 'self'[^;]*;/g, `frame-src 'self' ${shop.origin};`));
setWrangler("desk", desk);
buildNetwork("desk", DESK_NETWORK);
console.log(`Configured for ${which}: ${holdSites.map((d) => `${d} ${origins[d].origin}`).join(", ")}, desk ${desk}`);
