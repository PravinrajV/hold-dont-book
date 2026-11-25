// Renders the hold page and wires its own forms to the hold object. The assistant uses the
// same object, so whatever it does shows up here too. Labels come from the site's config.
import { SERVICES, hoursTable, openSlots, formatMoney, instantLabel, localParts, zonedToDate, statusSentence, suggestedHoldUntil, respondBy, CONFIG, WORDS, cap } from "./hold-rules.js";
import { UnknownOutcome } from "./shop-model.js";

const PARTNER_ORIGINS = CONFIG.partnerOrigins || [];
const ITEM = WORDS.itemLabel;

const STATUS_LABEL = { requested: "Waiting for the owner", approved: "Approved hold", declined: "Declined", expired: "Expired" };

export class ShopView {
  constructor(model, doc) {
    this.model = model;
    this.doc = doc;
    this.$ = (sel) => doc.querySelector(sel);
    this.choice = { serviceId: (SERVICES.find((s) => s.id === CONFIG.defaultItem) || SERVICES[0]).id, date: null, slotStart: null };
  }

  async start() {
    this.renderServices();
    this.renderHours();
    this.model.onChange((what) => this.update(what));
    this.wireHoldForm();
    this.wireLookup();
    this.wireOwner();
    try {
      await this.model.refresh();
    } catch (error) {
      this.$("#hold-status-line").textContent = `We couldn't reach ${WORDS.server}, so times can't load right now. Reload in a minute.`;
      console.error(error);
    }
    if (this.model.ownerSignedIn()) {
      this.model.loadInbox().catch((e) => console.error(e));
    }
    this.renderOwner();
    // A request left with an unknown outcome, here or in a hold window, shows its check.
    this.renderReceipt();
    // Expiry is a real clock: keep the receipts and the inbox honest while the page sits open.
    setInterval(() => this.tick(), 30000);
  }

  renderHours() {
    const body = this.$("#hours-table tbody");
    body.replaceChildren(...hoursTable().map((row) => {
      const tr = this.el("tr");
      const th = this.el("th", row.day);
      th.scope = "row";
      tr.append(th, this.el("td", row.hours));
      return tr;
    }));
    const desk = this.$("#desk-link");
    if (desk && PARTNER_ORIGINS[0]) desk.href = `${PARTNER_ORIGINS[0]}/`;
  }

  tick() {
    if (this.model.latest && ["requested", "approved"].includes(this.model.latest.status)) {
      this.model.checkHold({ code: this.model.latest.code }).catch(() => {});
    }
    if (this.model.ownerSignedIn()) {
      this.model.loadInbox().catch(() => {});
    }
  }

  update(what) {
    if (what === "shop") {
      this.renderDays();
    }
    if (what === "latest" || what === "unknown") {
      this.renderReceipt();
    }
    if (what === "owner" || what === "inbox") {
      this.renderOwner();
    }
  }

  el(tag, text = "", className = "") {
    const e = this.doc.createElement(tag);
    if (text) e.textContent = text;
    if (className) e.className = className;
    return e;
  }

  renderServices() {
    const grid = this.$("#service-list");
    grid.replaceChildren();
    for (const s of SERVICES) {
      const card = this.el("article", "", "service-card");
      const top = this.el("div", "", "service-top");
      top.append(this.el("h3", s.name), this.el("span", formatMoney(s.priceCents), "price"));
      card.append(top, this.el("p", s.blurb), this.el("p", `${s.minutes} ${WORDS.durationNote}`, "duration"));
      const ask = this.el("button", "Ask for a hold", "link-button");
      ask.type = "button";
      ask.addEventListener("click", () => {
        this.$("#hold-service").value = s.id;
        this.choice = { serviceId: s.id, date: null, slotStart: null };
        this.renderDays();
        this.$("#hold").scrollIntoView({ behavior: "smooth" });
        this.$("#hold-service").focus({ preventScroll: true });
      });
      card.append(ask);
      grid.append(card);
    }
    const select = this.$("#hold-service");
    select.replaceChildren(...SERVICES.map((s) => {
      const o = this.el("option", `${s.name}, ${formatMoney(s.priceCents)}, ${s.minutes} min`);
      o.value = s.id;
      return o;
    }));
    select.value = this.choice.serviceId;
  }

