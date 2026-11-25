// The actions Cobble & Chain shares with other agent sites, through its action bridge.
// A caller's runtime loads bridge/action-bridge.html in a hidden frame on this origin, and
// that page loads this module. The reads use a fresh shop object against this shop's own
// server. The one write opens a window on this site, where the visitor types their own
// details and confirms: the calling site's agents never see them.
import { ShopModel } from "../js/shop-model.js";
import { serviceIds } from "../js/hold-rules.js";
import { HoldWindow } from "./hold-window.js";

class BridgeActions {
  /** Public facts the page already shows, so any agent site may read them. */
  static READ_CALLERS = ["*"];

  static registerActions(actions) {
    actions.register(BridgeActions.readStateAction());
    actions.register(BridgeActions.findTimesAction());
    actions.register(BridgeActions.checkHoldAction());
    actions.register(HoldWindow.definition());
  }

  static model() {
    return new ShopModel();
  }

  static readStateAction() {
    return {
      name: "get_shop_state",
      description: "Read the shop's services with prices and durations, opening hours, closed dates, hold rules, today's date, and contact facts. Changes nothing. Call it before answering about services, prices, hours or rules.",
      effect: "read",
      availability: "bridge",
      callerOrigins: BridgeActions.READ_CALLERS,
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
      execute: async () => {
        const state = await BridgeActions.model().getState();
        // A fresh frame has no visitor of its own: drop the per-visitor fields.
        delete state.yourLatestRequest;
        delete state.unknownRequest;
        delete state.ownerSignedIn;
        return state;
      },
    };
  }

  static findTimesAction() {
    return {
      name: "find_open_times",
      description: "List open start times for one service: on a weekday, on one date, or the next few open days. The result says today's date, and each day has its weekday. Each time has a slotStart and the service's priceCents. Changes nothing. Call it before offering times.",
      effect: "read",
      availability: "bridge",
      callerOrigins: BridgeActions.READ_CALLERS,
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["serviceId"],
        properties: {
          serviceId: { type: "string", enum: serviceIds(), description: "Service id from website_get_shop_state." },
          weekday: { type: "string", enum: ["tuesday", "wednesday", "thursday", "friday", "saturday"], description: "Optional. For a weekday such as \"this Saturday\" or \"next Wednesday\": every open day with that weekday in the next two weeks. Prefer this to working out a date yourself." },
          date: { type: "string", format: "date", description: "Optional exact shop-local date, YYYY-MM-DD, only when the visitor gave a calendar date." },
        },
      },
      execute: (args) => BridgeActions.model().findOpenTimes(args),
    };
  }

  static checkHoldAction() {
    return {
      name: "check_hold",
      description: "Look up a hold's status by its code, such as CC-7KQ2MX. Changes nothing. Shows no personal details.",
      effect: "read",
      availability: "bridge",
      callerOrigins: BridgeActions.READ_CALLERS,
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["code"],
        properties: { code: { type: "string", minLength: 9, maxLength: 9, description: "The hold code." } },
      },
      execute: (args) => BridgeActions.model().checkHold(args),
    };
  }
}

export const registerActions = BridgeActions.registerActions;
