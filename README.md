# Hold, Don't Book

An open agentic website for a small local business that lets people and AI agents ask for a time and price **hold**. The owner approves the exact slot, price and hold time, or declines. The site never books anything.

Built by Pravinraj Vincent, independent developer, for the Open Agentic Web Challenge. Apache-2.0.

**Demo business.** Cobble & Chain Bike Repair and the town of Alder Bend are made up. Hold requests are real records in a demo database and the owner inbox is real, but nobody will fix your bike.

- Shop site: https://cobble-chain-holds.pages.dev
- Second origin (Neighbor Desk): https://alder-bend-desk.pages.dev
- Shop manifest: https://cobble-chain-holds.pages.dev/agent-manifest.json
- Shop network: https://cobble-chain-holds.pages.dev/cobble_chain_holds.network.json
- Desk manifest: https://alder-bend-desk.pages.dev/agent-manifest.json

## Why

Agents that book for people will over-commit small shops. A one-bench repair shop can't take a confirmed booking from a bot that guessed the wrong day or price. This site lets any agent find open times and ask, but the person who runs the bench has the last word. A pending request blocks nothing. Only an approved hold takes the time.

## What's in it

| Part | What it does |
| --- | --- |
| `shop/public/` | The shop site: services and prices, hours, a plain hold form, hold lookup, owner inbox, and the in-page assistant. |
| `shop/public/cobble_chain_holds.hocon` | The two-agent network source: `front_desk` (front man) and `holds_desk`. |
| `shop/public/cobble_chain_holds.network.json` | Resolved network JSON, built by the official `build_network.mjs`. |
| `shop/public/site-actions.js` | Site actions the agents call: `get_shop_state`, `find_open_times`, `request_hold`, `check_hold`, `get_owner_inbox`, `decide_hold`. Writes are `irreversible` so the runtime confirms them. |
| `shop/public/bridge/` | What the shop shares with other origins: reads for anyone, the hold write only for the desk and only inside the shop's own window. |
| `shop/public/runtime/` | The official browser runtime from `cognizant-ai-labs/agentic-web` (`skills/agentify-website/runtime`), copied unchanged. |
| `shop/server/api.js` | Hold API on Cloudflare Pages Functions and D1. Idempotent requests, exact-match approval, atomic overlap check, expiry, rate limits, personal data wiped 7 days after the slot. |
| `shop/server/llm.js` | The site's published router: an OpenAI-style `/llm/v1/chat/completions` proxy to Workers AI (`@cf/openai/gpt-oss-120b`), with a daily neuron cap and an origin allowlist. |
| `desk/public/` | Alder Bend Neighbor Desk, a second site on another origin with a one-agent network whose only partner is the shop's network. |
| `scripts/configure.mjs` | Writes local or production URLs into the manifests, hocon and headers, then runs the official build. |
| `scripts/dev-server.mjs` | Local stand-in for Pages (static files, `_headers`, `/api`, `/llm`) on SQLite. |
| `tests/` | 74 tests: rules, API, router, page model, build and conformance checks, and 17 end-to-end runs in Chrome. |
| `vendor/agentify-website/` | The official skill (build script and runtime) this repo builds with. |

## Hold rules

- Times start every 30 minutes, at least 2 hours ahead and up to 14 days out.
- The owner answers within 24 hours, and at least an hour before the slot. No answer means the request expires.
- An approved hold lasts 30 minutes to 72 hours, set by the owner.
- Statuses are `requested`, `approved`, `declined` and `expired`. There is no `booked` status.

## Where data goes

- Chat text and tool results go to the site's router (`/llm/v1`, Workers AI). If a visitor adds their own key in AI model settings, calls go to that provider instead and the key stays in the browser.
- On the shop page, a visitor may type their name and contact into the chat. Those go to the model and, after confirmation, to the shop's database.
- From the desk, the visitor types name and contact into the shop's own window. The desk and its model never see them. The desk's private context is not passed to the shop.
- Server logs hold the model name, neuron count and message count. No message content.
- The owner passcode and session secret are Pages secrets. Nothing secret is in the manifests, network files, prompts or this repo.

## Run it locally

Needs Node 22 or later (for `node:sqlite`) and Google Chrome for the end-to-end tests.

```sh
npm install
npm run configure:local      # local URLs, loopback routers allowed
npm test                     # all 74 tests (npm run test:unit for the 57 without a browser)
npm run dev:shop             # shop on http://127.0.0.1:8788
npm run dev:desk             # desk on http://localhost:8789
npm run configure:prod       # put production URLs back before deploying
```

The end-to-end tests use a scripted model, not a live one, so they are repeatable and free.

## Deploy

Two Cloudflare Pages projects (`cobble-chain-holds`, `alder-bend-desk`) with Functions, one D1 database (`shop/server/schema.sql`) and the Workers AI binding. Set `OWNER_PASSCODE` and `SESSION_SECRET` as Pages secrets on the shop. See `shop/wrangler.toml` and `desk/wrangler.toml`.

```sh
npm run configure:prod
(cd shop && npx wrangler pages deploy)   # uses shop/wrangler.toml and shop/functions
(cd desk && npx wrangler pages deploy)
```

## Docs

- `docs/CONFORMANCE.md`: how each part of the spec is met, with where to see it.
- `docs/TEST-REPORT.md`: what the tests cover and the latest results.
- `docs/RUNTIME-NOTES.md`: runtime behaviors we found (widget ids copied into replies, one call per peer) and how we handle them.
