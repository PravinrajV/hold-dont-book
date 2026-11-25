// The page's one hold object: what the page shows, and every operation its buttons and
// its assistant run. It talks to the site's own server on this origin and has no DOM code,
// so the Node tests drive exactly what the browser runs.
import {
  RULES, SERVICES, serviceById, serviceIds, openSlots, slotProblem, slotIsFree, detailErrors, formatMoney,
  instantLabel, dayLabel, respondBy, holdUntilProblem, suggestedHoldUntil, statusSentence, localParts, normalizeCode,
  CONFIG, WORDS, CAPACITY, CODE_PATTERN, CODE_EXAMPLE, cap,
} from "./hold-rules.js";

const CODE = CODE_PATTERN;
const OWNER_KEY = `${CONFIG.storagePrefix}-owner-token`;
const UNKNOWN_KEY = `${CONFIG.storagePrefix}-unknown-request`;
const SERVER = WORDS.server;

/**
 * Argument names that ask for something this site never does: book, charge, or skip the
 * visitor's confirmation. A call that carries one is refused with a plain reason, so no
 * agent can talk its way past the hold flow.
 */
const BOOKING_WORDS = /book|pay|card|charge|confirm|consent|skip|status|approv|hold_?until/i;
const REQUEST_ARGS = ["serviceId", "slotStart", "expectedPriceCents", "name", "contact", "note"];
export const BOOKING_REFUSAL = "This site can't book, take payment or skip your own confirmation. It can send the owner a hold request for one exact time and price, which you confirm first, and the owner says yes or no.";

/** Thrown when a write may or may not have reached the server. The runtime reports it as "unknown". */
const WEEKDAY_NAMES = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];

function weekdayOf(date) {
  const [y, mo, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, mo - 1, d)).getUTCDay();
}

export class UnknownOutcome extends Error {
  constructor(message, requestId) {
    super(message);
    this.name = "UnknownOutcome";
    this.requestId = requestId;
  }
}

/** The page facts from the site's config, so the page and the agent share them. */
export const PAGE_FACTS = CONFIG.business.facts;

function minutes(n) {
  return n * 60 * 1000;
}

export class ShopModel {
  /**
   * :param options: {fetch, base, now, storage, timeoutMs, uuid}. Tests pass their own.
   */
  constructor(options = {}) {
    this.fetchImpl = options.fetch || ((...args) => globalThis.fetch(...args));
    this.base = options.base || (typeof location !== "undefined" ? location.origin : "http://localhost");
    this.now = options.now || (() => new Date());
    this.storage = options.storage || ShopModel.memoryStorage();
    this.timeoutMs = options.timeoutMs || 15000;
    this.uuid = options.uuid || (() => crypto.randomUUID());
    this.snapshot = null;
    this.latest = null;
    // A request whose outcome is unknown survives a reload or a closed hold window, so
    // the visitor can still check whether it arrived.
    this.unknownStore = options.unknownStore !== undefined ? options.unknownStore : ShopModel.browserStorage();
    this.unknown = ShopModel.readUnknown(this.unknownStore);
    this.inbox = null;
    this.listeners = new Set();
  }

  static browserStorage() {
    try {
      return typeof localStorage !== "undefined" ? localStorage : null;
    } catch {
      return null;
    }
  }

  static readUnknown(store) {
    try {
      const saved = store ? JSON.parse(store.getItem(UNKNOWN_KEY) || "null") : null;
      return saved && typeof saved.requestId === "string" && typeof saved.what === "string" ? saved : null;
    } catch {
      return null;
    }
  }

  setUnknown(value) {
    this.unknown = value;
    try {
      if (this.unknownStore) {
        if (value) {
          this.unknownStore.setItem(UNKNOWN_KEY, JSON.stringify(value));
        } else {
          this.unknownStore.removeItem(UNKNOWN_KEY);
        }
      }
    } catch {
      // Storage can be full or blocked; the in-memory copy still works for this visit.
    }
  }

  static memoryStorage() {
    const map = new Map();
    return { getItem: (k) => (map.has(k) ? map.get(k) : null), setItem: (k, v) => map.set(k, String(v)), removeItem: (k) => map.delete(k) };
  }

  onChange(listener) {
    this.listeners.add(listener);
  }

  changed(what) {
    for (const listener of this.listeners) {
      try {
        listener(what);
      } catch (error) {
        console.error("render failed", error);
      }
    }
  }

