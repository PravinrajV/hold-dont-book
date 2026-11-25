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

## In progress
- Video, writeups, test report. Clean demo rows from D1 after recording.

## Next
- Test report, commit, deploy (Pages + D1 via wrangler, Pages Edit token from op), live smoke,
  video, devpost-writeup.md, youtube-meta.md, final report.
