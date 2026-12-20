// Entry points used by bookmarks, installed apps and the public site.
import { describe, expect, it } from "vitest";
import { appPage, movedTo, presentationPage } from "../src/moved-addresses.js";

describe("appPage", () => {
  it("shows the page in the app's folder at the root only", () => {
    expect(appPage("/")).toBe("/app/");
    for (const path of ["/app/", "/index.html", "/en/", "/info/", "/downloads/", "/sw.js", "/app/sw.js"]) {
      expect(appPage(path)).toBeNull();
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
  it("sends the app's other entries to the root while preserving information links and avoiding loops", () => {
    for (const entry of ["/index.html", "/en", "/en/", "/en/index.html"]) {
      expect(movedTo(entry)).toBe("/");
    }
    for (const path of ["/info/", "/en/info/"]) expect(movedTo(path + "index.html")).toBe(path);
    for (const page of ["/", "/app/", "/info/", "/en/info/", "/downloads/", "/en/downloads/"]) {
      expect(movedTo(page)).toBeNull();
    }
  });

  it("sends Multivista's old address, whatever follows it, beside the app", () => {
    expect(movedTo("/multivista")).toBe("/app/multivista/");
    expect(movedTo("/multivista/")).toBe("/app/multivista/");
    expect(movedTo("/multivista/js/start.js")).toBe("/app/multivista/js/start.js");
  });

  it("sends the presentation's v129 file addresses back to the root", () => {
    expect(movedTo("/info/css/landing.css")).toBe("/css/landing.css");
    expect(movedTo("/info/img/screens/visits.es.webp")).toBe("/img/screens/visits.es.webp");
  });

  it("sends the retired test copy's addresses to the same file of the public app", () => {
    expect(movedTo("/_/dev")).toBe("/app/");
    expect(movedTo("/_/dev/")).toBe("/app/");
    expect(movedTo("/_/dev/multivista/index.html")).toBe("/app/multivista/index.html");
  });

  it("leaves everything else where it is", () => {
    for (const path of ["/info", "/info/", "/en/info/", "/app/multivista/", "/multivistas", "/information/", "/sw.js",
      "/_/devices", "/_/"]) {
      expect(movedTo(path)).toBeNull();
    }
  });
});
