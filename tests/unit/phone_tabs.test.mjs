// Exercise the actual tab handlers with delayed and failed lazy settings imports.
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import "./app_modules.mjs";
import { installBrowserFixture } from "./browser_fixture.mjs";

const { document } = installBrowserFixture();
globalThis.scrollTo = () => {};
const original = document.getElementById;
const get = (document.getElementById = (id) => {
  const item = original(id);
  if (item.classList) return item;
  const classes = new Set();
  const attributes = new Map();
  return Object.assign(item, {
    classList: {
      add(name) {
        classes.add(name);
      },
      remove(name) {
        classes.delete(name);
      },
      contains(name) {
        return classes.has(name);
      },
      toggle(name, value) {
        if (value) classes.add(name);
        else classes.delete(name);
      },
    },
    setAttribute(name, value) {
      attributes.set(name, String(value));
    },
    getAttribute(name) {
      return attributes.get(name);
    },
    removeAttribute(name) {
      attributes.delete(name);
    },
    parentElement: { setAttribute() {} },
    addEventListener() {},
  });
});
const { initTabButtons } = await import("../../app/js/ui/tabs.js");
const { settingsPanel } = await import("../../app/js/screens/settings-panel.js");
const { t } = await import("../../app/js/i18n/i18n.js");
const { hideToast } = await import("../../app/js/ui/status.js");
const screen = { initSettingsScreen() {}, renderFinderList() {} };
const tap = (id) => get(id).onclick();
const selected = (id) => {
  assert.equal(get("tab-" + id).getAttribute("aria-selected"), "true");
  assert.equal(get("panel-" + id).classList.contains("is-active"), true);
};
const toast = () => get("toast").classList.contains("is-on");
const { loadFlags } = await import("../../app/js/core/flags.js");
const fetchFlags = globalThis.fetch;
try {
  globalThis.fetch = async () => Response.json({ debug: true });
  await loadFlags();
} finally {
  globalThis.fetch = fetchFlags;
}
initTabButtons();
beforeEach(() => {
  hideToast();
  settingsPanel.pending = settingsPanel.current = null;
  tap("tab-watch");
});

test("a delayed settings result cannot steal the last tap, two opening taps initialize one screen", async () => {
  let count = 0;
  let resolve;
  settingsPanel.importModule = () =>
    new Promise((done) => {
      count++;
      resolve = done;
    });
  const openings = [tap("tab-settings"), tap("tab-settings")];
  assert.equal(get("tab-settings").getAttribute("aria-busy"), "true");
  await Promise.resolve();
  tap("tab-watch");
  assert.equal(get("tab-settings").getAttribute("aria-busy"), undefined);
  resolve(screen);
  await Promise.all(openings);
  selected("watch");
  assert.equal(count, 1);
  assert.equal(toast(), false);
  await tap("tab-settings");
  selected("settings");
  assert.equal(count, 1);
});

test("a delayed import failure from a previous tab cannot cover the selected tab", async () => {
  let reject;
  settingsPanel.importModule = () =>
    new Promise((_, fail) => {
      reject = fail;
    });
  const opening = tap("tab-settings");
  await Promise.resolve();
  tap("tab-watch");
  reject(new Error("Synthetic offline screen"));
  await opening;
  selected("watch");
  assert.equal(toast(), false);
});

test("a failed lazy import leaves Watch interactive, the alert dismisses, and retry opens Settings", async () => {
  settingsPanel.importModule = async () => {
    throw new Error("Synthetic offline screen");
  };
  await tap("tab-settings");
  selected("watch");
  assert.equal(toast(), true);
  assert.equal(get("tab-settings").getAttribute("aria-busy"), undefined);
  assert.equal(
    get("toast-text").textContent,
    t("status.couldNotOpenScreenBecause", { reason: "Error: Synthetic offline screen" }),
  );
  assert.equal(get("toast-action").hidden, false);
  assert.equal(get("toast-action").textContent, t("watch.close"));
  tap("toast-action");
  assert.equal(toast(), false);
  settingsPanel.importModule = async () => screen;
  await tap("tab-settings");
  selected("settings");
  assert.equal(toast(), false);
});

test("warming the settings graph after the first frame runs no controls, reports no error and respects data saving", async (t) => {
  const frames = [];
  const was = window.requestAnimationFrame;
  const fixture = (fn) => {
    frames.push(fn);
    return frames.length;
  };
  window.requestAnimationFrame = globalThis.requestAnimationFrame = fixture;
  t.after(() => {
    window.requestAnimationFrame = was;
    delete globalThis.requestAnimationFrame;
    delete navigator.connection;
  });
  let requests = 0;
  settingsPanel.importModule = async () => {
    requests++;
    throw new Error("warm-up failed");
  };
  navigator.connection = { saveData: true };
  initTabButtons();
  assert.equal(frames.length, 0);
  navigator.connection.saveData = false;
  initTabButtons();
  assert.equal(frames.length, 1);
  frames.shift()();
  assert.equal(requests, 0);
  frames.shift()();
  await new Promise(setImmediate);
  assert.equal(requests, 1);
  assert.equal(toast(), false);
  assert.equal(settingsPanel.current, null);
  assert.equal(get("tab-settings").getAttribute("aria-busy"), undefined);
  settingsPanel.importModule = async () => screen;
  await tap("tab-settings");
  selected("settings");
  assert.equal(get("tab-settings").getAttribute("aria-busy"), undefined);
});

test("a stalled Settings request times out, ignores a late result and allows a fresh tap", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let release;
  let imports = 0;
  let starts = 0;
  const screen = { initSettingsScreen() { starts++; }, renderFinderList() {} };
  const delayed = new Promise((resolve) => { release = resolve; });
  settingsPanel.importModule = () => {
    imports++;
    return delayed;
  };
  const taps = [tap("tab-settings"), tap("tab-settings"), tap("tab-settings")];
  await Promise.resolve();
  assert.equal(imports, 1);
  t.mock.timers.tick(7999);
  assert.equal(get("tab-settings").getAttribute("aria-busy"), "true");
  t.mock.timers.tick(1);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(get("tab-settings").getAttribute("aria-busy"), undefined);
  await Promise.all(taps);
  selected("watch");
  assert.equal(toast(), true);
  tap("toast-action");
  const retry = tap("tab-settings");
  await Promise.resolve();
  assert.equal(imports, 1);
  tap("tab-watch");
  release(screen);
  await retry;
  selected("watch");
  assert.equal(toast(), false);
  await tap("tab-settings");
  selected("settings");
  assert.equal(starts, 1);
  assert.equal(imports, 1);
});

test("opening Settings again starts at the top of an independently scrolling phone panel", async () => {
  settingsPanel.importModule = async () => screen;
  await tap("tab-settings");
  selected("settings");
  get("panel-settings").scrollTop = 320;
  tap("tab-watch");
  selected("watch");
  await tap("tab-settings");
  selected("settings");
  assert.equal(get("panel-settings").scrollTop, 0);
});
