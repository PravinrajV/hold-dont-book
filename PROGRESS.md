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

## Done Nov 25, ~10:05 AM
- Deployed 5a60433 to production on both Pages projects: shop 4fe8d529 (https://4fe8d529.cobble-chain-holds.pages.dev),
  desk 107dd928 (https://107dd928.alder-bend-desk.pages.dev); wrangler lists both as Production, branch main, source 5a60433.
- Verified without model calls: live network JSON on both sites is byte-identical to the repo and carries the new rules;
  the Functions bundle built from the clean 5a60433 tree contains the tag stripping; /llm still refuses foreign origins (403).
- George VO line s7 regenerated ("Seventy-four", sped 4% so it ends 0.7 s before the closing line); demo re-rendered under
  /workspace/shared-render.lock: 1:41.3, -13.9 LUFS, -1.7 dBTP. SRT regenerated. Speech-to-text confirms "74 tests".

## Waiting
- 10+ live production runs after the Workers AI free allowance resets at 7:00 PM ET.

## Next
- Live runs (after 7 PM ET), then update TEST-REPORT's live section. Public steps need his OK.