  renderDays() {
    const shop = this.model.snapshot;
    if (!shop) return;
    this.$("#today-line").textContent = `Today is ${instantLabel(new Date()).replace(/, \d{1,2}:\d{2}.*$/, "")} in ${CONFIG.localTimeName}.`;
    const all = openSlots(this.choice.serviceId, new Date(), shop.busy);
    const days = this.$("#hold-days");
    days.replaceChildren();
    if (!all.length) {
      days.append(this.el("p", `No open times in the next ${CONFIG.rules.windowDays} days for this ${WORDS.itemNoun}.`, "muted"));
      this.renderTimes([]);
      return;
    }
    if (!this.choice.date || !all.some((d) => d.date === this.choice.date)) {
      this.choice.date = all[0].date;
      this.choice.slotStart = null;
    }
    for (const day of all) {
      const b = this.el("button", "", "day-chip");
      b.type = "button";
      const [wd, md] = [day.label.split(",")[0], day.label.split(",")[1].trim()];
      b.append(this.el("span", wd, "wd"), this.el("span", md, "md"), this.el("span", `${day.times.length} open`, "count"));
      b.setAttribute("aria-pressed", String(day.date === this.choice.date));
      b.addEventListener("click", () => {
        this.choice.date = day.date;
        this.choice.slotStart = null;
        this.renderDays();
      });
      days.append(b);
    }
    this.renderTimes(all.find((d) => d.date === this.choice.date)?.times || []);
  }

  renderTimes(times) {
    const box = this.$("#hold-times");
    box.replaceChildren();
    for (const t of times) {
      const label = this.el("label", "", "time-chip");
      const input = this.el("input");
      input.type = "radio";
      input.name = "slot";
      input.value = t.start;
      input.checked = t.start === this.choice.slotStart;
      input.addEventListener("change", () => {
        this.choice.slotStart = t.start;
        this.renderSummary();
      });
      label.append(input, this.el("span", t.time));
      box.append(label);
    }
    this.renderSummary();
  }

  renderSummary() {
    const line = this.$("#hold-summary");
    const s = SERVICES.find((x) => x.id === this.choice.serviceId);
    if (!this.choice.slotStart) {
      line.textContent = `Pick a time. ${s.name} is ${formatMoney(s.priceCents)}.`;
      return;
    }
    line.textContent = `${s.name} on ${instantLabel(this.choice.slotStart)} at ${formatMoney(s.priceCents)}. The owner answers by ${instantLabel(respondBy(this.choice.slotStart, new Date()))}.`;
  }

