// A local stand-in for Cloudflare Pages: serves a site's public/ folder with the rules in
// its _headers file, and routes /api and /llm to the same handlers the Pages Functions
// use. D1 is node:sqlite (tests/helpers/d1.mjs). Workers AI is whatever object `ai` is:
// tests pass a scripted model, the CLI can pass a REST client for hand checks.
//
//   node scripts/dev-server.mjs shop 8788 [--db .local/shop.sqlite] [--ai rest]
import http from "node:http";
import { readFile, stat } from "node:fs/promises";
import { readFileSync, existsSync, mkdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { TestD1 } from "../tests/helpers/d1.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const TYPES = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8", ".svg": "image/svg+xml",
  ".png": "image/png", ".jpg": "image/jpeg", ".hocon": "text/plain; charset=utf-8", ".txt": "text/plain; charset=utf-8", ".md": "text/plain; charset=utf-8",
};

/** Parse a Pages _headers file into [{pattern, headers}]. */
export function parseHeaders(text) {
  const rules = [];
  let current = null;
  for (const line of text.split("\n")) {
    if (!line.trim() || line.trim().startsWith("#")) continue;
    if (!/^\s/.test(line)) {
      current = { pattern: line.trim(), headers: {} };
      rules.push(current);
    } else if (current) {
      const i = line.indexOf(":");
      current.headers[line.slice(0, i).trim()] = line.slice(i + 1).trim();
    }
  }
  return rules;
}

function matches(pattern, pathname) {
  const re = new RegExp(`^${pattern.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*")}$`);
  return re.test(pathname);
}

export function headersFor(rules, pathname) {
  const out = {};
  for (const rule of rules) {
    if (!matches(rule.pattern, pathname)) continue;
    // Cloudflare Pages joins a header that several matching rules set.
    for (const [k, v] of Object.entries(rule.headers)) out[k] = out[k] ? `${out[k]}, ${v}` : v;
  }
  return out;
}

/**
 * Start one site.
 *
 * :param opts: site (a folder: "shop", "library" or "desk"), port, host, db (a TestD1), ai,
 *   llmDb (a TestD1 for the model counters, as the LLM_DB binding), env (extra vars),
 *   now (a function returning the server's clock, for expiry tests), onLlm (spy).
 * :return: {server, url, db, close()}.
 */
