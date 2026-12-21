// The presentation's first script (site/js/app-links.js): the app's links that arrive at the root go on to the app, and
// nothing else moves.
import { afterEach, describe, expect, it, vi } from "vitest";

const DIRECT = "#i=AbC.dEf&e=1765650000&a=192.168.1.20&u=8793&f=" + "x".repeat(43);
const COMPUTER = "#a=192.168.1.20&u=8793&f=" + "x".repeat(43) + "&c=" + "y".repeat(43);

// Runs the script on a page at `hash` and `search`, in a browser tab or an installed app's window; returns what it did.
async function openPage({ pathname = "/info/", hash = "", search = "", displayMode = "browser", standalone = undefined } = {}) {
  vi.resetModules();
  const done = [];
  vi.stubGlobal("location", {
    pathname,
    hash,
    search,
    replace: (address) => done.push(`replace ${address}`),
    reload: () => done.push("reload"),
  });
  vi.stubGlobal("window", { stop: () => done.push("stop") });
  vi.stubGlobal("navigator", { standalone });
  vi.stubGlobal("matchMedia", (query) => ({
    matches: query.split(",").some((part) => part.trim() === `(display-mode: ${displayMode})`),
  }));
  await import("../../site/js/app-links.js");
  return done;
}

afterEach(() => vi.unstubAllGlobals());

describe("the app-link script", () => {
  it("sends a phone's direct link to the app with its fragment, after stopping the page", async () => {
    expect(await openPage({ hash: DIRECT })).toEqual(["stop", `replace /${DIRECT}`]);
    expect(await openPage({ hash: DIRECT, search: "?diag" })).toEqual(["stop", `replace /?diag${DIRECT}`]);
  });

  it("sends the computer's own link to Multivista", async () => {
    expect(await openPage({ hash: COMPUTER })).toEqual(["stop", `replace /multivista/${COMPUTER}`]);
    expect(await openPage({ hash: "#c=broken" })).toEqual(["stop", "replace /multivista/#c=broken"]);
  });

  it("leaves the page alone without a link, with the page's own fragments, or with half a link", async () => {
    for (const hash of ["", "#", "#signup", "#signup-done", "#navegador", "#f=" + "x".repeat(43), "#u=8793", "#a=1&uf=2"]) {
      expect(await openPage({ hash })).toEqual([]);
    }
  });

  it("stops a cached root before analytics and keeps the address of an installed copy", async () => {
    for (const pathname of ["/index.html", "/en", "/en/", "/en/index.html"]) {
      for (const displayMode of ["browser", "standalone", "minimal-ui", "fullscreen"]) {
        expect(await openPage({ pathname, displayMode, search: "?r=1" })).toEqual(["stop", "replace /?r=1"]);
      }
      expect(await openPage({ pathname, standalone: true, hash: DIRECT })).toEqual(["stop", "replace /" + DIRECT]);
      expect(await openPage({ pathname, hash: COMPUTER })).toEqual(["stop", "replace /multivista/" + COMPUTER]);
    }
    // At the root itself, the app's address, the stale page loads the root again with its query and fragment.
    for (const displayMode of ["browser", "standalone"]) {
      expect(await openPage({ pathname: "/", displayMode, search: "?r=1" })).toEqual(["stop", "reload"]);
    }
    expect(await openPage({ pathname: "/", standalone: true, hash: DIRECT })).toEqual(["stop", "reload"]);
    expect(await openPage({ pathname: "/", hash: COMPUTER })).toEqual(["stop", "replace /multivista/" + COMPUTER]);
    for (const pathname of ["/info/", "/en/info/", "/downloads/", "/en/downloads/"]) {
      expect(await openPage({ pathname, standalone: true })).toEqual([]);
    }
  });
});
