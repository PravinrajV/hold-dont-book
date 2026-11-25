// The desk's one action: its own page facts, with the link to each place's site.
import { PLACES, DESK_FACTS } from "./js/desk-data.js";

class SiteActions {
  static registerActions(actions) {
    actions.register({
      name: "get_desk_facts",
      description: "Read this desk's page facts: the local places it lists, which ones have their own agent site, and each place's link. Changes nothing. Call it before naming a place or giving a link.",
      effect: "read",
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
      execute: () => ({ places: PLACES, about: DESK_FACTS.about, howItAsks: DESK_FACTS.howItAsks }),
    });
  }
}

export const registerActions = SiteActions.registerActions;
