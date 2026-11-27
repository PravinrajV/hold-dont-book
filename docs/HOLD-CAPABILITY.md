# The hold capability

`holds/` is a drop-in way for a small business site to let people and their AI agents ask for a hold on one exact time and price, while a person at the business says yes or no. It never books. It's the code behind Cobble & Chain Bike Repair and the Alder Bend Tool Library, and those two sites share it byte for byte (see `docs/REUSE-PROOF.md`).

It's a reusable piece of this project, not a standard or a protocol. It runs on the official agentic web runtime and build script, and follows the spec those come from.

## What a site gets

| Piece | File in `holds/` | What it does |
| --- | --- | --- |
| Rules | `public/js/hold-rules.js` | Open times, slot checks, expiry, status sentences. Reads every value from the site's config. |
| Page object | `public/js/shop-model.js` | What the page's buttons and the agents both call, so a person and an agent follow one set of rules. |
| Page view | `public/js/shop-view.js`, `public/js/app.js` | Item cards, a plain hold form, hold lookup, owner inbox. Works with no assistant at all. |
| Site actions | `public/site-actions.js` | The tools the site's agents get: `get_shop_state`, `find_open_times`, `request_hold`, `check_hold`, `get_owner_inbox`, `decide_hold`. Writes are `irreversible`, so the runtime asks the person first. |
| Confirmation | `public/site.js` | The site's own confirmation dialog, with readable details and the exact call. |
| Partner bridge | `public/bridge/bridge-actions.js`, `public/bridge/hold-window.js` | Reads any agent site may call, and one write, `request_hold_from_partner`, only for the origins the site lists. The visitor types their own name and contact in a window on the business's own origin. |
| Server | `server/api.js`, `server/limits.js`, `functions/api/[[route]].js` | The hold API on Cloudflare Pages Functions and D1. |
| Router | `server/llm.js`, `functions/llm/[[route]].js` | The site's default model router (see "Pluggable inference"). |
| Storage | `server/schema.sql`, `server/migrations/` | Two tables, `holds` and `counters`. There's no bookings table. |
| Config schema | `hold-config.schema.json`, `check-config.mjs` | What a site's `public/hold-config.json` must say, and a checker that refuses a broken one. |

## What it promises

- **It never books, charges or skips the person.** No action, endpoint or status books or takes payment. Statuses are `requested`, `approved`, `declined` and `expired`. A request or action that carries a field such as `book`, `payment`, `skipConfirmation` or `status` is refused with a plain reason, both in the page object and on the server.
- **The person at the business decides.** Approval must repeat the exact slot and price the visitor asked for, with a hold-until time inside the site's limits.
- **A pending request blocks nothing.** Only an approved hold takes the time. With `capacity: "one_resource"` (one bench) a hold blocks every item at that time; with `"per_item"` (a tool library) it blocks only that item.
- **Races can't double-hold.** Approval is one conditional write. In the same D1 batch, which D1 runs as one transaction, every other waiting request for that time is declined with "Someone else's request for this time was approved first." If the batch fails, neither change lands.
- **One person, one open request per item.** The contact is normalized (an email in lower case without a `+tag`, or a phone number's digits), hashed with the site's secret, and the insert only happens if that person has fewer open requests for that item than `limits.activeHoldsPerPersonPerItem`. The check and the insert are one statement.
- **Requests expire.** The owner must answer within `rules.respondHours` and at least `rules.respondBeforeSlotMinutes` before the slot. An approved hold ends at its hold-until time. Expiry is computed on every read and written back.
- **Rate limits.** `limits.holdsPerIpHour` per address, `limits.holdsPerDay` per site, `limits.ownerTriesPerIp15Min` for the owner passcode, and a per-address cap on model calls.
- **Personal data doesn't stay.** Names, contacts, notes and the contact hash are wiped `limits.personalDataDays` after the slot. Public lookups never show them.
- **Unknown outcomes are never resent.** A write that may or may not have reached the server is saved on the page with a "Check whether it arrived" button that only reads.

## The API

All on the site's own origin. Writes from another origin are refused. No CORS on `/api`.

| Method and path | Who | What |
| --- | --- | --- |
| `GET /api/shop` | anyone | Items, hours, closed dates, rules, capacity mode and the approved busy times. No personal data. |
| `POST /api/holds` | the site's own pages | A hold request: `requestId`, `serviceId`, `slotStart`, `expectedPriceCents`, `name`, `contact`, optional `note`, `channel`, optional `callerOrigin`. Nothing else is accepted. |
| `GET /api/holds/:code` | anyone with the code | Public status, no personal data. |
| `GET /api/holds/by-request/:requestId` | the page that sent it | Did a request with an unknown outcome arrive? |
| `POST /api/owner/session` | the owner | Passcode in, an 8-hour signed token out. |
| `GET /api/owner/holds` | signed-in owner | The inbox. |
| `POST /api/owner/holds/:code/decision` | signed-in owner | `approve` with the exact `slotStart`, `priceCents` and a `holdUntil`, or `decline` with an optional reason. The reply says how many other requests were declined. |

## Pluggable inference

The agents don't care who runs the model. Each site publishes a default router at `/llm/v1` (an OpenAI-style chat endpoint in front of Workers AI, `@cf/openai/gpt-oss-120b`) that the site pays for, with an origin allowlist, a per-address limit and a neuron cap over a rolling 24 hours. A visitor can switch to their own key in the runtime's AI model settings; the key stays in their browser and calls go straight to the provider they pick. Spec 0.3 allows both: a default router "operated or funded by the publisher" and optional BYOK (Tenet Three, lines 337 to 349 of the snapshot at `5e06955`).

Several sites can share one cap: bind `LLM_DB` to the database that holds the counters. The three demo sites do this, so 7,000 neurons in any 24 hours covers all of them together. The count is per UTC hour, summed over the current hour and the 24 before it, because Cloudflare's free allocation of 10,000 neurons doesn't reset at a fixed time. If Cloudflare still says the allocation is used up (error 4006), the router says so and skips the model for 15 minutes.

## What it doesn't do

- It doesn't send messages. Visitors check their status with the code.
- It doesn't prove who someone is. The one-request-per-person rule stops one person grabbing every slot by accident or on purpose; someone using many fake contacts still hits the per-address limit.
- It doesn't handle payment or deposits. That's on purpose.

See `docs/ADOPTING.md` to add it to a site.
