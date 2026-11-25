// The hold request another agent site may ask for. It runs in a window on the hold site's
// own origin that the visitor sees. The window shows exactly what the owner will be asked
// to hold, takes the visitor's name and contact there, and sends the request to this
// site's server. The calling site gets back the hold code and what was asked for, never
// what the visitor typed.
import { ShopModel, UnknownOutcome } from "../js/shop-model.js";
import { serviceIds, detailErrors, instantLabel, formatMoney, serviceById, respondBy, CONFIG, WORDS } from "../js/hold-rules.js";

const PARTNER_ORIGINS = CONFIG.partnerOrigins || [];
const NAME = CONFIG.business.shortName;

export class HoldWindow {
  static FIELDS = [
    { name: "name", label: "Your name", type: "text", autocomplete: "name", maxLength: 80, required: true },
    { name: "contact", label: "Phone or email", type: "text", autocomplete: "email", maxLength: 120, required: true },
    { name: "note", label: `${WORDS.noteLabel} (optional)`, type: "text", autocomplete: "off", maxLength: 300, required: false },
  ];

  static definition() {
    return {
      name: "request_hold_from_partner",
      description: `Ask ${NAME}'s owner to hold one exact time at the quoted price. It never books. Call website_find_open_times first and pass its slotStart and priceCents unchanged. A window opens on ${NAME}'s site, where the visitor checks the time and price and types their own name and contact, so never ask for them and never pass them: this action takes no name or contact. Returns the hold code and when the owner answers by, or ok false with the site's reason, such as the visitor cancelling.`,
      effect: "irreversible",
      availability: "bridge",
      callerOrigins: PARTNER_ORIGINS,
      confirmsInWindow: true,
      timeoutMs: 180000,
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["serviceId", "slotStart", "expectedPriceCents"],
        properties: {
          serviceId: { type: "string", enum: serviceIds(), description: "Service id." },
          slotStart: { type: "string", minLength: 20, maxLength: 30, description: "The slotStart from website_find_open_times, unchanged." },
          expectedPriceCents: { type: "integer", minimum: 0, maximum: 100000, description: "The priceCents from website_find_open_times." },
        },
      },
      execute: HoldWindow.start,
    };
  }

  /**
   * Check the request with the site's own rules, then ask the visitor in this window.
   */
  static async start(args, context) {
    const model = new ShopModel();
    await model.refresh();
    // Check everything except the visitor's own details, which they type here.
    const check = model.checkHoldRequest({ ...args, name: "x", contact: "x@example.com" });
    if (!check.ok) {
      return { ok: false, reason: check.reason };
    }
    const state = { model: model, request: args, check: check, caller: HoldWindow.hostOf(context?.callerOrigin), callerOrigin: context?.callerOrigin || null, done: false };
    return new Promise((resolve, reject) => HoldWindow.showForm(state, resolve, reject));
  }

  static showForm(state, resolve, reject) {
    state.resolve = resolve;
    state.reject = reject;
    document.title = `${NAME}: confirm your hold request`;
    for (const href of ["../styles.css"]) {
      const sheet = document.createElement("link");
      sheet.rel = "stylesheet";
      sheet.href = new URL(href, import.meta.url).href;
      document.head.append(sheet);
    }
    document.body.className = "hold-window";
    const header = HoldWindow.el("header", "", "site-header");
    header.append(HoldWindow.el("span", CONFIG.business.name, "brand"), HoldWindow.el("span", CONFIG.business.demoTag, "demo-tag"));
    const main = HoldWindow.el("main", "", "window-main");
    main.append(HoldWindow.intro(state), HoldWindow.summary(state), HoldWindow.form(state, main));
    document.body.append(header, main);
    state.form.elements.name.focus();
  }

  static intro(state) {
    const intro = HoldWindow.el("section", "", "intro");
    intro.append(
      HoldWindow.el("h1", "Ask the owner to hold this time"),
      HoldWindow.el("p", `The assistant on ${state.caller} asked us to send this hold request for you. Type your details here, not in that chat. When you send it, that chat gets the hold code and the time and price, not your details.`),
    );
    return intro;
  }

  static summary(state) {
    const service = serviceById(state.request.serviceId);
    const card = HoldWindow.el("section", "", "panel summary");
    card.setAttribute("aria-label", "What you're asking for");
    const list = document.createElement("dl");
    const rows = [
      [WORDS.itemLabel, `${service.name} (${service.minutes} minutes)`],
      ["Time", instantLabel(state.request.slotStart)],
      ["Price", formatMoney(service.priceCents)],
      ["Owner answers by", instantLabel(respondBy(new Date(state.request.slotStart).toISOString(), new Date()))],
    ];
    for (const [term, value] of rows) {
      list.append(HoldWindow.el("dt", term), HoldWindow.el("dd", value));
    }
    card.append(list, HoldWindow.el("p", "This is a request, not a booking. Nothing is held until the owner approves this exact time and price. If nobody answers in time, it expires.", "fine-print"));
    return card;
  }

  static form(state, main) {
    const form = HoldWindow.el("form", "", "panel");
    form.noValidate = true;
    state.form = form;
    state.messages = { request: HoldWindow.message("request") };
    state.messages.request.setAttribute("role", "alert");
    const fieldset = document.createElement("fieldset");
    fieldset.append(HoldWindow.el("legend", "Your details"));
    for (const field of HoldWindow.FIELDS) {
      const wrap = HoldWindow.el("div", "", "field");
      const label = HoldWindow.el("label", field.label);
      label.htmlFor = `hw-${field.name}`;
      const input = document.createElement("input");
      Object.assign(input, { id: `hw-${field.name}`, name: field.name, type: field.type, autocomplete: field.autocomplete, maxLength: field.maxLength, required: field.required });
      state.messages[field.name] = HoldWindow.message(field.name);
      input.setAttribute("aria-describedby", state.messages[field.name].id);
      wrap.append(label, input, state.messages[field.name]);
      fieldset.append(wrap);
    }
    const send = HoldWindow.el("button", "Send the hold request");
    send.type = "submit";
    const cancel = HoldWindow.el("button", "Don't send", "secondary");
    cancel.type = "button";
    const actions = HoldWindow.el("div", "", "actions");
    actions.append(send, cancel);
    form.append(state.messages.request, fieldset, actions);
    form.addEventListener("submit", (event) => HoldWindow.submit(state, main, event));
    cancel.addEventListener("click", () => HoldWindow.cancel(state, main));
    state.sendButton = send;
    return form;
  }

  static async submit(state, main, event) {
    event.preventDefault();
    if (state.done || state.sending) {
      return;
    }
    const details = { name: state.form.elements.name.value, contact: state.form.elements.contact.value, note: state.form.elements.note.value };
    const errors = detailErrors(details);
    HoldWindow.showErrors(state, errors);
    if (Object.keys(errors).length) {
      return;
    }
    state.sending = true;
    state.sendButton.disabled = true;
    state.sendButton.textContent = "Sending…";
    let result;
    try {
      result = await state.model.requestHold({ ...state.request, ...details }, "partner", state.callerOrigin);
    } catch (error) {
      state.done = true;
      const unknown = error instanceof UnknownOutcome;
      main.replaceChildren(HoldWindow.notice(
        "We couldn't confirm it",
        unknown ? `The request left this window, but ${WORDS.server} never answered. It may or may not have arrived. Don't send it again. Reopen ${NAME}'s page later and check, or tell the assistant to check.` : String(error.message || error),
      ));
      state.reject(error);
      return;
    }
    state.sending = false;
    state.sendButton.disabled = false;
    state.sendButton.textContent = "Send the hold request";
    if (!result.ok) {
      HoldWindow.showErrors(state, { [result.field && state.messages[result.field] ? result.field : "request"]: result.reason });
      // A refusal about the time or price can't be fixed in this window.
      if (["slotStart", "expectedPriceCents", "serviceId"].includes(result.field)) {
        state.done = true;
        main.replaceChildren(HoldWindow.notice(`${NAME} couldn't take this request`, `${result.reason} Nothing was sent to the owner. This window closes now.`));
        state.resolve({ ok: false, reason: result.reason });
      }
      return;
    }
    state.done = true;
    const done = HoldWindow.notice("Sent to the owner", `Your hold code is ${result.code}. ${result.meaning} This window closes now. The chat on ${state.caller} has the code too.`);
    main.replaceChildren(done);
    state.resolve({ ok: true, code: result.code, status: result.status, service: result.service, slot: result.slot, price: result.price, ownerAnswersBy: result.ownerAnswersBy, meaning: result.meaning, note: `Sent. The visitor checked it and typed their details in ${NAME}'s window, which has now closed.` });
  }

  static cancel(state, main) {
    if (state.done || state.sending) {
      return;
    }
    state.done = true;
    main.replaceChildren(HoldWindow.notice("Not sent", `Nothing was sent to the owner. This window closes now, and the chat on ${state.caller} carries on.`));
    state.resolve({ ok: false, reason: `The visitor chose not to send it in ${NAME}'s window. Nothing was sent.` });
  }

  static showErrors(state, errors) {
    let first = null;
    for (const name of Object.keys(state.messages)) {
      const text = errors[name] || "";
      state.messages[name].textContent = text;
      state.messages[name].hidden = !text;
      const input = state.form.elements[name];
      if (input) {
        input.setAttribute("aria-invalid", text ? "true" : "false");
        if (text && !first) first = input;
      }
    }
    first?.focus();
  }

  static notice(title, text) {
    const box = HoldWindow.el("section", "", "panel notice");
    box.append(HoldWindow.el("h2", title), HoldWindow.el("p", text));
    return box;
  }

  static hostOf(origin) {
    try {
      return new URL(origin).host;
    } catch {
      return "another site";
    }
  }

  static el(tag, text, className = "") {
    const element = document.createElement(tag);
    element.textContent = text;
    if (className) element.className = className;
    return element;
  }

  static message(name) {
    const line = HoldWindow.el("p", "", "field-error");
    line.id = `hw-${name}-error`;
    line.hidden = true;
    return line;
  }
}
