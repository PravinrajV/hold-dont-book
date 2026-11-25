# Test report

Run: Wednesday, November 25, 2026, about 1:22 AM ET, on Node 24 and Google Chrome (headless).
Command: `npm run configure:local && npm test`.
Result: **74 tests, 74 passed, 0 failed, 0 skipped.** About 12 seconds.

## Unit and integration (57, no browser)

- `rules.test.mjs` (8): shop time across daylight saving, each broken slot rule gives its own reason, open slots skip closed days and held times, the owner's answer-by time, hold-until limits, lazy expiry with a reason, contact checks, the hours table.
- `api.test.mjs` (16): the hold API against SQLite through the D1 interface.
  - Valid request stored as `requested` with a code and respond-by time.
  - A pending request blocks nothing; only an approved hold does.
  - Same request id is idempotent.
  - Refusals name the field and store nothing.
  - Writes from another origin refused; reads need no origin.
  - Plain 404s for unknown codes and paths.
  - Owner sign-in: wrong passcode, rate limit, expired and forged tokens.
  - Approve only the exact slot and price; then the time is held for others.
  - Decline with a reason the visitor sees.
  - Expired: unanswered requests and ended holds both expire and can't be decided.
  - Two approvals for overlapping times: only one wins, including an injected race after the checks passed.
  - Rate limit of 8 requests per address per hour.
  - Personal details wiped 7 days after the slot.
  - A database failure is a 500 that says to check before retrying.
- `llm.test.mjs` (14): the router proxy. Only the two demo origins, plain refusal for others with no model call, loopback only when allowed, streaming with model and max_tokens pinned and no Authorization passed on, tool-call shapes, size limits, the daily neuron cap (and estimated usage), per-address limit, plain errors, the model list, content flattening for Workers AI, removing widget-id tags the model copies into replies (regression for `<cruse-1-1/>`), and counting neurons by the larger of the reported figure and the token price.
- `model.test.mjs` (7): the page model behind the site actions. Weekday, date and closed-day queries; a refusal that changes nothing; unknown outcome when the answer was lost (checking reads, never resends), when nothing arrived (safe to send again after checking), and when the server hangs; codes pasted with a non-breaking hyphen; owner tools.
- `build.test.mjs` (12): the official `build_network.mjs` passes with no warnings for both sites; manifest fields; headers (CORS only on public agent files, exactly one CSP per path); two agents; irreversible writes; bridge callers and schema; desk peers; no secrets and no em dashes in our text; the published instructions tell the model never to write widget ids, and send a clear hold request straight to the hold (from the shop and from the desk, in one call).

## End to end in Chrome (17)

Shop on 127.0.0.1:8788, desk on localhost:8789 (two origins), a mock BYOK router on 18790, and a scripted model so runs are repeatable.

1. The page works without the assistant: pick, send, see the code.
2. A read tool answers from live shop state.
3. A time picker from `render_cruse` renders as a widget, and its id never shows as text (fails if the router fix is removed).
4. `request_hold` opens the site's confirmation; confirming stores it.
5. Declining the confirmation sends nothing and reports cancelled.
6. A refused request never opens the dialog.
7. Unknown outcome: reported once, never retried, checkable.
8. `decide_hold` refused for anyone but the signed-in owner.
9. Owner UI: sign in, approve with a hold-until time, decline another.
10. Owner through the assistant: confirmation shows the exact slot and price.
11. Two origins on the visitor's own key: consent first, shop reads, the shop's hold window, the key only at the BYOK router, no key or private context at the shop, shop router unused.
12. Declining the consent card contacts nothing.
13. Site-funded: the peer runs on the desk's router, with no page-only tools.
14. Over budget: a second call to the same peer is skipped with a visible message.
15. A peer origin missing from `allowed_peers` is refused.
16. An invalid peer network is reported and nothing runs.
17. Cycle: a hop back to the calling network is cut and shown in the downloaded trace.

## Live smoke on production (manual, real model)

Run Nov 25, 2026, 12:45 AM to 1:00 AM ET against the deployed sites with `@cf/openai/gpt-oss-120b`:

- Shop assistant: asked for the 10 AM basic tune-up on Saturday, confirmation dialog, hold code returned.
- Desk to shop: consent card, then the shop's own window for name and contact, hold code returned to the desk chat.
- Owner inbox: sign in, approve with hold-until time, decline with a reason, lookup shows each status.
- Artifacts: CORS on manifest and network JSON, no CORS on `/api`, one CSP per path, `/llm` refuses other origins.

## Known limits

- Before the Nov 25 instruction fix, a few of about ten live tries asked a follow-up (a time picker, or a link to the shop) instead of going straight to the hold. Live runs after the fix: see below once done.
- The site-funded router has a daily cap (7,000 neurons, shared by both sites). When it's used up, the assistant says so and the plain form still works.
- Fixed Nov 25: a stray `<cruse-1-1/>` tag above a time picker. Root cause and fix in `docs/RUNTIME-NOTES.md`. With a visitor's own key the router fix doesn't apply; the instructions still forbid the tag.
