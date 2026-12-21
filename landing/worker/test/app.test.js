// The release app under /app/, the policy under which it runs, and the retired test copy that leads to it.
import { exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";

const request = (path) => exports.default.fetch(`https://landing.test${path}`, { redirect: "manual" });

describe("the public app", () => {
  it("isolates only the app and confines Blob script imports to the finder worker", async () => {
    const landing = await request("/info/");
    const app = await request("/");
    const finder = await request("/app/finder-worker.js");
    expect(finder.status).toBe(200);
    for (const response of [app, finder, await request("/app/sw.js")]) {
      expect(response.headers.get("Cross-Origin-Opener-Policy")).toBe("same-origin");
      expect(response.headers.get("Cross-Origin-Embedder-Policy")).toBe("require-corp");
    }
    expect(landing.headers.get("Cross-Origin-Opener-Policy")).toBeNull();
    expect(landing.headers.get("Cross-Origin-Embedder-Policy")).toBeNull();
    expect(app.headers.get("Content-Security-Policy")).not.toMatch(/script-src [^;]*blob:/);
    expect(finder.headers.get("Content-Security-Policy")).toMatch(/script-src [^;]*blob:/);
    expect(finder.headers.get("Content-Security-Policy")).not.toContain(",");
  });

  it("serves the release at the root, without the presentation's form or analytics", async () => {
    const response = await request("/");
    const html = await response.text();

    expect(response.status).toBe(200);
    expect(html).toContain("<title>App fixture</title>");
    expect(html).toContain('rel="manifest" href="manifest.json"');
    expect(html).not.toMatch(/googletagmanager|cloudflareinsights|signup-form|app-links/);
    expect(response.headers.get("Cache-Control")).toContain("no-transform");
    expect(response.headers.get("Set-Cookie")).toBeNull();
    expect(response.headers.get("X-Robots-Tag")).toBeNull();
    expect((await request("/app/js/tag-manager.js")).status).toBe(404);
  });

  it("permits the camera, microphone, workers, local models and the release's inline script", async () => {
    const response = await request("/");
    const policy = response.headers.get("Content-Security-Policy");

    expect(response.headers.get("Permissions-Policy")).toBe("camera=(self), microphone=(self), geolocation=()");
    expect(response.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(response.headers.get("Referrer-Policy")).toBe("no-referrer");
    expect(policy).toContain("default-src 'none'");
    expect(policy).toMatch(/script-src 'self' 'wasm-unsafe-eval' 'sha256-[^']+'/);
    expect(policy).toContain("worker-src 'self'");
    expect(policy).toContain("connect-src 'self'");
    expect(policy).toContain("manifest-src 'self'");
    expect(policy).toContain("frame-ancestors 'none'");
    expect(policy).not.toMatch(/googletagmanager|google-analytics|cloudflareinsights|https:/);
  });

  it("serves the app's manifest, service worker and model under /app/, the folder its worker's files are in", async () => {
    const [manifest, worker, model] = await Promise.all([
      request("/app/manifest.json"),
      request("/app/sw.js"),
      request("/app/models/model.json"),
    ]);

    expect(manifest.status).toBe(200);
    expect(await manifest.json()).toMatchObject({ start_url: "/", scope: "/" });
    expect(worker.status).toBe(200);
    expect(worker.headers.get("Content-Type")).toContain("javascript");
    expect(worker.headers.get("Content-Security-Policy")).toContain("'wasm-unsafe-eval'");
    expect(worker.headers.get("Service-Worker-Allowed")).toBe("/");
    expect(model.status).toBe(200);
    expect(await model.json()).toEqual({ name: "fixture" });
  });

  it("keeps every file below the app's folder out of search results, still served to the pages", async () => {
    for (const path of ["/app/manifest.json", "/app/sw.js", "/app/models/model.json", "/app/finder-worker.js",
      "/app/js/env.js", "/app/licencias", "/app/multivista/sw.js", "/app/multivista/_art/wordmark.svg"]) {
      const response = await request(path);
      expect(response.status, path).toBe(200);
      expect(response.headers.get("X-Robots-Tag"), path).toBe("noindex");
    }
  });

  it("sends every address of the retired test copy, /_/dev/, to the same page or file of the public app", async () => {
    for (const method of ["GET", "HEAD", "POST"]) {
      for (const [path, target] of [
        ["/_/dev", "/"],
        ["/_/dev/", "/"],
        ["/_/dev/multivista/", "/multivista/"],
        ["/_/dev/sw.js?check=1", "/app/sw.js?check=1"],
        ["/_/dev/models/birds_ar.json", "/app/models/birds_ar.json"],
      ]) {
        const response = await exports.default.fetch(`https://landing.test${path}`, { method, redirect: "manual" });
        expect(response.status).toBe(302);
        expect(response.headers.get("Location")).toBe(`https://landing.test${target}`);
        expect(response.headers.get("Set-Cookie")).toBeNull();
      }
    }
    expect((await request("/_/devices")).status).toBe(404);
  });
});
