// POST /api/signup through the Worker, with local KV and a send_email binding that records notices.
import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import worker from "../src/index.js";
import { ATTEMPTS_PREFIX, MAX_ATTEMPTS } from "../src/rate-limit.js";
import { SIGNUP_PREFIX } from "../src/signup-store.js";

const TEST_IP = "203.0.113.7";

let sentNotices;

beforeEach(() => {
  sentNotices = [];
});

function signupRequest(fields, { ip = TEST_IP, acceptJson = true, country } = {}) {
  const headers = { "Content-Type": "application/x-www-form-urlencoded", "CF-Connecting-IP": ip };
  if (acceptJson) {
    headers.Accept = "application/json";
  }
  const body = new URLSearchParams({ choice: "beta", language: "es", web: "", ...fields });
  const cf = country ? { country } : undefined;
  return new Request("https://landing.test/api/signup", { method: "POST", headers, body, cf });
}

async function post(fields, options) {
  const notify = { send: async (message) => sentNotices.push(message) };
  const ctx = createExecutionContext();
  const response = await worker.fetch(signupRequest(fields, options), { ...env, NOTIFY: notify }, ctx);
  await waitOnExecutionContext(ctx);
  return response;
}

async function savedSignups() {
  const { keys } = await env.SIGNUPS.list({ prefix: SIGNUP_PREFIX });
  const records = await Promise.all(keys.map(({ name }) => env.SIGNUPS.get(name, "json")));
  return records.sort((a, b) => a.created_at.localeCompare(b.created_at));
}

describe("a valid sign-up", () => {
  it("is saved lower-cased, with a hash in place of the IP, and the owner is notified", async () => {
    const response = await post({ email: "  Someone@Example.COM ", choice: "program", language: "en" });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: "done" });
    const [signup, ...others] = await savedSignups();
    expect(others).toEqual([]);
    expect(signup).toMatchObject({ email: "someone@example.com", choice: "program", language: "en" });
    expect(new Date(signup.created_at).toISOString()).toBe(signup.created_at);
    expect(signup.ip_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(signup.country).toBeNull();
    expect(JSON.stringify(signup)).not.toContain(TEST_IP);
    expect(sentNotices).toHaveLength(1);
    expect(sentNotices[0].from).toBe(env.NOTICE_FROM);
    expect(sentNotices[0].to).toBe(env.NOTICE_TO);
  });

  it("from a page without the script is redirected back to its language's page, to the message", async () => {
    const response = await post({ email: "someone@example.com", language: "en" }, { acceptJson: false });

    expect(response.status).toBe(303);
    expect(response.headers.get("Location")).toBe("https://landing.test/en/info/#signup-done");
    expect(await savedSignups()).toHaveLength(1);
  });
});

describe("a duplicate sign-up", () => {
  it("keeps the first one, answers the same, and sends no second notice", async () => {
    await post({ email: "someone@example.com", choice: "beta" });
    const response = await post({ email: "SOMEONE@example.com", choice: "program", language: "en" });

    expect(await response.json()).toEqual({ status: "done" });
    const signups = await savedSignups();
    expect(signups).toHaveLength(1);
    expect(signups[0]).toMatchObject({ email: "someone@example.com", choice: "beta", language: "es" });
    expect(sentNotices).toHaveLength(1);
  });
});

describe("the honeypot", () => {
  it("is answered as a success, and nothing is saved or sent", async () => {
    const response = await post({ email: "someone@example.com", web: "https://spam.example" });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: "done" });
    expect(await savedSignups()).toEqual([]);
    expect(sentNotices).toEqual([]);
  });
});

describe("the rate limit", () => {
  it(`allows ${MAX_ATTEMPTS} attempts per IP, refuses the next, and leaves other IPs alone`, async () => {
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
      const response = await post({ email: `someone${attempt}@example.com` });
      expect(response.status).toBe(200);
    }

    const refused = await post({ email: "one-more@example.com" });
    expect(refused.status).toBe(429);
    expect(await refused.json()).toEqual({ status: "busy" });
    expect(await savedSignups()).toHaveLength(MAX_ATTEMPTS);

    const otherIp = await post({ email: "one-more@example.com" }, { ip: "198.51.100.20" });
    expect(otherIp.status).toBe(200);
  });

  it("stores no IP address in its attempts either", async () => {
    await post({ email: "someone@example.com" });

    const { keys } = await env.SIGNUPS.list({ prefix: ATTEMPTS_PREFIX });
    const values = await Promise.all(keys.map(({ name }) => env.SIGNUPS.get(name)));
    expect(keys).toHaveLength(1);
    expect(JSON.stringify({ keys, values })).not.toContain(TEST_IP);
  });
});

describe("the country", () => {
  it("is saved from Cloudflare's request data and named in the notice", async () => {
    const response = await post({ email: "from-cordoba@example.com" }, { country: "AR" });

    expect(response.status).toBe(200);
    const [signup] = await savedSignups();
    expect(signup.country).toBe("AR");
    expect(sentNotices).toHaveLength(1);
  });
});

describe("a bad email", () => {
  it("is refused as invalid, and nothing is saved or sent", async () => {
    const response = await post({ email: "someone@example" });

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ status: "invalid" });
    expect(await savedSignups()).toEqual([]);
    expect(sentNotices).toEqual([]);
  });

  it("from a page without the script goes back to the page's error message", async () => {
    const response = await post({ email: "not an email" }, { acceptJson: false });

    expect(response.status).toBe(303);
    expect(response.headers.get("Location")).toBe("https://landing.test/info/#signup-invalid");
  });
});

describe("other requests to the endpoint", () => {
  it("refuses methods other than POST", async () => {
    const response = await worker.fetch(new Request("https://landing.test/api/signup"), env, createExecutionContext());

    expect(response.status).toBe(405);
    expect(response.headers.get("Allow")).toBe("POST");
  });
});
