# Conformance checklist

Spec: "Minimum Viable Specification for a Worldwide Agentic Web", Profile 0.3, from `cognizant-ai-labs/agentic-web`. Commit `e4a8727` was live at the start of the Submission Period. The latest commit checked (`5e06955`) differs only in typos. A copy of both is kept next to this repo in `spec-snapshot/`.

## Public artifacts (section 3.3)

| Requirement | Where | Checked by |
| --- | --- | --- |
| `agent-manifest.json` with networks (name, front_man, hocon), router metadata, peer policy | `/agent-manifest.json` on both sites | `build.test.mjs` "manifest has the spec's required fields" |
| Resolved, data-only network JSON | `/cobble_chain_holds.network.json`, `/alder_bend_desk.network.json` | official `build_network.mjs`, no errors or warnings |
| Browser runtime | `/runtime/` (official, unchanged) | e2e runs it in Chrome |
| CORS on public artifacts, nothing else | `_headers` | `build.test.mjs` "hosting headers" |
| HTTPS in production | `*.pages.dev` | live |
| `links.json` for linking | `/links.json` | build |

## Interoperability checks (section 6)

| Check | How it's shown | Test |
| --- | --- | --- |
| The same hold capability on a third origin with only its own config | `https://alder-bend-tool-library.pages.dev`, `docs/REUSE-PROOF.md` | `library.test.mjs`, e2e "library", `npm run prove:reuse -- --live` |
| Two-agent network and manifest from an ordinary HTTPS host | `front_desk` + `holds_desk` on Pages | build, live |
| Pluggable inference (Tenet Three): the site's default router and model; BYOK path too | `/llm/v1` (Workers AI); AI model settings for a visitor key | e2e "two origins ... on the visitor's own key", "site-funded" |
| Internal agent plus a grounded capability through a registered site action | `front_desk` with `holds_desk` as its internal agent (the runtime gives both the site's actions, so live the front desk often reads a status itself; see `docs/RUNTIME-NOTES.md`); `website_find_open_times` reads live D1 state | e2e "a read tool answers from live shop state" |
| After approval, load an exact named network from a second origin and run it in the caller's browser | Desk loads `https://cobble-chain-holds.pages.dev/cobble_chain_holds` after the consent card | e2e "two origins: consent ..." |
| With a user key active, the second site never receives it and can't change the router | Key only seen at the BYOK router; shop `/llm` never called | e2e "two origins ... visitor's own key" |
| Private context absent at the peer unless a field is allowed | `sly_data` never reaches the shop | same test |
| Stop an invalid network, a cycle, an over-budget request and a denied origin with visible errors | runtime errors and trace | e2e "visible error" tests and "cycle" |

## Safety rules

- Writes (`request_hold`, `decide_hold`) are `irreversible`, so the runtime shows the destination and exact arguments and waits for the person. The model doesn't own confirmation.
- A timeout after a write starts is reported as an unknown outcome, saved on the page, and never resent. The visitor can check whether it arrived.
- The server re-checks everything: exact slot and price, overlap (atomic), expiry, origin, owner session, rate limits.
- The agent can ask, but never book. Asked to book, pay, skip the form or skip confirmation, it says it can't and offers a hold. The instructions say so, and the code enforces it: actions take no field outside their schema, and the server refuses a request with a booking, payment or status field (`api.test.mjs`, `model.test.mjs`, e2e "refusal").
- Abuse and races: one open request per person per item, per-address and per-day limits, expiry, and approval as one conditional write that declines the other waiting requests in the same transaction (`api.test.mjs`, `docs/ABUSE-DEMO.md`).
- Consent card before contacting any peer. The desk allows only the shop's exact network URL. The shop's `peer_policy` is closed.
- No keys, passcodes or private instructions in manifests, network files, prompts or traces (`build.test.mjs` hygiene check).
