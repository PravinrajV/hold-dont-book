// Cobble & Chain's catalog, hours and hold rules. The page, the bridge window and the
// server all import this one module, so a price or a rule lives in exactly one place.
// Cobble & Chain is a fictional demo shop. The holds people make are real records in the
// demo database, but nobody will fix a bike.

/** The shop's time zone. Every slot is a local wall-clock time here. */
export const SHOP_TIME_ZONE = "America/New_York";

/** Services, in the order the page lists them. Prices in whole cents. */
export const SERVICES = [
  { id: "flat_fix", name: "Flat fix", minutes: 30, priceCents: 2000, blurb: "New tube, tire check, inflated to the right pressure." },
  { id: "brake_adjust", name: "Brake adjustment", minutes: 30, priceCents: 3500, blurb: "Pads checked, cables or hydraulics adjusted, both wheels." },
  { id: "basic_tune", name: "Basic tune-up", minutes: 60, priceCents: 8500, blurb: "Gears and brakes adjusted, chain cleaned, bolts checked." },
  { id: "ebike_check", name: "E-bike safety check", minutes: 60, priceCents: 6000, blurb: "Brakes, torque, wiring and battery mount. No motor repairs." },
  { id: "full_overhaul", name: "Full overhaul", minutes: 120, priceCents: 21000, blurb: "Strip, clean, regrease and rebuild. Parts are extra and quoted first." },
];

/** Opening hours by weekday, 0 = Sunday. Null means closed. Times are local. */
export const HOURS = [
  null,
  null,
  { open: "10:00", close: "18:00" },
  { open: "10:00", close: "18:00" },
  { open: "10:00", close: "18:00" },
  { open: "10:00", close: "18:00" },
  { open: "09:00", close: "15:00" },
];

/** Days the shop is shut on top of the weekly hours, with the reason the page shows. */
export const CLOSED_DATES = {
  "2026-11-26": "Thanksgiving",
  "2026-12-24": "Christmas Eve",
  "2026-12-25": "Christmas Day",
  "2026-12-31": "New Year's Eve",
  "2027-01-01": "New Year's Day",
};

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/** The rules every hold request follows. */
export const RULES = {
  slotMinutes: 30,
  leadMinutes: 120,
  windowDays: 14,
  respondHours: 24,
  respondBeforeSlotMinutes: 60,
  maxHoldHours: 72,
  minHoldMinutes: 30,
};

/** Hold statuses. There is deliberately no "booked" status: this site never books. */
export const STATUSES = ["requested", "approved", "declined", "expired"];

const MINUTE = 60 * 1000;

/**
 * Find a service by id.
 *
 * :param id: The service id.
 * :return: The service, or null.
 */
export function serviceById(id) {
  return SERVICES.find((service) => service.id === id) || null;
}

/** The ids the schemas accept. */
export function serviceIds() {
  return SERVICES.map((service) => service.id);
}

/**
 * Format cents the way the page shows money.
 *
 * :param cents: Whole cents.
 * :return: Such as "$85.00".
 */
export function formatMoney(cents) {
  const sign = cents < 0 ? "-" : "";
  const abs = Math.abs(cents);
  return `${sign}$${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, "0")}`;
}

/**
 * Read the shop-local calendar parts of an instant.
 *
 * :param date: A Date.
 * :return: {date: "YYYY-MM-DD", time: "HH:MM", weekday: 0..6}
 */
export function localParts(date) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: SHOP_TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
    weekday: "short",
  }).formatToParts(date);
  const get = (type) => parts.find((part) => part.type === type).value;
  const weekday = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(get("weekday"));
  return { date: `${get("year")}-${get("month")}-${get("day")}`, time: `${get("hour")}:${get("minute")}`, weekday };
}

/**
 * Turn a shop-local date and time into the instant it names. Handles daylight saving:
 * it guesses with the offset at that moment, then corrects once.
 *
 * :param date: "YYYY-MM-DD".
 * :param time: "HH:MM".
 * :return: A Date, or null when that local time does not exist (a spring-forward gap).
 */