  async call(path, init = {}, { write = false } = {}) {
    const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), this.timeoutMs) : null;
    try {
      const response = await this.fetchImpl(new URL(path, this.base).href, { ...init, signal: controller?.signal, credentials: "same-origin" });
      let body = null;
      try {
        body = await response.json();
      } catch {
        body = null;
      }
      return { status: response.status, body: body };
    } catch (error) {
      if (write) {
        return { status: 0, body: null, error: error };
      }
      throw new Error(`Couldn't reach ${SERVER}: ${error.message || error}`);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  /** Fetch the site's public state from its server. */
  async refresh() {
    const { status, body } = await this.call("/api/shop");
    if (status !== 200 || !body?.ok) {
      throw new Error(`${cap(SERVER)} answered ${status}.`);
    }
    this.snapshot = body;
    this.fetchedAt = Date.now();
    this.changed("shop");
    return body;
  }

  /** The shop state, read again when it is more than a few seconds old. */
  async ensure() {
    if (!this.snapshot || Date.now() - this.fetchedAt > 5000) {
      await this.refresh();
    }
    return this.snapshot;
  }

  ownerToken() {
    const raw = this.storage.getItem(OWNER_KEY);
    if (!raw) return null;
    const expires = raw.slice(0, raw.lastIndexOf("."));
    if (Number.isNaN(Date.parse(expires)) || Date.parse(expires) <= this.now().getTime()) {
      this.storage.removeItem(OWNER_KEY);
      return null;
    }
    return raw;
  }

  ownerSignedIn() {
    return !!this.ownerToken();
  }

  /** The state the page shows and get_shop_state returns. Plain JSON. */
  async getState() {
    const shop = await this.ensure();
    const now = this.now();
    return {
      today: shop.today,
      todayLabel: dayLabel(shop.today),
      nowLabel: instantLabel(now),
      lastRequestDay: shop.lastRequestDay,
      lastRequestDayLabel: dayLabel(shop.lastRequestDay),
      timeZone: CONFIG.timeZoneLabel,
      services: shop.services.map((s) => ({ id: s.id, name: s.name, minutes: s.minutes, price: s.price, priceCents: s.priceCents, about: s.blurb })),
      hours: shop.hours,
      closedDates: Object.entries(shop.closedDates).filter(([d]) => d >= shop.today && d <= shop.lastRequestDay).map(([d, why]) => ({ date: d, label: dayLabel(d), why: why })),
      holdRules: ShopModel.ruleSentences(),
      pageFacts: PAGE_FACTS,
      yourLatestRequest: this.latest ? { ...this.latest, meaning: statusSentence(this.latest) } : null,
      unknownRequest: this.unknown ? { requestId: this.unknown.requestId, what: this.unknown.what, note: "A request was sent but the page never heard back. It may or may not have arrived. Don't send it again: use Check whether it arrived on the page." } : null,
      ownerSignedIn: this.ownerSignedIn(),
    };
  }

  static ruleSentences() {
    return [
      "This site never books. It takes hold requests. The owner approves or declines each one.",
      `A request needs at least ${RULES.leadMinutes / 60} hours' notice and can be up to ${RULES.windowDays} days ahead, inside opening hours.`,
      `The owner answers within ${RULES.respondHours} hours, and at least ${RULES.respondBeforeSlotMinutes} minutes before the slot. If nobody answers by then, the request expires and nothing is held.`,
      WORDS.approvedRule,
      CAPACITY === "per_item" ? "A pending request doesn't block the time. Only an approved hold does, and only for that one item." : "A pending request doesn't block the time. Only an approved hold does.",
      "One person can have one open request or hold per item at a time.",
      "When the owner approves one request, other waiting requests for that same time are declined at once, so nobody waits on a time that's gone.",
      "The price is locked when you ask. If our price changed since you looked, the request is refused and you're told the new price.",
    ];
  }

  /** Open start times for one service, on one date or the next few open days. */
  async findOpenTimes({ serviceId, date, weekday }) {
    const shop = await this.ensure();
    const service = serviceById(serviceId);
    if (!service) {
      return { ok: false, reason: `That isn't one of our ${WORDS.itemsNoun}.`, field: "serviceId" };
    }
    const days = openSlots(serviceId, this.now(), shop.busy);
    const base = {
      ok: true,
      today: dayLabel(shop.today),
      service: service.name,
      price: formatMoney(service.priceCents),
      priceCents: service.priceCents,
      minutes: service.minutes,
      timesAre: `${CONFIG.localTimeName} (${CONFIG.timeZone})`,
    };
    if (date) {
      if (date < shop.today || date > shop.lastRequestDay) {
        return { ok: false, reason: `Pick a date from ${dayLabel(shop.today)} to ${dayLabel(shop.lastRequestDay)}.`, field: "date" };
      }
      const day = days.find((d) => d.date === date);
      if (day) {
        return { ...base, days: [day] };
      }
      const closed = shop.closedDates[date];
      return {
        ...base,
        days: [],
        note: closed
          ? `We're closed on ${dayLabel(date)} (${closed}). Next open days are listed in nextOpenDays.`
          : `No open ${service.name.toLowerCase()} times on ${dayLabel(date)}. We may be closed that weekday, or it's fully held. Next open days are listed in nextOpenDays.`,
        nextOpenDays: days.filter((d) => d.date > date).slice(0, 2),
      };
    }
    if (weekday) {
      const index = WEEKDAY_NAMES.indexOf(String(weekday).toLowerCase());
      const matching = days.filter((d) => weekdayOf(d.date) === index);
      return matching.length
        ? { ...base, days: matching }
        : { ...base, days: [], note: `No open ${service.name.toLowerCase()} times on a ${weekday} in the next ${RULES.windowDays} days.`, nextOpenDays: days.slice(0, 2) };
    }
    return { ...base, days: days.slice(0, 4), moreDays: Math.max(0, days.length - 4) };
  }

  /**
   * The read-only check before a hold request. The page's dialog uses it too. It does not
   * know about other visitors' brand-new approvals; the server checks again.
   */
  checkHoldRequest(args) {
    const shop = this.snapshot;
    if (!shop) {
      return { ok: false, reason: "The page hasn't loaded its details yet. Try again in a moment." };
    }
    for (const key of Object.keys(args || {})) {
      if (!REQUEST_ARGS.includes(key)) {
        return BOOKING_WORDS.test(key)
          ? { ok: false, reason: BOOKING_REFUSAL, field: key, refusedBooking: true }
          : { ok: false, reason: `A hold request has no field called "${String(key).slice(0, 40)}".`, field: key };
      }
    }
    const service = serviceById(args.serviceId);
    if (!service) {
      return { ok: false, reason: `That isn't one of our ${WORDS.itemsNoun}.`, field: "serviceId" };
    }
    const now = this.now();
    const problem = slotProblem(args.serviceId, args.slotStart, now);
    if (problem) {
      return { ok: false, reason: problem, field: "slotStart" };
    }
    if (args.expectedPriceCents !== service.priceCents) {
      return { ok: false, reason: `The price changed. A ${service.name.toLowerCase()} is ${formatMoney(service.priceCents)} now.`, field: "expectedPriceCents" };
    }
    if (!slotIsFree(args.serviceId, new Date(args.slotStart).toISOString(), shop.busy)) {
      return { ok: false, reason: "That time is already held for someone else. Pick another time.", field: "slotStart" };
    }
    const errors = detailErrors(args);
    if (Object.keys(errors).length) {
      return { ok: false, reason: Object.values(errors).join(" "), field: Object.keys(errors)[0], errors: errors };
    }
    if (this.unknown) {
      return { ok: false, reason: "An earlier request from this page may or may not have arrived. Check it first with Check whether it arrived, so you don't ask twice.", field: "request" };
    }
    return {
      ok: true,
      service: service.name,
      slot: instantLabel(args.slotStart),
      price: formatMoney(service.priceCents),
      answerBy: instantLabel(respondBy(new Date(args.slotStart).toISOString(), now)),
    };
  }

  /**
   * Send a hold request. Refusals come back as {ok:false}. A request that may have
   * reached the server without an answer throws UnknownOutcome and is never resent.
   */
  async requestHold(args, channel = "page", callerOrigin = null) {
    await this.ensure();
    const check = this.checkHoldRequest(args);
    if (!check.ok) {
      return check;
    }
    const requestId = this.uuid();
    const payload = {
      requestId: requestId,
      serviceId: args.serviceId,
      slotStart: new Date(args.slotStart).toISOString(),
      expectedPriceCents: args.expectedPriceCents,
      name: String(args.name).trim(),
      contact: String(args.contact).trim(),
      note: String(args.note || "").trim(),
      channel: channel,
      callerOrigin: callerOrigin,
    };
    const what = `${check.service}, ${check.slot}, ${check.price}`;
    const { status, body, error } = await this.call("/api/holds", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) }, { write: true });
    if (status === 201 || (status === 200 && body?.ok)) {
      this.latest = body.hold;
      this.setUnknown(null);
      await this.refresh().catch(() => {});
      this.changed("latest");
      return { ok: true, code: body.hold.code, status: body.hold.status, service: body.hold.service, slot: body.hold.slotLabel, price: body.hold.price, ownerAnswersBy: body.hold.respondByLabel, meaning: statusSentence(body.hold) };
    }
    if (status >= 400 && status < 500 && body && body.ok === false) {
      if (body.field === "expectedPriceCents" || body.field === "slotStart") {
        await this.refresh().catch(() => {});
      }
      return { ok: false, reason: body.reason, field: body.field };
    }
    // No answer, a timeout, or a server error after the request left: it may have arrived.
    this.setUnknown({ requestId: requestId, what: what, at: this.now().toISOString() });
    this.changed("unknown");
    throw new UnknownOutcome(`${cap(SERVER)} didn't confirm the request (${error ? error.message || "no response" : `HTTP ${status}`}). It may or may not have arrived. Don't resend it. Use Check whether it arrived on the page.`, requestId);
  }

  /** Look up whether a request with an unknown outcome arrived. A read, never a resend. */
  async checkUnknown() {
    if (!this.unknown) {
      return { ok: false, reason: "There's no request with an unknown outcome on this page." };
    }
    const { status, body } = await this.call(`/api/holds/by-request/${encodeURIComponent(this.unknown.requestId)}`);
    if (status !== 200 || !body?.ok) {
      return { ok: false, reason: `Still couldn't reach ${SERVER}. The request may or may not have arrived.` };
    }
    if (body.arrived) {
      this.latest = body.hold;
      this.setUnknown(null);
      this.changed("latest");
      return { ok: true, arrived: true, code: body.hold.code, status: body.hold.status, meaning: statusSentence(body.hold) };
    }
    this.setUnknown(null);
    this.changed("unknown");
    return { ok: true, arrived: false, meaning: "It never arrived. Nothing was sent to the owner, so you can ask again." };
  }

  /** Public status of a hold by its code. */
  async checkHold({ code }) {
    const clean = normalizeCode(code);
    if (!CODE.test(clean)) {
      return { ok: false, reason: `Hold codes look like ${CODE_EXAMPLE}.`, field: "code" };
    }
    const { status, body } = await this.call(`/api/holds/${encodeURIComponent(clean)}`);
    if (status === 404) {
      return { ok: false, reason: `There's no hold with the code ${clean}.`, field: "code" };
    }
    if (status !== 200 || !body?.ok) {
      throw new Error(`${cap(SERVER)} answered ${status}.`);
    }
    if (this.latest && this.latest.code === clean) {
      this.latest = body.hold;
      this.changed("latest");
    }
    return { ok: true, ...ShopModel.statusView(body.hold) };
  }

  static statusView(hold) {
    return {
      code: hold.code,
      status: hold.status,
      service: hold.service,
      slot: hold.slotLabel,
      price: hold.price,
      ownerAnswersBy: hold.status === "requested" ? hold.respondByLabel : undefined,
      heldUntil: hold.status === "approved" ? hold.holdUntilLabel : undefined,
      declineReason: hold.status === "declined" ? hold.declineReason || "" : undefined,
      meaning: statusSentence(hold),
    };
  }

  async ownerSignIn(passcode) {
    const { status, body } = await this.call("/api/owner/session", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ passcode: String(passcode || "") }) });
    if (status !== 200 || !body?.ok) {
      return { ok: false, reason: body?.reason || `${cap(SERVER)} answered ${status}.`, field: "passcode" };
    }
    this.storage.setItem(OWNER_KEY, body.token);
    await this.loadInbox();
    this.changed("owner");
    return { ok: true };
  }

  ownerSignOut() {
    this.storage.removeItem(OWNER_KEY);
    this.inbox = null;
    this.changed("owner");
  }

  async loadInbox() {
    const token = this.ownerToken();
    if (!token) {
      return { ok: false, reason: `Only ${WORDS.owner}, signed in on this page's owner inbox, can see requests.` };
    }
    const { status, body } = await this.call("/api/owner/holds", { headers: { Authorization: `Owner ${token}` } });
    if (status === 401) {
      this.storage.removeItem(OWNER_KEY);
      this.changed("owner");
      return { ok: false, reason: "The owner's sign-in ran out. Sign in again on the owner inbox." };
    }
    if (status !== 200 || !body?.ok) {
      throw new Error(`${cap(SERVER)} answered ${status}.`);
    }
    this.inbox = body.holds;
    this.changed("inbox");
    return { ok: true, holds: body.holds };
  }

  /** What get_owner_inbox returns: the requests waiting, then recent decisions. */
  async ownerInbox() {
    const loaded = await this.loadInbox();
    if (!loaded.ok) {
      return loaded;
    }
    const now = this.now();
    return {
      ok: true,
      waiting: loaded.holds.filter((h) => h.status === "requested").map((h) => ({
        code: h.code, service: h.service, slot: h.slotLabel, slotStart: h.slotStart, price: h.price, priceCents: h.priceCents,
        answerBy: h.respondByLabel, from: h.customerName, contact: h.customerContact, note: h.note || "",
        askedThrough: h.channel === "partner" ? `the assistant on ${h.callerOrigin}` : h.channel === "assistant" ? "this site's assistant" : "this site's form",
        suggestedHoldUntil: suggestedHoldUntil(h.slotStart, now), suggestedHoldUntilLabel: instantLabel(suggestedHoldUntil(h.slotStart, now)),
      })),
      recent: loaded.holds.filter((h) => h.status !== "requested").slice(0, 8).map((h) => ({ code: h.code, status: h.status, service: h.service, slot: h.slotLabel, price: h.price })),
    };
  }

  /** The read-only check before an owner decision; the dialog uses it. */
  checkDecision(args) {
    if (!this.ownerSignedIn()) {
      return { ok: false, reason: `Only ${WORDS.owner}, signed in on this page's owner inbox, can approve or decline holds.` };
    }
    const hold = (this.inbox || []).find((h) => h.code === normalizeCode(args.code));
    if (!hold) {
      return { ok: false, reason: `There's no request ${args.code} in the inbox. Read the inbox again.`, field: "code" };
    }
    if (hold.status !== "requested") {
      return { ok: false, reason: `This request is already ${hold.status}.`, field: "code" };
    }
    if (args.decision === "decline") {
      return { ok: true, decision: "decline", hold: hold };
    }
    if (args.decision !== "approve") {
      return { ok: false, reason: "Choose approve or decline.", field: "decision" };
    }
    const asked = new Date(args.slotStart || "");
    if (Number.isNaN(asked.getTime()) || asked.toISOString() !== hold.slotStart) {
      return { ok: false, reason: `Approve the exact slot the visitor asked for: ${hold.slotLabel}.`, field: "slotStart" };
    }
    if (args.priceCents !== hold.priceCents) {
      return { ok: false, reason: `Approve the exact quoted price: ${hold.price}.`, field: "priceCents" };
    }
    const until = holdUntilProblem(args.holdUntil, hold.slotStart, this.now());
    if (until) {
      return { ok: false, reason: until, field: "holdUntil" };
    }
    return { ok: true, decision: "approve", hold: hold, holdUntilLabel: instantLabel(args.holdUntil) };
  }

  /** Approve or decline one request. The owner confirms first. */
  async decideHold(args) {
    if (this.ownerSignedIn() && !this.inbox) {
      await this.loadInbox();
    }
    const check = this.checkDecision(args);
    if (!check.ok) {
      return check;
    }
    const code = check.hold.code;
    const payload = args.decision === "approve"
      ? { decision: "approve", slotStart: check.hold.slotStart, priceCents: args.priceCents, holdUntil: new Date(args.holdUntil).toISOString() }
      : { decision: "decline", reason: String(args.reason || "").trim() };
    const { status, body, error } = await this.call(`/api/owner/holds/${encodeURIComponent(code)}/decision`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Owner ${this.ownerToken()}` },
      body: JSON.stringify(payload),
    }, { write: true });
    if (status === 200 && body?.ok) {
      await Promise.all([this.loadInbox().catch(() => {}), this.refresh().catch(() => {})]);
      return { ok: true, ...ShopModel.statusView(body.hold), ...(body.declinedOthers ? { alsoDeclined: `${body.declinedOthers} other waiting request${body.declinedOthers === 1 ? " for this time was" : "s for this time were"} declined automatically.` } : {}) };
    }
    if (status >= 400 && status < 500 && body && body.ok === false) {
      await this.loadInbox().catch(() => {});
      return { ok: false, reason: body.reason, field: body.field };
    }
    throw new UnknownOutcome(`${cap(SERVER)} didn't confirm the decision (${error ? error.message || "no response" : `HTTP ${status}`}). It may or may not have been saved. Reload the inbox to see. Don't send it again.`, null);
  }
}

export { SERVICES, serviceIds, formatMoney, instantLabel, localParts, minutes };
