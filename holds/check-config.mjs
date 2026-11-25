// Checks a site's hold-config.json against holds/hold-config.schema.json, plus the few
// rules a schema can't say (the default item exists, ids are unique, a day opens before
// it closes, the time zone is real). scripts/sync-holds.mjs runs it before copying the
// capability into a site, so a broken config never reaches a page or a server.
//   node holds/check-config.mjs library/public/hold-config.json
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const SCHEMA = JSON.parse(readFileSync(new URL("./hold-config.schema.json", import.meta.url), "utf8"));

function typeOf(value) {
  if (value === null) return "null";
  if (Array.isArray(value)) return "array";
  if (Number.isInteger(value)) return "integer";
  return typeof value;
}

/** The subset of JSON Schema the config schema uses. */
function walk(schema, value, at, out) {
  const types = schema.type ? [].concat(schema.type) : null;
  const t = typeOf(value);
  if (types && !types.includes(t) && !(t === "integer" && types.includes("number"))) {
    out.push(`${at}: should be ${types.join(" or ")}, not ${t}`);
    return;
  }
  if (t === "null") return;
  if (schema.enum && !schema.enum.includes(value)) out.push(`${at}: should be one of ${schema.enum.join(", ")}`);
  if (t === "string") {
    if (schema.minLength != null && value.length < schema.minLength) out.push(`${at}: too short (at least ${schema.minLength})`);
    if (schema.maxLength != null && value.length > schema.maxLength) out.push(`${at}: too long (at most ${schema.maxLength})`);
    if (schema.pattern && !new RegExp(schema.pattern).test(value)) out.push(`${at}: doesn't match ${schema.pattern}`);
  }
  if (t === "integer") {
    if (schema.minimum != null && value < schema.minimum) out.push(`${at}: at least ${schema.minimum}`);
    if (schema.maximum != null && value > schema.maximum) out.push(`${at}: at most ${schema.maximum}`);
  }
  if (t === "array") {
    if (schema.minItems != null && value.length < schema.minItems) out.push(`${at}: needs at least ${schema.minItems} entries`);
    if (schema.maxItems != null && value.length > schema.maxItems) out.push(`${at}: at most ${schema.maxItems} entries`);
    if (schema.items) value.forEach((v, i) => walk(schema.items, v, `${at}[${i}]`, out));
  }
  if (t === "object") {
    for (const key of schema.required || []) if (!(key in value)) out.push(`${at}: missing "${key}"`);
    for (const [key, v] of Object.entries(value)) {
      if (schema.propertyNames?.pattern && !new RegExp(schema.propertyNames.pattern).test(key)) out.push(`${at}: key "${key}" doesn't match ${schema.propertyNames.pattern}`);
      if (schema.properties && key in schema.properties) walk(schema.properties[key], v, `${at}.${key}`, out);
      else if (schema.additionalProperties === false) out.push(`${at}: unknown key "${key}"`);
      else if (typeof schema.additionalProperties === "object") walk(schema.additionalProperties, v, `${at}.${key}`, out);
    }
  }
}

/**
 * Every problem with a config, as plain lines. Empty means it's fine.
 *
 * :param config: The parsed hold-config.json.
 * :return: [string]
 */
export function configProblems(config) {
  const out = [];
  walk(SCHEMA, config, "config", out);
  if (out.length) return out;
  const ids = config.items.map((i) => i.id);
  if (new Set(ids).size !== ids.length) out.push("config.items: ids must be unique");
  if (!ids.includes(config.defaultItem)) out.push(`config.defaultItem: "${config.defaultItem}" isn't one of the items`);
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: config.timeZone });
  } catch {
    out.push(`config.timeZone: "${config.timeZone}" isn't a time zone`);
  }
  const open = config.hours.filter(Boolean);
  if (!open.length) out.push("config.hours: open at least one day");
  config.hours.forEach((h, i) => {
    if (h && h.open >= h.close) out.push(`config.hours[${i}]: opens at ${h.open} but closes at ${h.close}`);
  });
  const longest = Math.max(...open.map((h) => (Number(h.close.slice(0, 2)) * 60 + Number(h.close.slice(3))) - (Number(h.open.slice(0, 2)) * 60 + Number(h.open.slice(3)))));
  for (const item of config.items) {
    if (item.minutes > longest) out.push(`config.items: ${item.id} takes ${item.minutes} minutes, longer than any open day`);
  }
  for (const [date] of Object.entries(config.closedDates)) {
    if (Number.isNaN(Date.parse(`${date}T12:00:00Z`))) out.push(`config.closedDates: ${date} isn't a real date`);
  }
  if (config.rules.minHoldMinutes > config.rules.maxHoldHours * 60) out.push("config.rules: minHoldMinutes is longer than maxHoldHours");
  return out;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  let bad = 0;
  for (const file of process.argv.slice(2)) {
    const problems = configProblems(JSON.parse(readFileSync(file, "utf8")));
    console.log(problems.length ? `${file}:\n  ${problems.join("\n  ")}` : `${file}: fine`);
    bad += problems.length;
  }
  process.exit(bad ? 1 : 0);
}