export function zonedToDate(date, time) {
  const [y, mo, d] = date.split("-").map(Number);
  const [h, mi] = time.split(":").map(Number);
  const wanted = Date.UTC(y, mo - 1, d, h, mi);
  let guess = wanted;
  for (let i = 0; i < 3; i += 1) {
    const p = localParts(new Date(guess));
    const [py, pmo, pd] = p.date.split("-").map(Number);
    const [ph, pmi] = p.time.split(":").map(Number);
    const seen = Date.UTC(py, pmo - 1, pd, ph, pmi);
    if (seen === wanted) {
      return new Date(guess);
    }
    guess += wanted - seen;
  }
  return null;
}

/**
 * Add whole days to a "YYYY-MM-DD" date.
 *
 * :param date: The date.
 * :param days: Days to add.
 * :return: The new date string.
 */
export function addDays(date, days) {
  const [y, mo, d] = date.split("-").map(Number);
  const next = new Date(Date.UTC(y, mo - 1, d + days));
  return next.toISOString().slice(0, 10);
}

function minutesOf(time) {
  const [h, m] = time.split(":").map(Number);
  return h * 60 + m;
}

function timeOf(minutes) {
  return `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
}

/**
 * Describe a date for people and models: "Tue, Dec 1, 2026".
 *
 * :param date: "YYYY-MM-DD".
 * :return: The label.
 */
export function dayLabel(date) {
  const [y, mo, d] = date.split("-").map(Number);
  return new Intl.DateTimeFormat("en-US", { timeZone: "UTC", weekday: "short", month: "short", day: "numeric", year: "numeric" }).format(new Date(Date.UTC(y, mo - 1, d)));
}

/**
 * Describe an instant in shop time: "Tue, Dec 1, 2026, 10:30 AM".
 *
 * :param instant: A Date or an ISO string.
 * :return: The label.
 */
export function instantLabel(instant) {
  const date = instant instanceof Date ? instant : new Date(instant);
  return new Intl.DateTimeFormat("en-US", { timeZone: SHOP_TIME_ZONE, weekday: "short", month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" }).format(date);
}

/**
 * The opening hours as lines the page and the agent can show.
 *
 * :return: [{day, hours}]
 */
export function hoursTable() {
  const order = [2, 3, 4, 5, 6, 0, 1];
  return order.map((weekday) => ({
    day: WEEKDAYS[weekday],
    hours: HOURS[weekday] ? `${clock(HOURS[weekday].open)} to ${clock(HOURS[weekday].close)}` : "Closed",
  }));
}

function clock(time) {
  const minutes = minutesOf(time);
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  const suffix = h >= 12 ? "PM" : "AM";
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${String(m).padStart(2, "0")} ${suffix}`;
}

/**
 * Do two half-open intervals overlap?
 */
function overlaps(aStart, aEnd, bStart, bEnd) {
  return aStart < bEnd && bStart < aEnd;
}

/**
 * The instant a slot ends for a service.
 *
 * :param start: The slot's start Date.
 * :param service: The service.
 * :return: The end Date.
 */
export function slotEnd(start, service) {
  return new Date(start.getTime() + service.minutes * MINUTE);
}

/**
 * Check that a slot start is a real, bookable time for a service, ignoring other holds.
 *
 * :param serviceId: The service id.
 * :param slotStart: An ISO instant.
 * :param now: The current Date.
 * :return: null when fine, or a reason the visitor can read.
 */