export async function startSite(opts) {
  const site = opts.site;
  const publicDir = path.join(ROOT, site, "public");
  const rules = parseHeaders(readFileSync(path.join(publicDir, "_headers"), "utf8"));
  const db = opts.db || new TestD1();
  // A hold site runs its own copy of holds/server, which reads that site's config. A site
  // without one (the desk) has no /api and runs the shared model router.
  const serverDir = existsSync(path.join(ROOT, site, "server", "api.js")) ? path.join(ROOT, site, "server") : null;
  const handleApi = serverDir ? (await import(pathToFileURL(path.join(serverDir, "api.js")).href)).handleApi : null;
  const { handleLlm } = await import(pathToFileURL(path.join(serverDir || path.join(ROOT, "holds", "server"), "llm.js")).href);
  const env = {
    DB: db,
    ...(opts.llmDb ? { LLM_DB: opts.llmDb } : {}),
    AI: opts.ai,
    OWNER_PASSCODE: "test-passcode-1234",
    SESSION_SECRET: "test-secret-for-local-runs-only-0123456789",
    ALLOW_LOOPBACK: "1",
    LLM_ALLOWED_ORIGINS: "",
    ...(process.env.LLM_MODEL ? { LLM_MODEL: process.env.LLM_MODEL } : {}),
    ...(opts.env || {}),
  };
  const host = opts.host || "127.0.0.1";
  const site_ = { requests: [], intercept: opts.intercept || null };
  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, `http://${req.headers.host}`);
      const chunks0 = [];
      for await (const chunk of req) chunks0.push(chunk);
      const rawBody = Buffer.concat(chunks0);
      site_.requests.push({ method: req.method, path: url.pathname, headers: { ...req.headers }, body: rawBody.toString("utf8") });
      if (site_.intercept) {
        const hit = await site_.intercept({ method: req.method, path: url.pathname, headers: req.headers, body: rawBody.toString("utf8") });
        if (hit) {
          res.writeHead(hit.status || 200, hit.headers || {});
          res.end(hit.body ?? "");
          return;
        }
      }
      if (url.pathname.startsWith("/api/") || url.pathname.startsWith("/llm/")) {
        if (!handleApi && url.pathname.startsWith("/api/")) {
          res.writeHead(404).end();
          return;
        }
        const chunks = rawBody.length ? [rawBody] : [];
        const headers = new Headers();
        for (const [k, v] of Object.entries(req.headers)) headers.set(k, Array.isArray(v) ? v.join(",") : v);
        headers.set("CF-Connecting-IP", opts.clientIp || req.socket.remoteAddress || "local");
        const body = chunks.length && !["GET", "HEAD"].includes(req.method) ? Buffer.concat(chunks) : undefined;
        const request = new Request(url, { method: req.method, headers: headers, body: body });
        const now = opts.now ? opts.now() : new Date();
        if (opts.onRequest) opts.onRequest(request.clone());
        const response = url.pathname.startsWith("/api/") ? await handleApi(request, env, now) : await handleLlm(request, env, now);
        const out = {};
        response.headers.forEach((v, k) => { out[k] = v; });
        res.writeHead(response.status, out);
        res.end(Buffer.from(await response.arrayBuffer()));
        return;
      }
      let pathname = decodeURIComponent(url.pathname);
      if (pathname.endsWith("/")) pathname += "index.html";
      const file = path.join(publicDir, path.normalize(pathname));
      if (!file.startsWith(publicDir) || path.basename(file) === "_headers") {
        res.writeHead(404).end("Not found");
        return;
      }
      const info = await stat(file).catch(() => null);
      if (!info || !info.isFile()) {
        res.writeHead(404, { "Content-Type": "text/plain" }).end("Not found");
        return;
      }
      const data = await readFile(file);
      res.writeHead(200, {
        "Content-Type": TYPES[path.extname(file)] || "application/octet-stream",
        "Cache-Control": "no-store",
        ...headersFor(rules, url.pathname.endsWith("/") ? `${url.pathname}index.html` : url.pathname),
      });
      res.end(req.method === "HEAD" ? undefined : data);
    } catch (error) {
      console.error(error);
      if (!res.headersSent) res.writeHead(500, { "Content-Type": "text/plain" });
      res.end("Server error");
    }
  });
  await new Promise((resolve) => server.listen(opts.port || 0, host, resolve));
  const port = server.address().port;
  return Object.assign(site_, { server, db, env, url: `http://${host}:${port}`, close: () => new Promise((r) => { server.closeAllConnections?.(); server.close(r); }) });
}

/** Workers AI over REST, for hand checks only. Reads the token from the environment. */
export function restAi(accountId, token) {
  return {
    async run(model, input) {
      const r = await fetch(`https://api.cloudflare.com/client/v4/accounts/${accountId}/ai/run/${model}`, {
        method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify(input),
      });
      const body = await r.json();
      if (!body.success) throw new Error(JSON.stringify(body.errors));
      return body.result;
    },
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [site, port] = process.argv.slice(2);
  const args = process.argv.slice(4);
  const dbPath = args.includes("--db") ? args[args.indexOf("--db") + 1] : null;
  if (dbPath) mkdirSync(path.dirname(dbPath), { recursive: true });
  const db = dbPath ? new TestD1(dbPath) : undefined;
  const ai = args.includes("--ai") && args[args.indexOf("--ai") + 1] === "rest"
    ? restAi(process.env.CF_ACCOUNT_ID, process.env.CF_AI_TOKEN) : undefined;
  const host = site === "desk" ? "localhost" : "127.0.0.1";
  // Each hold site's own tables; the model counters can be shared with --llm-db.
  const started = await startSite({ site, port: Number(port), db, ai, host, env: process.env.OWNER_PASSCODE ? { OWNER_PASSCODE: process.env.OWNER_PASSCODE } : {} });
  console.log(`${site} on ${started.url.replace("127.0.0.1", host)}`);
}