  wireHoldForm() {
    this.$("#hold-service").addEventListener("change", (e) => {
      this.choice = { serviceId: e.target.value, date: null, slotStart: null };
      this.renderDays();
    });
    const form = this.$("#hold-form");
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      this.clearErrors(form);
      if (!this.choice.slotStart) {
        this.showError(form, "slotStart", "Pick a time first.");
        return;
      }
      const s = SERVICES.find((x) => x.id === this.choice.serviceId);
      const args = {
        serviceId: s.id,
        slotStart: this.choice.slotStart,
        expectedPriceCents: s.priceCents,
        name: form.elements.name.value,
        contact: form.elements.contact.value,
        note: form.elements.note.value,
      };
      const check = this.model.checkHoldRequest(args);
      if (!check.ok) {
        this.showError(form, check.field || "request", check.reason, check.errors);
        return;
      }
      const ok = await this.confirm({
        title: "Send this hold request?",
        sentence: "The owner gets this request and approves or declines this exact time and price. It isn't a booking.",
        details: { [ITEM]: check.service, Time: check.slot, Price: check.price, "Owner answers by": check.answerBy, Name: args.name.trim(), Contact: args.contact.trim() },
        confirm: "Send the hold request",
        decline: "Don't send",
      });
      if (!ok) return;
      const button = form.querySelector("button[type=submit]");
      button.disabled = true;
      try {
        const result = await this.model.requestHold(args, "page");
        if (!result.ok) {
          this.showError(form, result.field || "request", result.reason);
        } else {
          form.reset();
          this.choice.slotStart = null;
          this.$("#hold-receipt").scrollIntoView({ behavior: "smooth", block: "center" });
        }
      } catch (error) {
        if (!(error instanceof UnknownOutcome)) {
          this.showError(form, "request", String(error.message || error));
        }
      } finally {
        button.disabled = false;
      }
    });
    this.$("#unknown-check").addEventListener("click", async () => {
      const out = await this.model.checkUnknown();
      this.$("#unknown-result").textContent = out.ok ? (out.arrived ? `It arrived. Code ${out.code}.` : out.meaning) : out.reason;
    });
  }

  clearErrors(form) {
    for (const p of form.querySelectorAll(".field-error")) {
      p.hidden = true;
      p.textContent = "";
    }
    for (const i of form.querySelectorAll("[aria-invalid]")) i.setAttribute("aria-invalid", "false");
  }

  showError(form, field, reason, errors = null) {
    const map = errors || { [field]: reason };
    let first = null;
    for (const [name, text] of Object.entries(map)) {
      const line = form.querySelector(`#err-${name}`) || form.querySelector("#err-request");
      line.textContent = text;
      line.hidden = false;
      const input = form.elements[name];
      if (input && input.setAttribute) {
        input.setAttribute("aria-invalid", "true");
        first = first || input;
      }
    }
    (first || form.querySelector("#err-request"))?.focus?.();
  }

  renderReceipt() {
    const box = this.$("#hold-receipt");
    const unknown = this.$("#hold-unknown");
    unknown.hidden = !this.model.unknown;
    if (this.model.unknown) {
      this.$("#unknown-what").textContent = this.model.unknown.what;
      this.$("#unknown-result").textContent = "";
    }
    const h = this.model.latest;
    box.hidden = !h;
    if (!h) return;
    box.replaceChildren(this.statusCard(h, "Your hold request"));
  }

  statusCard(h, heading) {
    const card = this.el("div", "", `status-card status-${h.status}`);
    const top = this.el("div", "", "status-top");
    top.append(this.el("span", STATUS_LABEL[h.status] || h.status, "status-pill"), this.el("span", h.code, "code"));
    const dl = this.el("dl");
    const rows = [[ITEM, h.service], ["Time", h.slotLabel], ["Price", h.price]];
    if (h.status === "requested") rows.push(["Owner answers by", h.respondByLabel]);
    if (h.status === "approved") rows.push(["Held until", h.holdUntilLabel]);
    for (const [k, v] of rows) dl.append(this.el("dt", k), this.el("dd", v));
    card.append(this.el("h3", heading), top, dl, this.el("p", statusSentence(h), "meaning"));
    return card;
  }

  wireLookup() {
    const form = this.$("#lookup-form");
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      const out = this.$("#lookup-result");
      out.replaceChildren(this.el("p", "Looking it up…", "muted"));
      try {
        const r = await this.model.checkHold({ code: form.elements.code.value });
        if (!r.ok) {
          out.replaceChildren(this.el("p", r.reason, "field-error"));
          return;
        }
        const { body } = await this.model.call(`/api/holds/${encodeURIComponent(r.code)}`);
        out.replaceChildren(this.statusCard(body.hold, `Hold ${r.code}`));
      } catch (error) {
        out.replaceChildren(this.el("p", `Couldn't reach ${WORDS.server}. Try again in a minute.`, "field-error"));
      }
    });
  }

  wireOwner() {
    const form = this.$("#owner-signin");
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      const err = this.$("#err-passcode");
      err.hidden = true;
      const r = await this.model.ownerSignIn(form.elements.passcode.value).catch((e) => ({ ok: false, reason: String(e.message || e) }));
      if (!r.ok) {
        err.textContent = r.reason;
        err.hidden = false;
        form.elements.passcode.focus();
        return;
      }
      form.reset();
    });
    this.$("#owner-signout").addEventListener("click", () => this.model.ownerSignOut());
    this.$("#owner-refresh").addEventListener("click", () => this.model.loadInbox().catch(() => {}));
  }

  renderOwner() {
    const signed = this.model.ownerSignedIn();
    this.$("#owner-signin").hidden = signed;
    this.$("#owner-inbox").hidden = !signed;
    if (!signed) return;
    const holds = this.model.inbox || [];
    const waiting = holds.filter((h) => h.status === "requested");
    const recent = holds.filter((h) => h.status !== "requested").slice(0, 10);
    this.$("#owner-count").textContent = waiting.length === 1 ? "1 request waiting" : `${waiting.length} requests waiting`;
    const list = this.$("#owner-waiting");
    list.replaceChildren();
    if (!waiting.length) list.append(this.el("p", "Nothing waiting. New requests show up here.", "muted empty"));
    for (const h of waiting) list.append(this.ownerCard(h));
    const rec = this.$("#owner-recent");
    rec.replaceChildren();
    for (const h of recent) {
      const row = this.el("li");
      row.append(this.el("span", STATUS_LABEL[h.status], `status-pill small status-${h.status}`), this.el("span", ` ${h.code} · ${h.service} · ${h.slotLabel} · ${h.price}${h.status === "approved" ? ` · held until ${h.holdUntilLabel}` : ""}`));
      rec.append(row);
    }
    if (!recent.length) rec.append(this.el("li", "No decisions yet.", "muted"));
  }

  ownerCard(h) {
    const card = this.el("article", "", "owner-card");
    const top = this.el("div", "", "status-top");
    top.append(this.el("span", h.code, "code"), this.el("span", `Answer by ${h.respondByLabel}`, "deadline"));
    const dl = this.el("dl");
    const via = h.channel === "partner" ? `The assistant on ${new URL(h.callerOrigin).host}` : h.channel === "assistant" ? "This site's assistant" : "This site's form";
    for (const [k, v] of [[ITEM, h.service], ["Time", h.slotLabel], ["Price", h.price], ["From", `${h.customerName} · ${h.customerContact}`], ["Asked through", via], ...(h.note ? [["Note", h.note]] : [])]) {
      dl.append(this.el("dt", k), this.el("dd", v));
    }
    const actions = this.el("div", "", "owner-actions");
    const untilWrap = this.el("label", `Hold until (${CONFIG.localTimeName})`, "until");
    const until = this.el("input");
    until.type = "datetime-local";
    until.name = "holdUntil";
    const suggested = new Date(suggestedHoldUntil(h.slotStart, new Date()));
    const lp = localParts(suggested);
    until.value = `${lp.date}T${lp.time}`;
    untilWrap.append(until);
    const approve = this.el("button", "Approve this hold");
    approve.type = "button";
    const reasonWrap = this.el("label", "Decline reason (optional, the visitor sees it)", "reason");
    const reasonInput = this.el("input");
    reasonInput.type = "text";
    reasonInput.name = "reason";
    reasonInput.maxLength = 200;
    reasonWrap.append(reasonInput);
    const decline = this.el("button", "Decline", "secondary");
    decline.type = "button";
    const err = this.el("p", "", "field-error");
    err.hidden = true;
    err.setAttribute("role", "alert");
    approve.addEventListener("click", async () => {
      err.hidden = true;
      const [d, t] = until.value.split("T");
      const when = d && t ? zonedToDate(d, t.slice(0, 5)) : null;
      const args = { code: h.code, decision: "approve", slotStart: h.slotStart, priceCents: h.priceCents, holdUntil: when ? when.toISOString() : "" };
      await this.ownerDecide(args, err);
    });
    decline.addEventListener("click", async () => {
      err.hidden = true;
      await this.ownerDecide({ code: h.code, decision: "decline", reason: reasonInput.value.trim() }, err);
    });
    actions.append(untilWrap, approve, reasonWrap, decline);
    card.append(top, dl, actions, err);
    return card;
  }

  async ownerDecide(args, err) {
    const check = this.model.checkDecision(args);
    if (!check.ok) {
      err.textContent = check.reason;
      err.hidden = false;
      return;
    }
    const h = check.hold;
    const ok = await this.confirm(args.decision === "approve" ? {
      title: "Approve this hold?",
      sentence: WORDS.approveSentence,
      details: { Code: h.code, [ITEM]: h.service, Time: h.slotLabel, Price: h.price, "Held until": check.holdUntilLabel, For: h.customerName },
      confirm: "Approve the hold",
      decline: "Not yet",
    } : {
      title: "Decline this request?",
      sentence: "The visitor sees that you declined, with your reason if you gave one. Nothing is held.",
      details: { Code: h.code, [ITEM]: h.service, Time: h.slotLabel, Reason: args.reason || "(none)" },
      confirm: "Decline the request",
      decline: "Keep it waiting",
    });
    if (!ok) return;
    try {
      const r = await this.model.decideHold(args);
      if (!r.ok) {
        err.textContent = r.reason;
        err.hidden = false;
      }
    } catch (error) {
      err.textContent = String(error.message || error);
      err.hidden = false;
    }
  }

  /** The page's own confirmation dialog, the same shape as the assistant's. */
  confirm(content) {
    return new Promise((resolve) => {
      const dialog = this.el("dialog", "", "assistant-review");
      const h = this.el("h2", content.title);
      h.tabIndex = -1;
      h.autofocus = true;
      const dl = this.el("dl");
      for (const [k, v] of Object.entries(content.details)) dl.append(this.el("dt", k), this.el("dd", String(v)));
      const yes = this.el("button", content.confirm);
      const no = this.el("button", content.decline, "assistant-decline");
      yes.addEventListener("click", () => dialog.close("confirm"));
      no.addEventListener("click", () => dialog.close("decline"));
      dialog.addEventListener("close", () => {
        dialog.remove();
        resolve(dialog.returnValue === "confirm");
      });
      dialog.append(h, this.el("p", content.sentence), dl, yes, no);
      this.doc.body.append(dialog);
      dialog.showModal();
    });
  }
}
