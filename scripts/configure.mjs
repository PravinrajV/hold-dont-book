// Writes the files that depend on where the two sites live, then rebuilds both networks
// with the official agentify-website build script.
//   node scripts/configure.mjs prod    (the committed state: the two pages.dev origins)
//   node scripts/configure.mjs local   (loopback, two host names so keys never cross)
import { writeFileSync, readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";

const ENVS = {
  prod: { shop: "https://cobble-chain-holds.pages.dev", desk: "https://alder-bend-desk.pages.dev" },
  local: { shop: "http://127.0.0.1:8788", desk: "http://localhost:8789" },
};
const which = process.argv[2] || "prod";
const env = ENVS[which];
if (!env) {
  console.error("Usage: node scripts/configure.mjs prod|local");
  process.exit(2);
}
const root = new URL("../", import.meta.url);
const SHOP_NETWORK = "cobble_chain_holds";
const DESK_NETWORK = "alder_bend_desk";
const write = (path, text) => writeFileSync(new URL(path, root), text);
const json = (value) => `${JSON.stringify(value, null, 2)}\n`;

const shopQueries = JSON.parse(execFileSync(process.execPath, ["-e", `
  import("${new URL("shop/public/runtime/hocon.js", root).href}").then(async (m) => {
    const fs = await import("node:fs");
    const parsed = (m.parseHocon || m.parse || m.default)(fs.readFileSync("${new URL(`shop/public/${SHOP_NETWORK}.hocon`, root).pathname}", "utf8"));
    console.log(JSON.stringify(parsed.metadata.sample_queries));
  });`], { encoding: "utf8" }));

write("shop/public/agent-manifest.json", json({
  brand: "Cobble & Chain Bike Repair Assistant",
  networks: [{
    name: SHOP_NETWORK,
    front_man: "front_desk",
    hocon: `./${SHOP_NETWORK}.network.json`,
    description: "Ask about repairs, prices and open bench times, request a hold the owner approves, and check a hold. This site never books.",
    tags: ["agentified-website", "hold-requests", "demo-business"],
    sample_queries: shopQueries,
  }],
  llm_router: {
    base_url: `${env.shop}/llm/v1`,
    publisher_funded: true,
    mock: false,
    byok_router: "https://api.otari.ai/api/v1",
  },
  allowed_peers: [],
  peer_policy: { mode: "closed", deny_origins: [], note: "Local agents and page-local actions only. Other agent sites may load this network; it calls none." },
  agent_mcp: { protocol: "nsdeploy-agent-mcp/v1", network: SHOP_NETWORK, front_man: "front_desk", available: false, reason: "This is a static bundle; a public MCP facade requires an application host." },
  theme: { primary: "#1d4d3a" },
  linking: {
    protocol: "nsdeploy-link/v1",
    exports: [{ network: SHOP_NETWORK, front_man: "front_desk", aliases: [SHOP_NETWORK, "front_desk"], url: SHOP_NETWORK }],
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

write("shop/public/js/origins.js", `// Written by scripts/configure.mjs (${which}). The one other site that may ask for a hold.
export const PARTNER_ORIGINS = [${JSON.stringify(env.desk)}];
`);

// The desk's network names the shop's network by its exact URL.
const deskHoconPath = `desk/public/${DESK_NETWORK}.hocon`;
let deskHocon = readFileSync(new URL(deskHoconPath, root), "utf8");
deskHocon = deskHocon.replace(/"(https?:\/\/[^"]+)\/cobble_chain_holds"/g, `"${env.shop}/${SHOP_NETWORK}"`);
write(deskHoconPath, deskHocon);
const deskQueries = JSON.parse(execFileSync(process.execPath, ["-e", `
  import("${new URL("desk/public/runtime/hocon.js", root).href}").then(async (m) => {
    const fs = await import("node:fs");
    const parsed = (m.parseHocon || m.parse || m.default)(fs.readFileSync("${new URL(deskHoconPath, root).pathname}", "utf8"));
    console.log(JSON.stringify(parsed.metadata.sample_queries));
  });`], { encoding: "utf8" }));

write("desk/public/agent-manifest.json", json({
  brand: "Alder Bend Neighbor Desk",
  networks: [{
    name: DESK_NETWORK,
    front_man: "neighbor_desk",
    hocon: `./${DESK_NETWORK}.network.json`,
    description: "A neighborhood helper on a different site. It can ask Cobble & Chain's own agents about repairs and holds, after you agree.",
    tags: ["agentified-website", "caller-site", "demo-business"],
    sample_queries: deskQueries,
  }],
  llm_router: {
    base_url: `${env.desk}/llm/v1`,
    publisher_funded: true,
    mock: false,
    byok_router: "https://api.otari.ai/api/v1",
  },
  allowed_peers: [env.shop],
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
export const SHOP_ORIGIN = ${JSON.stringify(env.shop)};
export const SHOP_NETWORK_URL = ${JSON.stringify(`${env.shop}/${SHOP_NETWORK}`)};
`);

// A visitor may run their own model on this machine (Ollama, LM Studio), so both pages
// allow loopback routers. Remote routers must be https.
const LOCAL_ROUTERS = "http://localhost:* http://127.0.0.1:*";
write("shop/public/_headers", readFileSync(new URL("shop/public/_headers", root), "utf8")
  .replace(/connect-src 'self'[^;]*;/g, `connect-src 'self' https: ${LOCAL_ROUTERS};`));

// The desk's page policy names the shop: it fetches the shop's agent files and frames its bridge.
write("desk/public/_headers", readFileSync(new URL("desk/public/_headers", root), "utf8")
  .replace(/connect-src 'self'[^;]*;/g, `connect-src 'self' https: ${LOCAL_ROUTERS};`)
  .replace(/frame-src 'self'[^;]*;/g, `frame-src 'self' ${env.shop};`));

for (const [dir, name] of [["shop", SHOP_NETWORK], ["desk", DESK_NETWORK]]) {
  const toml = readFileSync(new URL(`${dir}/wrangler.toml`, root), "utf8")
    .replace(/LLM_ALLOWED_ORIGINS = "[^"]*"/, `LLM_ALLOWED_ORIGINS = "${dir === "shop" ? env.shop : env.desk}"`)
    .replace(/ALLOW_LOOPBACK = "[^"]*"/, `ALLOW_LOOPBACK = "${which === "local" ? "1" : "0"}"`);
  write(`${dir}/wrangler.toml`, toml);
  execFileSync(process.execPath, [
    new URL("vendor/agentify-website/scripts/build_network.mjs", root).pathname,
    new URL(`${dir}/public/${name}.hocon`, root).pathname,
    "--manifest", new URL(`${dir}/public/agent-manifest.json`, root).pathname,
  ], { stdio: "inherit" });
}
console.log(`Configured for ${which}: shop ${env.shop}, desk ${env.desk}`);
