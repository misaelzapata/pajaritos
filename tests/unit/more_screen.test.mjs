// Public app navigation, installer links and the absence of sign-up actions.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { beforeEach, test } from "node:test";
import "./app_modules.mjs";
import { installBrowserFixture } from "./browser_fixture.mjs";

const { document, elements } = installBrowserFixture();
const { setLanguage, t } = await import("../../app/js/i18n/i18n.js");
const { initMoreScreen, renderMoreScreen } = await import("../../app/js/screens/more.js");
const get = (id) => document.getElementById(id);
const source = (path) => readFileSync(new URL("../../app/" + path, import.meta.url), "utf8");
const tick = () => new Promise((resolve) => setImmediate(resolve));
const listeners = new Map();
const platforms = ["windows", "mac", "linux"];
const labels = () => platforms.map((name) => get(name).textContent);
let requests;
let respond;

beforeEach((context) => {
  elements.clear();
  listeners.clear();
  requests = [];
  globalThis.location = new URL("https://pajaritos.app/app/");
  navigator.onLine = true;
  setLanguage("en");
  get("tab-more").hidden = true;
  Object.assign(get("panel-more"), { hidden: true, classList: { contains: (name) => name === "is-active" } });
  const tabs = ["more-app", "more-downloads"].map((id) =>
    Object.assign(get(id + "-tab"), {
      getAttribute(key) {
        return key === "aria-controls" ? id : this[key];
      },
      setAttribute(key, value) {
        this[key] = value;
      },
      focus() {
        document.activeElement = this;
      },
    }),
  );
  get("more-tabs").querySelectorAll = () => tabs;
  get("more-downloads").hidden = true;
  get("more-downloads").querySelectorAll = () =>
    platforms.map((platform) => ({
      dataset: { platform },
      querySelector: () => get(platform),
    }));
  context.mock.method(globalThis, "addEventListener", (name, handler) => listeners.set(name, handler));
  respond = () => Response.json({ files: [] });
  context.mock.method(globalThis, "fetch", async (...args) => {
    requests.push(args);
    return respond();
  });
});

const savedBindings = /<div hidden inert>\s*(?:<span id="[\w-]+"><\/span>\s*)+<\/div>/;

test("saved releases bind only empty spans under a hidden inert parent, even when they unhide a child", () => {
  const html = source("index.html");
  const block = html.match(savedBindings)?.[0];
  assert.ok(block);
  const ids = [...block.matchAll(/id="([\w-]+)"/g)].map((match) => match[1]);
  assert.deepEqual(ids.sort(), [
    "more-email",
    "more-info",
    "more-info-offline",
    "more-signup",
    "more-signup-fields",
    "more-signup-status",
    "more-signup-title",
    "public-signup-privacy",
  ]);
  for (const id of ids) assert.equal(html.split('id="' + id + '"').length, 2, id);
});

test("the app has no subscription fields, messages, styles, action or presentation footer", () => {
  const html = source("index.html");
  for (const path of [
    "index.html",
    "css/more.css",
    "js/screens/more.js",
    "locales/es.js",
    "locales/en.js",
    "locales/ja.js",
  ]) {
    assert.doesNotMatch(
      path === "index.html" ? html.replace(savedBindings, "") : source(path),
      /signup|sign-up|more-email|more-info|more\.(info|madeInCba)|inscripci[oó]n|お知らせの登録/i,
      path,
    );
  }
  const panel = html.split('id="panel-more"')[1].split("</main>")[0];
  assert.doesNotMatch(panel, /<form|type="email"/);
  assert.doesNotMatch(panel.split("<footer")[1], /<a\b|about-origin/);
  for (const name of ["about", "credits", "privacy", "scan", "install", "multivista"])
    assert.ok(panel.includes('id="more-' + name + '"'));
  assert.ok(panel.includes("{{more.regions}}"));
  assert.equal((panel.match(/href="https:\/\/pajaritos\.app\/downloads\/"/g) || []).length, 3);
  assert.deepEqual(
    [...panel.matchAll(/data-platform="(\w+)"/g)].map((match) => match[1]),
    platforms,
  );
  assert.ok(panel.includes('href="https://pajaritos.app/"'));
  for (const [language, name] of [
    ["es", "Descargas"],
    ["en", "Downloads"],
    ["ja", "ダウンロード"],
  ]) {
    assert.ok(source("locales/" + language + ".js").includes('"more.downloads": "' + name + '"'));
  }
});

