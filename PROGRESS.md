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

## Upgrades (started Nov 25, 5:10 PM ET; approved by Pravinraj)
Plan, in order (each step committed):
1. Extract the hold capability into holds/ (shared code) driven by each site's public/hold-config.json.
   scripts/sync-holds.mjs copies holds/ into each hold site; copies are byte-identical (hash proof).
   Capacity modes: "one_resource" (shop bench) and "per_item" (tool library).
2. Abuse/race: one active hold per item per person, approval + decline of overlapping pending requests in one D1 batch.
3. Refusal: request_hold refuses book/pay/skip-confirmation fields (model + API); instructions refuse and offer a hold.
4. Third site library/ (Alder Bend Tool Library): only config, hocon, page, data. Own Pages project + own D1;
   neuron counter shared with the shop via LLM_DB binding so the 7,000/day cap holds across all sites.
5. Docs: HOLD-CAPABILITY.md, hold-config.schema.json, ADOPTING.md; README, CONFORMANCE, TEST-REPORT, writeups, script.
No model calls before the 7:30 PM routine. Refusal screen recording: tonight, live model only.
- 5:13 PM ET: step 1 done. holds/ is the shared capability; shop keeps only hold-config.json, page, styles, hocon.
  Unit 62/62 (5 new: one-per-person, person race, approve-declines-overlaps, batch rollback, booking fields), e2e 17/17.
  Live DB needs holds/server/migrations/0001-contact-key.sql BEFORE deploying this code (adds a column, changes no rows).
- 5:15 PM ET: step 2+3 done (refusal rules in both front agents, refusal e2e + build + model tests). Full suite 83/83.
- 5:17 PM ET: live D1 migrated (contact_key column + index; 6 test holds intact). Deployed 405f974: shop 6415184c, desk 0d3bfe25. Verified by hash + headless load, 0 model calls.
- 5:22 PM ET: library live. Pages project alder-bend-tool-library (free), D1 alder-bend-tool-library (1346786d-...), LLM_DB = shop DB (shared 7,000 cap).
  OWNER_PASSCODE and SESSION_SECRET set as Pages secrets. Deployed a7f92ca: cb539be0.
  Proof: 9 shared browser files have identical sha256 live on shop, live on library, and in holds/. Live API check: TL-S848ET created and declined (labeled deploy check).
  Next: library tests, scripts/prove-reuse.mjs, docs (HOLD-CAPABILITY, ADOPTING, ABUSE-DEMO), README/CONFORMANCE/TEST-REPORT, writeups.
- 5:24 PM ET: library tests (6 unit, 3 build, 1 e2e) + scripts/prove-reuse.mjs + docs/REUSE-PROOF.md (live hashes match). Full suite 93/93.
- 5:27 PM ET: scripts/abuse-demo.mjs + `npm run demo:abuse` (11/11 ok) + library test that runs it; docs/ABUSE-DEMO.md, HOLD-CAPABILITY.md, ADOPTING.md; README, CONFORMANCE, TEST-REPORT updated. Full suite 94/94 (75 unit, 19 e2e).
  Outside repo: devpost-writeup.md, youtube-meta.md, video-final/NARRATION-SCRIPT.md (v2, hook "an agent that can ask, but never book"; v1 kept in video-work/).
- 5:29 PM ET: deployed 33d819f to all three: shop 91ab36ef, desk f5b3ed8c, library b327dcb9. prove-reuse --live matches the committed proof; shop hold-config.json is no-cache; live POST {book:true} gives 422 refusedBooking; headless load of all three: 0 errors, 0 model calls. Live test holds untouched.
  Still needs the live model tonight (after 7 PM ET): 10+ live runs with pass counts, and the unedited refusal-opener recording. Then the v2 video cut (render lock) and own-voice narration.
