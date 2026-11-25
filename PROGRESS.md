# Progress log (Hold, Don't Book)

Times are ET.

## Done (as of Nov 25, 12:40 AM)
- Spec snapshot (e4a8727 at submission start, 5e06955 latest) in ../spec-snapshot.
- Shop site (shop/): page, hold rules, ShopModel, view, site actions, bridge + hold window,
  2-agent network (front_desk, holds_desk), D1 API (shop/server/api.js), Workers AI proxy (shop/server/llm.js).
- Desk site (desk/): page, 1-agent network calling the shop, own proxy.
- scripts/configure.mjs (local|prod), scripts/dev-server.mjs (local Pages stand-in).
- Model chosen: @cf/openai/gpt-oss-120b (~300 neurons per visitor message; good tool use in real trials).
- Tests passing: rules (8), api (16), llm (12), model (7), build (10).
- E2E (tests/e2e.test.mjs): 11+ of 16 passing; owner UI test fixed.

- E2E: 16/16 passing (npm test: 69/69). Fixed CSP for local BYOK routers; configure.mjs no longer touches the sandbox worker CSP.
- Deployed (Nov 25, ~12:45 AM): https://cobble-chain-holds.pages.dev and https://alder-bend-desk.pages.dev
  (Cloudflare Pages, D1, Workers AI binding, cap 7000 neurons/day shared).
- Owner passcode and session secret are Pages secrets, not in this repo.
- Live smoke passed: assistant hold on shop, two-origin hold window from desk, owner approve/decline, lookup.

- Video (Nov 25, ~1:01 AM): video-final/hold-dont-book-demo.mp4, 1:41.3, -14.0 LUFS, George VO draft; thumbnail, SRT,
  picture-only cut, video-work/own_voice.py, NARRATION-SCRIPT.md. Footage recorded live against production.
- Docs: README.md, docs/CONFORMANCE.md, docs/TEST-REPORT.md. Writeups: ../devpost-writeup.md, ../youtube-meta.md, ../devpost-screenshots/.
- Note: the box restarted around 1:07 AM and lost files written after about 1:02 AM (two commits, both writeups). Recreated at 1:27 AM.
- Follow-up (Nov 25, ~1:20 AM): root cause of the stray `<cruse-1-1/>` found (runtime returns componentIds, model echoed one as a tag;
  see docs/RUNTIME-NOTES.md). Fixed in shop/server/llm.js (strip component tags) and both hocons (no ids in replies, no stable-id ask).
  Front desk: clear hold request goes straight to find_open_times + request_hold. Desk: one call carrying the whole hold.
  Neuron counting now uses max(reported, token price, estimate). Tests 74/74 (5 new). Tech card now says 74; picture-only re-rendered;
  NARRATION-SCRIPT.md and SRT say "Seventy-four".

## In progress / blocked
- Redeploy both sites: blocked at the time (no deploy credentials on the box after the restart). Run once they're back:
  `npm run configure:prod && (cd shop && wrangler pages deploy --branch main) && (cd desk && wrangler pages deploy --branch main)`
- 10+ live production runs: waiting on the deploy and on Workers AI headroom. The account used about 7,550 of its 10,000 free
  daily neurons by 1:20 AM ET (day resets 7:00 PM ET). Ten runs need about 4,000 to 6,000.
- The George VO draft still says "Sixty-nine" (needs the ElevenLabs key from op to regenerate line s7).

## Next
- Deploy, live runs (after 7 PM ET), update TEST-REPORT live section, regenerate s7 VO. Public steps need his OK.
