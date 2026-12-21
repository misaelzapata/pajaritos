// Multivista at /multivista/: its page and its own files answer there from the app's folder, under the app's policy,
// the names on its page reach the same files as from its former address, which moves there for good, and search
// engines leave the page out.
import { env, exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";

const ORIGIN = "https://landing.test";
const PAGE = ORIGIN + "/multivista/";
const FORMER = ORIGIN + "/app/multivista/";
const request = (path, init = {}) => exports.default.fetch(ORIGIN + path, { redirect: "manual", ...init });
const sha256 = async (text) =>
  btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)))));

// The addresses a page names in its markup and inline imports, outside other sites.
function names(html) {
  const found = [...html.matchAll(/\b(?:href|src)="([^"]+)"|\bimport\("([^"]+)"\)/g)].map((m) => m[1] ?? m[2]);
  return found.filter((name) => !/^https?:/.test(name));
}

describe("Multivista at /multivista/", () => {
  it("shows the viewer's page there with the app's policy, its inline script and styles included", async () => {
    const response = await request("/multivista/");
    const html = await response.text();
    expect(response.status).toBe(200);
    expect(html).toContain("<title>Viewer fixture</title>");
    const policy = response.headers.get("Content-Security-Policy");
    expect(policy).toContain("default-src 'none'");
    expect(policy).not.toMatch(/googletagmanager|https:/);
    expect(response.headers.get("Cross-Origin-Embedder-Policy")).toBe("require-corp");
    for (const [, content] of html.matchAll(/<(?:script|style)\b[^>]*>([^<]+)<\/(?:script|style)>/g)) {
      expect(policy).toContain(`'sha256-${await sha256(content)}'`);
    }
  });

  it("names itself as its one address and keeps out of search results", async () => {
    const response = await request("/multivista/");
    const html = await response.text();
    expect(html).toContain('<link rel="canonical" href="https://pajaritos.app/multivista/">');
    expect(html).toContain('<meta name="robots" content="noindex">');
    expect(response.headers.get("X-Robots-Tag")).toBe("noindex");
  });

  it("loads every file its page names from /multivista/ as it did from /app/multivista/", async () => {
    const html = await (await request("/multivista/")).text();
    const named = names(html);
    expect(named).toEqual(expect.arrayContaining(["/app/js/env.js", "_art/wordmark.svg", "./", "/app/licencias.html",
      "./js/start.js"]));
    expect(html).not.toMatch(/["']\.\.\//);
    // The same answer: the file, or the same redirect the site's files give (a page's file name to its address).
    for (const name of named) {
      const now = await request(new URL(name, PAGE).pathname);
      const before = await env.ASSETS.fetch(new URL(name, FORMER), { redirect: "manual" });
      expect([200, 307], name).toContain(now.status);
      expect(now.status, name).toBe(before.status);
      expect(now.headers.get("Location"), name).toBe(before.headers.get("Location"));
      expect(await now.text(), name).toBe(await before.text());
    }
  });

  it("registers its relay worker beside the page, with the same file as before", async () => {
    const here = await request("/multivista/sw.js?check=1");
    const before = await env.ASSETS.fetch(FORMER + "sw.js");
    expect(here.status).toBe(200);
    expect(here.headers.get("Content-Type")).toContain("javascript");
    expect(here.headers.get("Service-Worker-Allowed")).toBeNull();
    expect(await here.text()).toBe(await before.text());
  });

  it("leaves the computer's paths to the relay, as before: unanswered by the site", async () => {
    for (const path of ["_app/species?country=AR", "_status"]) {
      expect((await request("/multivista/" + path)).status, path).toBe(404);
      expect((await env.ASSETS.fetch(FORMER + path)).status, path).toBe(404);
    }
  });

  it("sends its former addresses there for good, with the query; the browser keeps the fragment", async () => {
    for (const method of ["GET", "HEAD"]) {
      for (const path of ["/app/multivista", "/app/multivista/", "/app/multivista/index.html", "/multivista",
        "/multivista/index.html"]) {
        for (const search of ["", "?day=hoy", "?a=1&b=two%20words"]) {
          const response = await request(path + search, { method });
          expect(response.status, path + search).toBe(301);
          expect(response.headers.get("Location")).toBe(PAGE + search);
          expect(response.headers.get("Cache-Control")).toContain("no-store");
        }
      }
    }
  });
});