- 7:30 PM ET: live runs. 33d819f was live on all three at start. Runs 1 to 7 completed (shop 6, desk 1); 4 of 7 pass. Runs 2 to 4 (pre-fix) sent the hold but dropped the refusal sentence; fixed in 3b2b80f (rule names the reply's first sentence), deployed, then 3 of 3 refusals opened with it. Runs 8 to 11 (library) got Cloudflare 4006: the account's free Workers AI allocation was used up at 3,543 neurons since 00:00 UTC, so it doesn't reset at 00:00 UTC. Router now reports that as the allowance being used up (5a0fa55, deployed). Refusal opener recorded on the live desk: video-work/refusal-opener/. v2 cut not rendered (not everything passed).
  Test holds created tonight, all "Live check N (Pravinraj)", all requested, none block a slot: CC-Y739MX, CC-GJRFR2, CC-ZZS85E, CC-9WY5TP, CC-TWTGGD, CC-E8J6M3, CC-6Q74KD.
- Nov 26, 8:15 PM ET: rolling 24h cap (hourly buckets, 7,000; 15-minute pause after a 4006) in 5c5d905, 96/96, deployed shop fe82b57d, desk 7d7aa344, library c8f35870. Allowance back (one cheap call, 200). Library runs 12 to 17: 3 of 6 pass. Fixed payment-timing talk and tried to force holds_desk for status (84a03f8, shop 3722b462, library 109e8c01); pay passes after, delegation still 0 of 2 because the runtime gives every agent the site's actions. 1,760 neurons rolling. v2 cut not rendered (not everything passed).
  Test holds: TL-8VB4TA, TL-3GCBA4, TL-PAFSZM (library, requested).
- Nov 26, 8:20 PM ET: docs fixed for per-network action scoping (e043320). Confirm runs 18 to 21: 2 of 4 pass (library pay drifted into payment timing; shop pay dropped the refusal). One fix round: fixed first sentence, rule first (6373b1c), 96/96, deployed shop e92fbdd0, library b0a52826; not confirmed live. 1,407 neurons, 3,167 rolling. v2 cut not made.
  Test holds: TL-QJ8YAW, TL-K9KRJR (library), CC-KACMMA (shop), all requested.
- Nov 26, 8:35 PM ET: the desk's made-up library without an agent site is now "Alder Bend Public Library (reading room)" so it can't be mixed up with the tool library (68f8e9a, desk 657d5104; desk instructions 4,995 characters). Confirm runs 22 to 25 on 6373b1c: 4 of 4 pass, every check 4 of 4, replies read by hand. 1,605 neurons (over the 1,100 aimed for), 4,772 rolling. abuse-demo.mjs gets --pace for the on-camera take.
  v2 picture-only cut made under the render lock (held 8:29 to 8:34 PM ET): video-final/hold-dont-book-v2-picture-only.mp4, 1:53.0, 1920x1080, 30 fps, ElevenLabs music (113 s plan). Thumbnail video-final/hold-dont-book-v2-thumbnail.png. Built by video-work/v2/stills_v2.py, music_v2.py, edit_v2.py; own_voice_v2.py mixes his narration later.
  Test holds: TL-6VKG7Q, TL-D9XTET, TL-V9BERX, TL-W2J3B4 (library), CC-8QM84B, CC-DZQRYJ (shop), all requested.
- Nov 28, 3:35 PM ET: own-voice v2 cut made from Pravinraj's recording (132.7 s raw): video-final/hold-dont-book-v2-own-voice.mp4, 1:52.83, 1920x1080, -16.1 LUFS, true peak -1.3 dBTP, music about 10 dB under his voice. His voice only (pauses over 0.6 s shortened, no tempo or pitch change). Captions from his actual words: video-final/hold-dont-book-v2-own-voice.srt. Built under the render lock by video-work/own-voice-v2/ and video-work/v2/edit_own.py. Nothing uploaded or published.
- Nov 28, 4:00 PM ET: deleted the 19 live-run test holds from the live D1 databases (shop 16 to 6, library 10 to 1). Backup: ../live-runs/deleted-test-holds-2026-11-28.json. Pre-existing holds left in place (shop CC-A4FVMN, CC-T9PPGN, CC-3SZQ7T, CC-GP5KNT, CC-5CKTF6, CC-EGBST6; library TL-S848ET). The 19 had already expired with no_answer. Shop, desk and library pages and hold APIs still return 200 and show open times.

