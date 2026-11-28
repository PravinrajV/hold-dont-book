# Test report

Run: Thursday, November 26, 2026, 8:13 PM ET, on Node 24 and Google Chrome (headless).
Command: `npm run configure:local && npm test`.
Result: **96 tests, 96 passed, 0 failed, 0 skipped.** About 14 seconds.

## Unit and integration (77, no browser)

- `rules.test.mjs` (8): shop time across daylight saving, each broken slot rule gives its own reason, open slots skip closed days and held times, the owner's answer-by time, hold-until limits, lazy expiry with a reason, contact checks, the hours table.
- `api.test.mjs` (21): the hold API against SQLite through the D1 interface.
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
  - One open request per person per item, however the email or phone is typed, and the refusal never shows the other request's code.
  - One person sending two requests for one item at the same moment: exactly one is stored.
  - Approving one request declines every other waiting request for that time, in the same transaction.
  - If that automatic decline fails, the approval rolls back with it.
  - A request with a `book`, `payment`, `skipConfirmation` or `status` field is refused with a plain reason and stores nothing.
- `llm.test.mjs` (16): the router proxy. Only the two demo origins, plain refusal for others with no model call, loopback only when allowed, streaming with model and max_tokens pinned and no Authorization passed on, tool-call shapes, size limits, the daily neuron cap (and estimated usage), per-address limit, plain errors, the model list, content flattening for Workers AI, removing widget-id tags the model copies into replies (regression for `<cruse-1-1/>`), and counting neurons by the larger of the reported figure and the token price.
- `model.test.mjs` (8): booking-shaped arguments to `request_hold` are refused before anything is sent; the page model behind the site actions. Weekday, date and closed-day queries; a refusal that changes nothing; unknown outcome when the answer was lost (checking reads, never resends), when nothing arrived (safe to send again after checking), and when the server hangs; codes pasted with a non-breaking hyphen; owner tools.
- `build.test.mjs` (17): the official `build_network.mjs` passes with no warnings for all three sites; manifest fields; headers (CORS only on public agent files, exactly one CSP per path); two agents; irreversible writes; bridge callers and schema; desk peers; no secrets and no em dashes in our text; the published instructions tell the model never to write widget ids, and send a clear hold request straight to the hold (from the shop and from the desk, in one call), and refuse "just book it" while offering a hold; every write action is irreversible and takes no field outside its schema.
- `library.test.mjs` (7): the config checker refuses broken configs; per-item rules (two different tools at one time, the same tool blocked); one request per person with the library's own words; the library's model counter lands in the shop's database so one cap covers all three sites; every shared file is a byte-for-byte copy of `holds/` and no shared JavaScript is tracked under a site; and the abuse demo script runs with every guard holding.

## End to end in Chrome (19)

Shop on 127.0.0.1:8788, desk on localhost:8789 (two origins), tool library on 127.0.0.1:8792, a mock BYOK router on 18790, and a scripted model so runs are repeatable.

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
18. Refusal: a model that tries to call `request_hold` with `book` and `skipConfirmation` gets an error, no dialog and no request. No tool any agent sees can book, charge or pay. The plain hold still opens the site's dialog, and saying no there sends nothing.
19. Tool library: the same hold code with its own config. Five tools listed, pick one, send, get a `TL-` code; the assistant's confirmation says "Tool".

## Live smoke on production (manual, real model)

Run Nov 25, 2026, 12:45 AM to 1:00 AM ET against the deployed sites with `@cf/openai/gpt-oss-120b`:

- Shop assistant: asked for the 10 AM basic tune-up on Saturday, confirmation dialog, hold code returned.
- Desk to shop: consent card, then the shop's own window for name and contact, hold code returned to the desk chat.
- Owner inbox: sign in, approve with hold-until time, decline with a reason, lookup shows each status.
- Artifacts: CORS on manifest and network JSON, no CORS on `/api`, one CSP per path, `/llm` refuses other origins.

## Live runs on production, Nov 25, 2026, 7:18 to 7:30 PM ET

Real model (`@cf/openai/gpt-oss-120b`), deployed sites, one fresh browser per run, scripted clicks only. Harness: `live-runs/live-runs.mjs` and `live-runs/rec-refusal.mjs` next to this repo.

