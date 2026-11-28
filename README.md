# Hold, Don't Book

An agent that can ask, but never book.

Open agentic websites for small local businesses that let people and AI agents ask for a time and price **hold**. The owner approves the exact slot, price and hold time, or declines. Nothing on these sites books anything, and the agent says so when asked to "just book it".

Built by Pravinraj Vincent, independent developer, for the Open Agentic Web Challenge. Apache-2.0.

**Demo businesses.** Cobble & Chain Bike Repair, the Alder Bend Tool Library and the town of Alder Bend are made up. Hold requests are real records in demo databases and the owner inboxes are real, but nobody will fix your bike or lend you a table saw.

- Shop site: https://cobble-chain-holds.pages.dev
- Second origin (Neighbor Desk): https://alder-bend-desk.pages.dev
- Shop manifest: https://cobble-chain-holds.pages.dev/agent-manifest.json
- Shop network: https://cobble-chain-holds.pages.dev/cobble_chain_holds.network.json
- Desk manifest: https://alder-bend-desk.pages.dev/agent-manifest.json
- Third site (Alder Bend Tool Library, same hold code, its own config): https://alder-bend-tool-library.pages.dev
- Demo video: the public YouTube link will be posted here (under two minutes).

## Why

Agents that book for people will over-commit small shops. A one-bench repair shop can't take a confirmed booking from a bot that guessed the wrong day or price. This site lets any agent find open times and ask, but the person who runs the bench has the last word. A pending request blocks nothing. Only an approved hold takes the time.

The hold code lives in `holds/` and isn't tied to the bike shop. The tool library runs the same files, byte for byte, with only its own config, instructions and page (`docs/HOLD-CAPABILITY.md`, `docs/ADOPTING.md`, `docs/REUSE-PROOF.md`).

## What's in it

| Part | What it does |
| --- | --- |
| `holds/` | The shared hold capability: rules, page model and view, site actions, partner bridge, hold API, router, schema, config schema and checker. Written once and copied into each hold site by `scripts/sync-holds.mjs` (the copies are git-ignored and tests fail if one drifts). |
| `holds/public/site-actions.js` | Site actions the agents call: `get_shop_state`, `find_open_times`, `request_hold`, `check_hold`, `get_owner_inbox`, `decide_hold`. Writes are `irreversible` so the runtime confirms them, and no action takes a field outside its schema. |
| `holds/server/api.js` | Hold API on Cloudflare Pages Functions and D1. Idempotent requests, exact-match approval, an approval that declines every other waiting request for that time in the same transaction, one open request per person per item, expiry, rate limits, personal data wiped 7 days after the slot, and a plain refusal for any field that tries to book or pay. |
| `holds/server/llm.js` | The site's published router: an OpenAI-style `/llm/v1/chat/completions` proxy to Workers AI (`@cf/openai/gpt-oss-120b`), with a neuron cap over a rolling 24 hours (7,000, under Cloudflare's 10,000) shared by all three sites and an origin allowlist. |
| `shop/public/` | Cobble & Chain: `hold-config.json` (one bench, so a hold blocks every service at that time), the two-agent network (`front_desk` front man and `holds_desk`, which both get the site's actions from the runtime), page and styles. |
| `shop/public/bridge/` | What the shop shares with other origins: reads for anyone, the hold write only for the desk and only inside the shop's own window. |
| `shop/public/runtime/` | The official browser runtime from `cognizant-ai-labs/agentic-web` (`skills/agentify-website/runtime`), copied unchanged. |
| `library/public/` | Alder Bend Tool Library: its own `hold-config.json` (each tool held on its own), network instructions, page and styles. Nothing else. |
| `desk/public/` | Alder Bend Neighbor Desk, a second site on another origin with a one-agent network whose only partner is the shop's network. |
| `scripts/` | `configure.mjs` (local or production URLs, manifests, headers, then the official build for every hold site), `sync-holds.mjs`, `dev-server.mjs` (local Pages stand-in on SQLite), `prove-reuse.mjs`, `abuse-demo.mjs`. |
| `tests/` | 96 tests: rules, API, router, page model, build and conformance checks, the tool library, and 19 end-to-end runs in Chrome. |
| `vendor/agentify-website/` | The official skill (build script and runtime) this repo builds with. |

## Hold rules

These are the shop's values. Each site sets its own in `hold-config.json`.

- Times start every 30 minutes, at least 2 hours ahead and up to 14 days out.
- The owner answers within 24 hours, and at least an hour before the slot. No answer means the request expires.
- An approved hold lasts 30 minutes to 72 hours, set by the owner.
- One open request per person per item. A second one is refused without showing the first one's code.
- When the owner approves one request, other waiting requests for that time are declined at once, in the same transaction.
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
npm test                     # all 96 tests (npm run test:unit for the 77 without a browser)
npm run dev:shop             # shop on http://127.0.0.1:8788
npm run dev:desk             # desk on http://localhost:8789
node scripts/dev-server.mjs library 8792   # tool library
npm run demo:abuse           # the abuse and race demo (docs/ABUSE-DEMO.md)
npm run configure:prod       # put production URLs back before deploying
```

The end-to-end tests use a scripted model, not a live one, so they are repeatable and free.

## Deploy

Three Cloudflare Pages projects (`cobble-chain-holds`, `alder-bend-desk`, `alder-bend-tool-library`) with Functions, two D1 databases (schema in `holds/server/schema.sql`, plus `holds/server/migrations/` for an older database) and the Workers AI binding. Set `OWNER_PASSCODE` and `SESSION_SECRET` as Pages secrets on the shop and the library. See each folder's `wrangler.toml`.

```sh
npm run configure:prod
(cd shop && npx wrangler pages deploy)   # uses shop/wrangler.toml and shop/functions
(cd desk && npx wrangler pages deploy)
(cd library && npx wrangler pages deploy)
```

## Docs

- `docs/HOLD-CAPABILITY.md`: what the shared hold code does and promises, its API, and pluggable inference.
- `docs/ADOPTING.md`: adding holds to a new site.
- `docs/REUSE-PROOF.md`: the tool library commit touched only `library/`, and every shared file hashes the same in every copy, and the public ones match live.
- `docs/ABUSE-DEMO.md`: the on-camera abuse and race demo.
- `docs/CONFORMANCE.md`: how each part of the spec is met, with where to see it.
- `docs/TEST-REPORT.md`: what the tests cover and the latest results.
- `docs/RUNTIME-NOTES.md`: runtime behaviors we found (widget ids copied into replies, one call per peer, site actions scoped per network rather than per agent) and how we handle them.
