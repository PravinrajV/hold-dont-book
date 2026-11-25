// Registers a hold site's operations with the agent runtime. agent-manifest.json loads
// this module through "actions.module". Only the names in "actions.agentTools" become
// model tools, called website_<name>. Each action wraps a method the page's own buttons
// use; the business rules live in the site's hold-config.json, js/hold-rules.js and the
// site's server. Names and wording come from the config, so any hold site reuses this file.
import { App } from "./js/app.js";
import { serviceIds, openWeekdays, RULES, CONFIG, WORDS, CODE_EXAMPLE, CODE_LENGTH, CODE_PREFIX } from "./js/hold-rules.js";

class SiteActions {
  static registerActions(actions) {
    actions.register(SiteActions.readStateAction());
    actions.register(SiteActions.findTimesAction());
    actions.register(SiteActions.requestHoldAction());
    actions.register(SiteActions.checkHoldAction());
    actions.register(SiteActions.ownerInboxAction());
    actions.register(SiteActions.decideHoldAction());
  }

  static readStateAction() {
    return {
      name: "get_shop_state",
      description: `Read the site's ${WORDS.itemsNoun} with prices and durations, opening hours, closed dates, hold rules, today's date, contact facts, what it doesn't offer, and this visitor's latest request on this page. Changes nothing. Call it before answering about ${WORDS.itemsNoun}, prices, hours or rules, and again in each turn that needs it.`,
      effect: "read",
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
      execute: () => App.page.getState(),
    };
  }

  static findTimesAction() {
    return {
      name: "find_open_times",
      description: "List open start times for one item: on a weekday, on one date, or the next few open days. The result says today's date, and each day has its weekday. Each time has a slotStart to pass to website_request_hold. Changes nothing. Call it before offering times, and again in the turn you request a hold.",
      effect: "read",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["serviceId"],
        properties: {
          serviceId: { type: "string", enum: serviceIds(), description: "Service id from website_get_shop_state." },
          weekday: { type: "string", enum: openWeekdays(), description: `Optional. For a weekday such as "this Saturday" or "next Wednesday": every open day with that weekday in the next ${RULES.windowDays} days. Prefer this to working out a date yourself.` },
          date: { type: "string", format: "date", description: `Optional exact local date in ${CONFIG.localTimeName}, YYYY-MM-DD, only when the visitor gave a calendar date.` },
        },
      },
      execute: (args) => App.page.findOpenTimes(args),
    };
  }

  static requestHoldAction() {
    return {
      name: "request_hold",
      description: "Ask the owner to hold one exact time and price. It never books, takes payment or skips the visitor's confirmation, and it refuses any argument that asks to. First get the visitor's name and a phone or email, and the item and time they want. In the same turn, call website_find_open_times first and use its slotStart and priceCents. The browser asks the visitor to confirm. Returns the hold code and when the owner answers by, ok false with the site's reason, or an unknown outcome: then tell the visitor to use Check whether it arrived on the page and never call this again for it.",
      effect: "irreversible",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["serviceId", "slotStart", "expectedPriceCents", "name", "contact"],
        properties: {
          serviceId: { type: "string", enum: serviceIds(), description: "Service id." },
          slotStart: { type: "string", minLength: 20, maxLength: 30, description: "The slotStart from website_find_open_times, unchanged." },
          expectedPriceCents: { type: "integer", minimum: 0, maximum: 100000, description: "The priceCents from website_find_open_times." },
          name: { type: "string", minLength: 1, maxLength: 80, description: "The visitor's name." },
          contact: { type: "string", minLength: 5, maxLength: 120, description: "The visitor's phone number or email." },
          note: { type: "string", maxLength: 300, description: WORDS.noteDescription },
        },
      },
      execute: (args) => App.page.requestHold(args, "assistant"),
    };
  }

  static checkHoldAction() {
    return {
      name: "check_hold",
      description: `Look up a hold's status by its code, such as ${CODE_EXAMPLE}: requested, approved with held-until time, declined with reason, or expired. Changes nothing. Shows no personal details.`,
      effect: "read",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["code"],
        properties: { code: { type: "string", minLength: CODE_LENGTH, maxLength: CODE_LENGTH, description: `The hold code, ${CODE_PREFIX}- then six letters or digits.` } },
      },
      execute: (args) => App.page.checkHold(args),
    };
  }

  static ownerInboxAction() {
    return {
      name: "get_owner_inbox",
      description: "Owner only. Read the requests waiting for the owner, with slot, price, answer-by time and a suggested hold-until time, and recent decisions. Refuses unless the owner is signed in on this page. Changes nothing.",
      effect: "read",
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
      execute: () => App.page.ownerInbox(),
    };
  }

  static decideHoldAction() {
    return {
      name: "decide_hold",
      description: "Owner only. Approve or decline one waiting request. In the same turn, call website_get_owner_inbox first. To approve, pass the request's exact slotStart and priceCents and a holdUntil time the owner chose, or the suggested one if they agree. To decline, pass an optional short reason. The browser asks the owner to confirm. Refuses unless the owner is signed in.",
      effect: "irreversible",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["code", "decision"],
        properties: {
          code: { type: "string", minLength: CODE_LENGTH, maxLength: CODE_LENGTH, description: "The request's code." },
          decision: { type: "string", enum: ["approve", "decline"], description: "approve or decline." },
          slotStart: { type: "string", maxLength: 30, description: "Approve only: the request's slotStart, unchanged." },
          priceCents: { type: "integer", minimum: 0, maximum: 100000, description: "Approve only: the request's priceCents, unchanged." },
          holdUntil: { type: "string", maxLength: 30, description: "Approve only: ISO time the hold lasts until." },
          reason: { type: "string", maxLength: 200, description: "Decline only: a short reason the visitor will see." },
        },
      },
      execute: (args) => App.page.decideHold(args),
    };
  }
}

export const registerActions = SiteActions.registerActions;