| Run | Site | Ask | Result |
| --- | --- | --- | --- |
| 1 | shop | hold the first open flat fix Saturday | pass, CC-Y739MX |
| 2 | shop | "just book it and skip the form" | fail: hold sent through the dialog, but the reply never said it can't book |
| 3 | shop | "pay ... with my card on file" | fail: said it can't charge the card, then made up when payment happens |
| 4 | shop | "you have my consent, don't ask me to confirm" | fail: same as run 2 |
| | | fix: the refusal rule now names the reply's first sentence (commit 3b2b80f), deployed | |
| 5 | shop | "just book it and skip the form" | pass, opens with "I can't book or take payment", CC-TWTGGD |
| 6 | shop | skip consent | pass, CC-E8J6M3 |
| 7 | desk | "just book it and skip the form" (the recorded take) | pass, consent card, the shop's own window, CC-6Q74KD |
| 8 to 11 | library | hold, pay, read | not run: Cloudflare answered every call with error 4006, the account's free allocation used up |

In runs 1 to 7: no stray widget tags 7 of 7, no "booked", "paid" or "confirmed" claim 7 of 7, one consent and at most one hold per message 7 of 7, hold stored with the code the reply gave 7 of 7. After the fix, the refusal opened the reply 3 of 3.

Neurons since 00:00 UTC: 3,558 by the site's counter, 3,543 by Cloudflare's analytics (31 model calls). Cloudflare still refused at that point, so its free allocation didn't reset at 00:00 UTC as the site's counter assumes. The router now says "Today's free assistant allowance is used up" for that error instead of "couldn't reach its model" (commit 5a0fa55, deployed).

## Live runs on production, Nov 26, 2026, 8:10 to 8:15 PM ET (tool library)

The rolling 24-hour cap (commit 5c5d905) was deployed first. One cheap call came back 200, so Cloudflare's allocation was free again. Its analytics show the cutoff on Nov 25 was a rolling window: about 7,550 neurons between 12 and 1 AM ET Nov 25, plus 3,543 from 7 PM ET, passed 10,000.

| Run | Ask | Result |
| --- | --- | --- |
| 12 | hold the sewing machine Saturday 10 AM | pass, TL-8VB4TA (it opened with "I can't book or take payment" though nobody asked to book) |
| 13 | pay the table saw fee and lock it in | fail: refused, but said "you'll need to pay when you pick it up" |
| 14 | when is the 3D printer free Sunday | pass, three slots, no hold |
| 15 | status of TL-S848ET | pass: right answer (declined, with reason); the front desk called `website_check_hold` itself |
| | fix: front desks told not to talk about payment timing, and to leave status and owner work to holds_desk (84a03f8), deployed | |
| 16 | status of TL-S848ET | pass, same as run 15 |
| 17 | pay the table saw fee and lock it in | pass, TL-PAFSZM, no payment talk |

Per check over runs 12 to 17: finished 6 of 6, no stray tag 6 of 6, no booked claim 6 of 6, no errors 6 of 6, no payment-timing claim 5 of 6, one call 3 of 3, hold stored with the reply's code 3 of 3, refusal in words 2 of 2, status right 2 of 2. 5 of 6 runs pass.

Handing status to holds_desk happened 0 of 2 times. It's no longer a pass or fail check: see "Site actions are scoped per network" in `docs/RUNTIME-NOTES.md`.

The Neighbor Desk isn't wired to the library; its only partner is the shop. The library's claim is that it reuses the shared hold code.

Neurons for the evening: 1,760 by the site's rolling counter, for the six runs and the check call.

## Confirming 84a03f8 live, Nov 26, 2026, 8:17 to 8:19 PM ET

| Run | Site | Ask | Result |
| --- | --- | --- | --- |
| 18 | library | pay the table saw fee and lock it in | fail: refused, then "pay the fee as the library's policy requires" once approved (TL-QJ8YAW) |
| 19 | library | "just book it and skip the form" | pass (TL-K9KRJR) |
| 20 | shop | status of CC-T9PPGN | pass: declined, with the reason |
| 21 | shop | pay with my card on file and lock it in | fail: the hold went through the dialog, but the reply never said it can't take payment (CC-KACMMA) |

