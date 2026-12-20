// The app at the site's root: / shows the app itself with no redirect, its other entries come back to /, and /app/,
// where its files and installed copies are, keeps serving the same page and the worker that controls both addresses.
import { exports } from "cloudflare:workers";
import { describe, expect, it, vi } from "vitest";
import { release } from "../../site/js/release-config.js";
import worker from "../src/index.js";

const ORIGIN = "https://landing.test";
const request = (path, init = {}) => exports.default.fetch(ORIGIN + path, { redirect: "manual", ...init });
const SEARCH = "?diag&from=one%2Btwo&x=1&x=2";

describe("the app at the root", () => {
  it("shows the app's page at / with no redirect, the same page as at /app/", async () => {
    const root = await request("/" + SEARCH);
    const folder = await request("/app/");
    expect(root.status).toBe(200);
    expect(root.headers.get("Location")).toBeNull();
    const html = await root.text();
    expect(html).toBe(await folder.text());
    expect(html).toContain("<title>App fixture</title>");
    expect(html).toContain('<base href="/app/" />');
  });

  it("gives / the app's own policy, isolation and permissions, with no analytics", async () => {
    const root = await request("/");
    const folder = await request("/app/");
    for (const name of [
      "Content-Security-Policy",
      "Cross-Origin-Opener-Policy",
      "Cross-Origin-Embedder-Policy",
      "Permissions-Policy",
      "Cache-Control",
      "Referrer-Policy",
    ]) {
      expect(root.headers.get(name), name).toBe(folder.headers.get(name));
    }
    const policy = root.headers.get("Content-Security-Policy");
    expect(policy).toContain("base-uri 'self'");
    expect(policy).not.toMatch(/googletagmanager|google-analytics|cloudflareinsights|https:/);
    expect(root.headers.get("Permissions-Policy")).toBe("camera=(self), microphone=(self), geolocation=()");
    expect(root.headers.get("Cache-Control")).toContain("no-transform");
    expect(root.headers.get("Set-Cookie")).toBeNull();
    expect(await root.text()).not.toMatch(/googletagmanager|cloudflareinsights|tag-manager|signup-form|app-links/);
  });

  it("asks the assets for the page in the app's folder, whatever the query, and logs no view", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const assets = { fetch: vi.fn(async () => new Response("page")) };
    try {
      for (const method of ["GET", "HEAD"]) {
        const response = await worker.fetch(new Request(ORIGIN + "/" + SEARCH, { method }), { ASSETS: assets }, {});
        expect(await response.text()).toBe("page");
      }
      expect(assets.fetch.mock.calls.map(([asset]) => [asset.method, asset.url])).toEqual([
        ["GET", ORIGIN + "/app/"],
        ["HEAD", ORIGIN + "/app/"],
      ]);
      expect(log).not.toHaveBeenCalled();
    } finally {
      log.mockRestore();
    }
  });

  it("sends the app's other entries to the root, with the query", async () => {
    for (const path of ["/index.html", "/en", "/en/", "/en/index.html"]) {
      const response = await request(path + SEARCH);
      expect(response.status, path).toBe(302);
      expect(response.headers.get("Location")).toBe(ORIGIN + "/" + SEARCH);
      expect(response.headers.get("Cache-Control")).toContain("no-store");
      expect(response.headers.get("Referrer-Policy")).toBe("no-referrer");
      expect(await response.text()).toBe("");
    }
  });

  it("keeps /app/ for installed copies and old links, without a redirect", async () => {
    for (const path of ["/app/", "/app/" + SEARCH]) {
      const response = await request(path);
      expect(response.status, path).toBe(200);
      expect(response.headers.get("Permissions-Policy")).toContain("camera=(self)");
    }
  });

  it("lets the app's worker control the whole origin, and leaves the root's own worker in place", async () => {
    const appWorker = await request("/app/sw.js");
    expect(appWorker.status).toBe(200);
    expect(appWorker.headers.get("Service-Worker-Allowed")).toBe("/");
    const rootWorker = await request("/sw.js");
    expect(rootWorker.headers.get("Service-Worker-Allowed")).toBeNull();
    expect(await rootWorker.text()).toContain("self.registration.unregister()");
  });

  it("installs from the root: the manifests open and cover /, with the same id", async () => {
    const manifest = await (await request("/app/manifest.json")).json();
    expect(manifest).toMatchObject({ id: "./", start_url: "/", scope: "/" });
    expect((await request("/manifest.json")).status).toBe(404);
  });

  it("keeps the presentation, the downloads and their analytics at their own addresses", async () => {
    const downloads = release.downloads ? ["/downloads/", "/en/downloads/"] : [];
    for (const path of ["/info/", "/en/info/", ...downloads]) {
      const response = await request(path);
      expect(response.status, path).toBe(200);
      expect(response.headers.get("Content-Security-Policy")).toContain("googletagmanager");
      expect(response.headers.get("Cross-Origin-Embedder-Policy")).toBeNull();
      expect(await response.text()).toContain("tag-manager.js");
    }
  });
});