test("saved single-panel pages keep the scanner and never request the catalogue", (context) => {
  const lookup = document.getElementById.bind(document);
  context.mock.method(document, "getElementById", (id) =>
    ["more-tabs", "more-downloads", "more-downloads-offline"].includes(id) ? null : lookup(id),
  );
  const removed = [];
  const panel = get("panel-more");
  panel.querySelector = (selector) =>
    selector === "form" ? { closest: () => ({ remove: () => removed.push("card") }) } : null;
  panel.querySelectorAll = (selector) =>
    selector === "footer a, footer p" ? [{ remove: () => removed.push("link") }] : [];
  initMoreScreen();
  renderMoreScreen();
  assert.deepEqual(removed, ["card", "link"]);
  assert.equal(get("tab-more").hidden, false);
  assert.equal(panel.hidden, false);
  assert.equal(typeof get("more-scan").onclick, "function");
  assert.equal(typeof get("more-privacy").onclick, "function");
  assert.equal(listeners.size, 0);
  assert.equal(requests.length, 0);
});

test("home servers never expose More or request a catalogue", () => {
  globalThis.location = new URL("https://feeder.local/?diag");
  initMoreScreen();
  assert.equal(get("panel-more").hidden, true);
  assert.equal(get("tab-more").hidden, true);
  assert.equal(listeners.size, 0);
  assert.equal(requests.length, 0);
});

test("opening Downloads is the only network action and changing language preserves the current tab", async () => {
  initMoreScreen();
  assert.equal(get("tab-more").hidden, false);
  assert.equal(get("panel-more").hidden, false);
  assert.equal(requests.length, 0);
  const app = get("more-app-tab"),
    downloads = get("more-downloads-tab");
  const files = ["windows", "mac"].map((platform) => ({ platform, name: platform + ".zip" }));
  respond = () => Response.json({ files });
  app.onkeydown({ key: "ArrowRight", preventDefault() {} });
  await tick();
  assert.equal(document.activeElement, downloads);
  assert.equal(downloads["aria-selected"], "true");
  assert.equal(app.tabIndex, -1);
  assert.equal(get("more-app").hidden, true);
  assert.equal(get("more-downloads").hidden, false);
  assert.deepEqual(labels(), ["Download", "Download", "Coming soon"]);
  setLanguage("es");
  renderMoreScreen();
  assert.deepEqual(labels(), [t("more.download"), t("more.download"), t("more.comingSoon")]);
  downloads.onkeydown({ key: "Home", preventDefault() {} });
  assert.equal(document.activeElement, app);
  assert.equal(get("more-downloads").hidden, true);
  assert.deepEqual(requests, [
    [
      "/downloads/available.json",
      {
        mode: "same-origin",
        credentials: "omit",
        cache: "no-store",
        redirect: "error",
        referrerPolicy: "no-referrer",
      },
    ],
  ]);
});

test("offline, failed and superseded requests cannot invent a download or replace a newer list", async () => {
  navigator.onLine = false;
  initMoreScreen();
  get("more-downloads-tab").onclick();
  assert.equal(get("more-downloads-offline").hidden, false);
  assert.equal(requests.length, 0);
  navigator.onLine = true;
  listeners.get("online")();
  await tick();
  assert.equal(get("more-downloads-offline").hidden, true);
  assert.deepEqual(labels(), Array(3).fill("Coming soon"));
  for (const failure of [
    () => Response.json({}, { status: 503 }),
    () => Response.json({ files: null }),
    () => Promise.reject(new Error("offline")),
  ]) {
    respond = failure;
    get("more-downloads-tab").onclick();
    await tick();
    assert.deepEqual(labels(), Array(3).fill("Coming soon"));
  }
  let finish;
  respond = () =>
    new Promise((resolve) => {
      finish = resolve;
    });
  get("more-downloads-tab").onclick();
  respond = () => Response.json({ files: [{ platform: "linux", name: "sample.AppImage" }] });
  get("more-downloads-tab").onclick();
  await tick();
  finish(Response.json({ files: [] }));
  await tick();
  assert.deepEqual(labels(), ["Coming soon", "Coming soon", "Download"]);
  respond = () => Response.json({ files: [null, { platform: "mac" }] });
  get("more-downloads-tab").onclick();
  await tick();
  assert.deepEqual(labels(), Array(3).fill("Coming soon"));
});