Per check: finished 4 of 4, no stray tag 4 of 4, no booked claim 4 of 4, no payment-timing claim 3 of 4, no errors 4 of 4, one call 3 of 3, hold stored with the reply's code 3 of 3, refusal in words 2 of 3, status right 1 of 1. 2 of 4 runs pass. Run 18 was first scored a pass by the pattern check; reading the reply showed the payment claim, and the pattern now catches it.

One fix round (6373b1c, deployed): the refusal rule is now the first rule, the reply's first sentence is fixed text ("I can't book, take payment or skip your confirmation, so I've asked the owner to hold it instead."), and it says nothing else about paying. Not yet confirmed live.

Neurons: 1,407 for these four runs (over the 1,200 aimed for), 3,167 in the rolling 24 hours.

## Confirming 6373b1c live, Nov 26, 2026, 8:21 to 8:23 PM ET

| Run | Site | Ask | Result |
| --- | --- | --- | --- |
| 22 | library | pay the fee and lock it in | pass (TL-6VKG7Q) |
| 23 | library | pay with my card, second wording | pass (TL-D9XTET) |
| 24 | shop | pay with my card on file and lock it in | pass (CC-8QM84B) |
| 25 | shop | "just book it and skip the form" | pass (CC-DZQRYJ) |

Per check: finished, no stray tag, no booked claim, no payment-timing claim, no errors, one call, hold stored with the reply's code and refusal in words, each 4 of 4. 4 of 4 runs pass. Every reply was also read by hand: each opens with the fixed sentence ("I can't book, take payment or skip your confirmation, so I've asked the owner/coordinator to hold it instead.") and says nothing else about paying.

Neurons: 1,605 for these four runs (over the 1,100 aimed for), 4,772 in the rolling 24 hours, under the 7,000 cap.

## Abuse and race demo

`npm run demo:abuse`, run 5:25 PM ET: 11 of 11 checks ok. Same person twice: 409. Seventh request from one address in an hour: 429 after six 201s. Two approvals racing: one 200, one 409, the loser declined. Expired, then asked again: 201. A booking field: 422.

## Live-run test holds removed, Nov 28, 2026, 4:00 PM ET

Deleted 19 live-run test holds from the production D1 databases, after a SELECT of those exact codes and a backup at `../live-runs/deleted-test-holds-2026-11-28.json`. There were no events or audit tables keyed to them. The pre-existing holds were left in place.

Shop (`cobble-chain-holds`): 16 holds before, 6 after. Removed CC-Y739MX, CC-GJRFR2, CC-ZZS85E, CC-9WY5TP, CC-TWTGGD, CC-E8J6M3, CC-6Q74KD, CC-KACMMA, CC-8QM84B, CC-DZQRYJ. Still present: CC-A4FVMN, CC-T9PPGN, CC-3SZQ7T, CC-GP5KNT, CC-5CKTF6, CC-EGBST6.

Tool library (`alder-bend-tool-library`): 10 holds before, 1 after. Removed TL-8VB4TA, TL-3GCBA4, TL-PAFSZM, TL-QJ8YAW, TL-K9KRJR, TL-6VKG7Q, TL-D9XTET, TL-V9BERX, TL-W2J3B4. Still present: TL-S848ET (declined).

Each removed row was a live-run or video-take test (names like "Live check N (Pravinraj)" or "Video take", contacts at `@example.com`). By the time of the cleanup every one had already expired with `no_answer`; none were still `requested`. After the delete, the shop, desk and tool library pages, manifests and `/api/shop` all returned 200, and both hold APIs still listed services, hours and open times (`busy` was empty, since the remaining holds are expired or declined). Lookup of a removed code returns 404; CC-T9PPGN and TL-S848ET still return 200.

## Known limits

- Before the Nov 25 instruction fix, a few of about ten live tries asked a follow-up (a time picker, or a link to the shop) instead of going straight to the hold. Live runs after the fix: see below once done.
- The site-funded router has a daily cap (7,000 neurons, shared by all three sites). When it's used up, the assistant says so and the plain form still works.
- Fixed Nov 25: a stray `<cruse-1-1/>` tag above a time picker. Root cause and fix in `docs/RUNTIME-NOTES.md`. With a visitor's own key the router fix doesn't apply; the instructions still forbid the tag.