export function slotProblem(serviceId, slotStart, now) {
  const service = serviceById(serviceId);
  if (!service) {
    return "That service isn't on our list.";
  }
  const start = new Date(slotStart);
  if (Number.isNaN(start.getTime())) {
    return "That start time isn't a valid date and time.";
  }
  const local = localParts(start);
  const hours = HOURS[local.weekday];
  if (CLOSED_DATES[local.date]) {
    return `We're closed on ${dayLabel(local.date)} (${CLOSED_DATES[local.date]}).`;
  }
  if (!hours) {
    return `We're closed on ${WEEKDAYS[local.weekday]}s.`;
  }
  const startMin = minutesOf(local.time);
  if (startMin % RULES.slotMinutes !== 0 || start.getUTCSeconds() !== 0 || start.getUTCMilliseconds() !== 0) {
    return `Times start on the hour or half hour.`;
  }
  if (startMin < minutesOf(hours.open) || startMin + service.minutes > minutesOf(hours.close)) {
    return `A ${service.name.toLowerCase()} takes ${service.minutes} minutes and has to fit between ${clock(hours.open)} and ${clock(hours.close)} that day.`;
  }
  if (start.getTime() < now.getTime() + RULES.leadMinutes * MINUTE) {
    return `Holds need at least ${RULES.leadMinutes / 60} hours' notice.`;
  }
  const lastDay = addDays(localParts(now).date, RULES.windowDays);
  if (local.date > lastDay) {
    return `We take hold requests up to ${RULES.windowDays} days ahead.`;
  }
  return null;
}

/**
 * Is this slot free of approved, unexpired holds?
 *
 * :param serviceId: The service id.
 * :param slotStart: An ISO instant.
 * :param busy: [{start, end}] ISO intervals the bench is held.
 * :return: True when free.
 */
export function slotIsFree(serviceId, slotStart, busy) {
  const service = serviceById(serviceId);
  const start = new Date(slotStart);
  const end = slotEnd(start, service);
  return !busy.some((interval) => overlaps(start.getTime(), end.getTime(), new Date(interval.start).getTime(), new Date(interval.end).getTime()));
}

/**
 * List open start times for one service, day by day, across the request window.
 *
 * :param serviceId: The service id.
 * :param now: The current Date.
 * :param busy: [{start, end}] held intervals.
 * :return: [{date, label, times: [{start, time}]}], open days only.
 */
export function openSlots(serviceId, now, busy) {
  const service = serviceById(serviceId);
  if (!service) {
    return [];
  }
  const today = localParts(now).date;
  const days = [];
  for (let offset = 0; offset <= RULES.windowDays; offset += 1) {
    const date = addDays(today, offset);
    const [y, mo, d] = date.split("-").map(Number);
    const weekday = new Date(Date.UTC(y, mo - 1, d)).getUTCDay();
    const hours = HOURS[weekday];
    if (!hours || CLOSED_DATES[date]) {
      continue;
    }
    const times = [];
    for (let m = minutesOf(hours.open); m + service.minutes <= minutesOf(hours.close); m += RULES.slotMinutes) {
      const start = zonedToDate(date, timeOf(m));
      if (!start) {
        continue;
      }
      const iso = start.toISOString();
      if (slotProblem(serviceId, iso, now) === null && slotIsFree(serviceId, iso, busy)) {
        times.push({ start: iso, time: clock(timeOf(m)) });
      }
    }
    if (times.length) {
      days.push({ date: date, label: dayLabel(date), times: times });
    }
  }
  return days;
}

/**
 * When the owner has to answer a new request by.
 *
 * :param slotStart: The slot's ISO start.
 * :param now: When the request arrives.
 * :return: The ISO deadline.
 */
export function respondBy(slotStart, now) {
  const byWindow = now.getTime() + RULES.respondHours * 60 * MINUTE;
  const bySlot = new Date(slotStart).getTime() - RULES.respondBeforeSlotMinutes * MINUTE;
  return new Date(Math.min(byWindow, bySlot)).toISOString();
}

/**
 * The hold-until time the owner's form suggests: 48 hours, or one hour before the slot.
 *
 * :param slotStart: The slot's ISO start.
 * :param now: The current Date.
 * :return: The ISO suggestion, rounded down to the half hour.
 */
export function suggestedHoldUntil(slotStart, now) {
  const latest = Math.min(now.getTime() + 48 * 60 * MINUTE, new Date(slotStart).getTime() - 60 * MINUTE);
  const floor = Math.floor(latest / (30 * MINUTE)) * 30 * MINUTE;
  return new Date(Math.max(floor, now.getTime() + RULES.minHoldMinutes * MINUTE)).toISOString();
}

/**
 * Check the hold-until time an owner picked.
 *
 * :param holdUntil: The ISO instant.
 * :param slotStart: The slot's ISO start.
 * :param now: The current Date.
 * :return: null when fine, or the reason.
 */
