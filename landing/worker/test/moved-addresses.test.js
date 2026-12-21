// Entry points used by bookmarks, installed apps, QR codes, search engines and the public site.
import { describe, expect, it } from "vitest";
import { movedTo, pageAsset, presentationPage } from "../src/moved-addresses.js";

const permanent = (address) => ({ address, status: 301 });
const temporary = (address) => ({ address, status: 302 });

describe("pageAsset", () => {
  it("shows the app's page at the root and Multivista's page and files at /multivista/, from the app's folder", () => {
    expect(pageAsset("/")).toBe("/app/");
    expect(pageAsset("/multivista/")).toBe("/app/multivista/");
    expect(pageAsset("/multivista/sw.js")).toBe("/app/multivista/sw.js");
    expect(pageAsset("/multivista/_art/wordmark.webp")).toBe("/app/multivista/_art/wordmark.webp");
    expect(pageAsset("/multivista/_app/species")).toBe("/app/multivista/_app/species");
  });

  it("leaves every other address to its own file", () => {
    for (const path of ["/app/", "/app/multivista/", "/index.html", "/en/", "/info/", "/downloads/", "/sw.js",
      "/app/sw.js", "/multivista", "/multivistas/"]) {
      expect(pageAsset(path), path).toBeNull();
    }
  });
});

describe("presentationPage", () => {
  it("maps each language to its information page", () => {
    for (const page of ["/info/", "/en/info/"]) {
      expect(presentationPage(page)).toBe(page);
      expect(presentationPage(page.slice(0, -1))).toBe(page);
    }
  });

  it("is no page for anything else", () => {
    for (const path of ["/", "/en/", "/en", "/index.html", "/app/", "/info/css/landing.css", "/multivista/", "/_/dev/", "/sw.js"]) {
      expect(presentationPage(path)).toBeNull();
    }
  });
});

describe("movedTo", () => {
  it("sends the two pages' addresses in the app's folder to their clean addresses for good", () => {
    for (const path of ["/app", "/app/", "/app/index.html"]) expect(movedTo(path), path).toEqual(permanent("/"));
    for (const path of ["/app/multivista", "/app/multivista/", "/app/multivista/index.html", "/multivista",
      "/multivista/index.html"]) {
      expect(movedTo(path), path).toEqual(permanent("/multivista/"));
    }
  });

  it("sends the app's other entries to the root while preserving information links and avoiding loops", () => {
    for (const entry of ["/index.html", "/en", "/en/", "/en/index.html"]) {
      expect(movedTo(entry)).toEqual(temporary("/"));
    }
    for (const path of ["/info/", "/en/info/"]) expect(movedTo(path + "index.html")).toEqual(temporary(path));
    for (const page of ["/", "/multivista/", "/info/", "/en/info/", "/downloads/", "/en/downloads/"]) {
      expect(movedTo(page), page).toBeNull();
    }
  });

  it("sends a moved page straight to a clean address, which never moves", () => {
    const clean = ["/", "/multivista/", "/info/", "/en/info/"];
    for (const path of ["/app", "/app/", "/app/index.html", "/app/multivista/", "/multivista", "/index.html", "/en/",
      "/_/dev", "/_/dev/", "/_/dev/multivista/", "/_/dev/multivista/index.html", "/info/index.html"]) {
      const { address } = movedTo(path);
      expect(clean, path).toContain(address);
      expect(movedTo(address), address).toBeNull();
    }
  });

  it("sends the presentation's v129 file addresses back to the root", () => {
    expect(movedTo("/info/css/landing.css")).toEqual(temporary("/css/landing.css"));
    expect(movedTo("/info/img/screens/visits.es.webp")).toEqual(temporary("/img/screens/visits.es.webp"));
  });

  it("sends the retired test copy's addresses to the same page or file of the public app", () => {
    expect(movedTo("/_/dev")).toEqual(temporary("/"));
    expect(movedTo("/_/dev/")).toEqual(temporary("/"));
    expect(movedTo("/_/dev/index.html")).toEqual(temporary("/"));
    expect(movedTo("/_/dev/multivista/")).toEqual(temporary("/multivista/"));
    expect(movedTo("/_/dev/multivista/index.html")).toEqual(temporary("/multivista/"));
    expect(movedTo("/_/dev/sw.js")).toEqual(temporary("/app/sw.js"));
    expect(movedTo("/_/dev/models/birds_ar.json")).toEqual(temporary("/app/models/birds_ar.json"));
  });

  it("leaves everything else where it is, the app's files and Multivista's among them", () => {
    for (const path of ["/info", "/info/", "/en/info/", "/multivista/", "/multivista/sw.js", "/multivistas",
      "/information/", "/sw.js", "/app/sw.js", "/app/v149.9/js/main.js", "/app/models/birds_ar.json",
      "/app/multivista/sw.js", "/app/multivista/_art/wordmark.webp", "/app/licencias.html", "/_/devices", "/_/"]) {
      expect(movedTo(path), path).toBeNull();
    }
  });
});
