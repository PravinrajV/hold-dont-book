# Notes on the official runtime

The runtime in `shop/public/runtime/` and `desk/public/runtime/` is the official one from `cognizant-ai-labs/agentic-web` (`skills/agentify-website/runtime`), unchanged. These are behaviors we found and how this project handles them without editing it.

## Widget ids copied into the reply as tags

**What we saw.** With CRUSE on, the live model (`@cf/openai/gpt-oss-120b`) once showed a time picker and wrote `<cruse-1-1/>` on its own line above it. The chat showed that tag as plain text. The picker itself worked.

**Root cause.** When the model calls `render_cruse`, the runtime's receipt (`runner.js`, `dispatchToolCall`) returns `componentIds`, for example `["cruse-1-1"]`. An id like that comes from `normalizePresentation` in `cruse.js`: the invocation name (`cruse-1`) plus the component's position, used when the model gives no id of its own. Nothing tells the model what the ids are for, so it used one as an inline embed tag. The runtime then renders the reply text as Markdown and shows the tag literally. Our own instructions made it more likely: the template's line "Give each component a stable id" put ids front of mind.

**Is it a runtime bug?** Partly. The model invented the tag, but the runtime hands the model ids with no stated use and then prints any id the model echoes. A runtime fix would be to drop references to its own component ids from the final text, or to say in the receipt that ids are never written in replies. We haven't changed the runtime; this note is the report.

**What we changed (our code).**
- `shop/server/llm.js`: the site-funded router removes tags named after a component (`<cruse-…/>`, `<cruse …>…</cruse>`) from reply text before it streams out. This covers every chat on both sites that uses the free default router.
- Both networks' presentation rules now say that widgets show by themselves and a component id or tag must never go in the reply text, and no longer ask for stable ids. That's what protects visitors who bring their own key, since their calls skip our router.
- Tests: `llm.test.mjs` (tag removal in both result shapes, ordinary HTML-like text left alone), `e2e.test.mjs` (a real `render_cruse` picker renders and no id shows in the chat; this test fails if the router fix is removed), `build.test.mjs` (the published instructions carry the rule).

**Left over.** A visitor using their own key and a model that still writes the tag would see it. That needs the runtime change above.

## A second call to the same peer in one turn is skipped

The runtime allows one call per peer per visitor message. When the desk checked times in one call and tried to hold in a second, the second was skipped and the model offered a link instead of the hold window. The desk's instructions now send the whole hold request in one call. This is the runtime working as designed, noted here because it shapes how a calling site must ask.

## Site actions are scoped per network, not per agent

**What we saw.** Live on Nov 26, 2026 (runs 15 and 16), the tool library's front desk was asked for a hold's status. Its instructions said to ask `holds_desk`, and after the first run they said by name never to call `website_check_hold` itself. Both times it called `website_check_hold` directly and gave the right answer (declined, with the reason) in two model calls instead of four.

**Why.** `runner.js` builds each agent's tools from its HOCON `tools` list and then adds every website action the site's catalog offers that network (`ctx.actions.catalog({ network })`, filtered by `websiteToolRefusal`). The filter is per network, so every agent in a network gets the same site actions. In our networks `front_desk` and `holds_desk` both see `website_check_hold`, `website_get_owner_inbox` and `website_decide_hold`, and instructions alone don't stop the front desk from using them.

**What it means here.** Nothing unsafe: the server still checks the owner session for the inbox and decisions, and writes still need the person's confirmation. But the handoff to `holds_desk` is a suggestion, not a guarantee. We don't claim it, and we no longer score it as a pass or fail check in live runs. Forcing it would mean putting the hold actions in a separate network or changing the runtime, and we keep the runtime unchanged.

**A runtime change that would help.** Let a network name which agents may see which site actions, for example an `actions` list on each agent next to `tools`.