export function holdUntilProblem(holdUntil, slotStart, now) {
  const until = new Date(holdUntil);
  if (Number.isNaN(until.getTime())) {
    return "The hold-until time isn't a valid date and time.";
  }
  if (until.getTime() < now.getTime() + RULES.minHoldMinutes * MINUTE) {
    return `A hold has to last at least ${RULES.minHoldMinutes} minutes from now.`;
  }
  if (until.getTime() > now.getTime() + RULES.maxHoldHours * 60 * MINUTE) {
    return `A hold can last at most ${RULES.maxHoldHours} hours.`;
  }
  if (until.getTime() > new Date(slotStart).getTime()) {
    return "A hold has to end by the time the slot starts.";
  }
  return null;
}

/**
 * Work out a stored hold's status right now. Expiry is lazy: a request nobody answered,
 * or an approved hold whose time ran out, reads as expired.
 *
 * :param hold: The stored record with status, respondBy and holdUntil.
 * :param now: The current Date.
 * :return: {status, expiredBecause}
 */
export function currentStatus(hold, now) {
  if (hold.status === "requested" && new Date(hold.respondBy).getTime() <= now.getTime()) {
    return { status: "expired", expiredBecause: "no_answer" };
  }
  if (hold.status === "approved" && new Date(hold.holdUntil).getTime() <= now.getTime()) {
    return { status: "expired", expiredBecause: "hold_ended" };
  }
  return { status: hold.status, expiredBecause: hold.expiredBecause || null };
}

/**
 * Explain a status in one plain sentence.
 *
 * :param hold: A public hold view.
 * :return: The sentence.
 */
export function statusSentence(hold) {
  switch (hold.status) {
    case "requested":
      return `Waiting for the owner. They answer by ${instantLabel(hold.respondBy)}, or the request expires.`;
    case "approved":
      return `The owner approved it. The bench is held for you until ${instantLabel(hold.holdUntil)}. Call or drop in before then to turn it into a repair. This site doesn't book.`;
    case "declined":
      return hold.declineReason ? `The owner declined: ${hold.declineReason}` : "The owner declined it.";
    case "expired":
      return hold.expiredBecause === "hold_ended"
        ? "The hold ran out. The time is open to others again."
        : "Nobody answered in time, so the request expired. Nothing is held.";
    default:
      return "Unknown status.";
  }
}

/** Contact must be an email or a phone number with 10 to 15 digits. */
export function contactProblem(contact) {
  const value = String(contact || "").trim();
  if (!value) {
    return "Add a phone number or email so the owner can reach you.";
  }
  if (value.includes("@")) {
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value) ? null : "That email doesn't look right.";
  }
  if (/[^0-9+().\-\s]/.test(value)) {
    return "A phone number can only have digits, spaces, dashes, dots, brackets and a plus.";
  }
  const digits = value.replace(/\D/g, "");
  return digits.length >= 10 && digits.length <= 15 ? null : "A phone number needs 10 to 15 digits.";
}

/**
 * Check the visitor's own details for a request.
 *
 * :param details: {name, contact, note}
 * :return: Errors by field, empty when all is fine.
 */
export function detailErrors(details) {
  const errors = {};
  const name = String(details.name || "").trim();
  if (!name) {
    errors.name = "Add your name.";
  } else if (name.length > 80) {
    errors.name = "Keep your name under 80 characters.";
  }
  const contact = contactProblem(details.contact);
  if (contact) {
    errors.contact = contact;
  }
  if (String(details.note || "").length > 300) {
    errors.note = "Keep the note under 300 characters.";
  }
  return errors;
}

/**
 * Tidy a hold code someone typed or pasted: trim, upper-case, and turn any dash-like
 * character (models often write a non-breaking hyphen) into a plain hyphen.
 *
 * :param code: The typed code.
 * :return: The normalized code.
 */
export function normalizeCode(code) {
  return String(code ?? "").trim().toUpperCase().replace(/[\u2010-\u2015\u2212\uFE58\uFE63\uFF0D\s]+/g, (m) => (/\s/.test(m) ? "" : "-"));
}
