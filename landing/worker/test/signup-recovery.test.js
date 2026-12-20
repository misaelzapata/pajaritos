import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterEach, describe, expect, it, vi } from "vitest";
import worker from "../src/index.js";
import { MAX_ATTEMPTS } from "../src/rate-limit.js";
import { SIGNUP_PREFIX } from "../src/signup-store.js";

afterEach(() => vi.restoreAllMocks());

function request({ email = "fixture@example.com", language = "en", json = true } = {}) {
  return new Request("https://landing.test/api/signup", {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      "CF-Connecting-IP": "203.0.113.7",
      Accept: json ? "application/json" : "text/html",
    },
    body: new URLSearchParams({ email, language, choice: "beta", web: "" }),
  });
}

async function submit(options = {}, overrides = {}) {
  const ctx = createExecutionContext();
  const response = await worker.fetch(request(options), { ...env, NOTIFY: { send: async () => {} }, ...overrides }, ctx);
  await waitOnExecutionContext(ctx);
  return response;
}

function unavailableSignups() {
  return {
    get: (...args) => env.SIGNUPS.get(...args),
    list: (...args) => env.SIGNUPS.list(...args),
    put: (key, ...args) => {
      if (key.startsWith(SIGNUP_PREFIX)) throw new Error("fixture storage unavailable");
      return env.SIGNUPS.put(key, ...args);
    },
  };
}

describe("sign-up recovery", () => {
  it("reports a storage failure without a false success, then accepts a retry", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const send = vi.fn(async () => {});
    const failed = await submit({}, { SIGNUPS: unavailableSignups(), NOTIFY: { send } });
    expect(failed.status).toBe(500);
    expect(await failed.json()).toEqual({ status: "failed" });
    expect(failed.headers.get("Cache-Control")).toBe("no-store");
    expect(await env.SIGNUPS.get(SIGNUP_PREFIX + "fixture@example.com")).toBeNull();
    expect(send).not.toHaveBeenCalled();

    const retried = await submit({}, { NOTIFY: { send } });
    expect(retried.status).toBe(200);
    expect(await retried.json()).toEqual({ status: "done" });
    expect(await env.SIGNUPS.get(SIGNUP_PREFIX + "fixture@example.com", "json"))
      .toMatchObject({ email: "fixture@example.com", choice: "beta", language: "en" });
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("keeps a saved sign-up when email delivery fails and avoids a duplicate notice", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const send = vi.fn(async () => { throw new Error("fixture mail unavailable"); });
    const saved = await submit({}, { NOTIFY: { send } });
    expect(saved.status).toBe(200);
    expect(await saved.json()).toEqual({ status: "done" });
    const first = await env.SIGNUPS.get(SIGNUP_PREFIX + "fixture@example.com");
    expect(first).not.toBeNull();
    const repeated = await submit({}, { NOTIFY: { send } });
    expect(await repeated.json()).toEqual({ status: "done" });
    expect(await env.SIGNUPS.get(SIGNUP_PREFIX + "fixture@example.com")).toBe(first);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it.each(["es", "en"])("returns storage errors to the %s page without JavaScript", async (language) => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const failed = await submit({ json: false, language }, { SIGNUPS: unavailableSignups() });
    expect(failed.status).toBe(303);
    expect(failed.headers.get("Location"))
      .toBe(`https://landing.test/${language === "en" ? "en/" : ""}info/#signup-failed`);
  });

  it.each(["es", "en"])("returns rate limits to the %s page without JavaScript", async (language) => {
    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
      expect((await submit({ email: `fixture-${attempt}@example.com`, language })).status).toBe(200);
    }
    const limited = await submit({ json: false, language });
    expect(limited.status).toBe(303);
    expect(limited.headers.get("Location"))
      .toBe(`https://landing.test/${language === "en" ? "en/" : ""}info/#signup-busy`);
    expect(await env.SIGNUPS.get(SIGNUP_PREFIX + "fixture@example.com")).toBeNull();
  });

});
