import { createExecutionContext } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { describe, expect, it, vi } from "vitest";
import worker from "../src/index.js";
import { SIGNUP_PREFIX } from "../src/signup-store.js";

describe("the sign-up endpoint's methods", () => {
  it.each(["GET", "HEAD", "PUT", "PATCH", "DELETE", "OPTIONS"])(
    "refuses %s without forwarding it to static assets or storage", async (method) => {
      const assets = { fetch: vi.fn() };
      const response = await worker.fetch(new Request("https://landing.test/api/signup", { method }),
        { ...env, ASSETS: assets }, createExecutionContext());
      expect(response.status).toBe(405);
      expect(response.headers.get("Allow")).toBe("POST");
      expect(assets.fetch).not.toHaveBeenCalled();
      expect((await env.SIGNUPS.list({ prefix: SIGNUP_PREFIX })).keys).toEqual([]);
    },
  );
});
