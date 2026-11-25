// Calls a hold site's handlers directly, the way a Pages Function would. The shop's by
// default; pass makeEnv({ handleApi }) for another site's copy of holds/server.
import { TestD1 } from "./d1.mjs";
import { handleApi } from "../../shop/server/api.js";

export const ORIGIN = "https://shop.test";
export const PASSCODE = "test-passcode-1234";

export function makeEnv(extra = {}) {
  return { DB: new TestD1(), OWNER_PASSCODE: PASSCODE, SESSION_SECRET: "a-test-secret-that-is-long-enough-0123456789", ...extra };
}

let ipCounter = 0;
export function freshIp() {
  ipCounter += 1;
  return `203.0.113.${ipCounter % 250}`;
}

export async function call(env, now, method, path, body, headers = {}) {
  const init = { method: method, headers: { "CF-Connecting-IP": headers.ip || "198.51.100.7", Origin: ORIGIN, ...headers } };
  delete init.headers.ip;
  if (body !== undefined) {
    init.body = typeof body === "string" ? body : JSON.stringify(body);
    init.headers["Content-Type"] = "application/json";
  }
  const response = await (env.handleApi || handleApi)(new Request(`${ORIGIN}${path}`, init), env, now);
  const text = await response.text();
  let data = null;
  try {
    data = JSON.parse(text);
  } catch {
    data = text;
  }
  return { status: response.status, data: data, headers: response.headers };
}

export function rid(n = Math.random()) {
  return `req-${String(n).replace(/\D/g, "").padEnd(20, "0").slice(0, 24)}`;
}

export async function ownerToken(env, now) {
  const r = await call(env, now, "POST", "/api/owner/session", { passcode: PASSCODE }, { ip: freshIp() });
  return r.data.token;
}
