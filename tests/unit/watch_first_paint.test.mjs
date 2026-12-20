// The temporary migration flag must not expose Watch before the app is ready.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const read = (file) => readFileSync(new URL("../../app/" + file, import.meta.url), "utf8");

test("the Watch cover leaves at the first complete render, without waiting for the storage pass", () => {
  const rule = read("index.html").match(/html:where\(:not\(([^{}]+)\)\)\s*\.first-watch\s*\{([^}]+)\}/);
  assert.ok(rule);
  assert.match(rule[2], /display:\s*grid/);
  assert.match(rule[1], /:has\(#startup-notice, #camera-view\.has-camera\)/);
  const hide = [...rule[1].matchAll(/\[data-([\w-]+)\]/g)].map((match) => match[1]);
  const visible = (...flags) => !hide.some((name) => flags.includes(name));
  assert.equal(visible(), true);
  assert.equal(visible("migrating"), true);
  assert.equal(visible("migrating", "started"), false);
  assert.equal(visible("updating"), false);
  // The start marks the screen drawn first and only then waits for the database and the home connection.
  const main = read("js/main.js");
  const body = main.slice(main.indexOf("async function startApplication()"));
  const startedAt = body.indexOf("\n  initLanguageStartup();");
  assert.ok(startedAt > 0);
  for (const wait of ["= await storagePass;", "= await connection;", "\n  initApplicationData();", "\n  initChosenFinderDownload();"])
    assert.ok(body.indexOf(wait) > startedAt, wait + " comes after the first paint");
  assert.equal(body.slice(0, startedAt).match(/\n  (?:const \w+ = |\[[^\]]*\] = )?await /g), null);
});

test("a migration with real progress can display its status above the cover", () => {
  const layer = (rule) => Number(rule.match(/z-index:\s*(\d+)/)[1]);
  const cover = read("index.html").match(/html:where\([^{]+\)\s*\.first-watch\s*\{([^}]+)\}/)[1];
  const status = read("css/watch.css").match(/html\[data-migrating\] #status:not\(:empty\)\s*\{([^}]+)\}/)[1];
  assert.match(status, /position:\s*fixed/);
  assert.ok(layer(status) > layer(cover));
});

import vm from "node:vm";
import { withFirstWatchTexts } from "../../tools/first_watch_texts.mjs";
import { preferredLanguage } from "../../app/js/i18n/locale.js";
import es from "../../app/locales/es.js";
import en from "../../app/locales/en.js";
import ja from "../../app/locales/ja.js";

const html = read("index.html");
const script = html.match(/<script id="first-status-text">([\s\S]*?)<\/script>/)[1];
function paint({ saved, device = "es-AR", hash = "", home, join, resume, blocked, search = "" } = {}) {
  const line = {};
  const storage = new Map([
    ["pajaritos-settings", JSON.stringify({ language: saved })],
    ["pajaritos-direct-home", JSON.stringify(home)],
    ["pajaritos-start-after-join", JSON.stringify(join)],
    ["pajaritos-resume", resume],
  ]);
  const fixture = {
    getItem(key) {
      if (blocked) throw new Error("storage denied");
      return storage.get(key) ?? null;
    },
  };
  vm.runInNewContext(script, {
    localStorage: fixture,
    sessionStorage: fixture,
    Date: { now: () => 4000000 },
    document: {
      getElementById(id) {
        assert.equal(id, "first-status");
        return line;
      },
    },
    location: { hash, search },
    navigator: { language: device },
    URLSearchParams,
  });
  return line;
}

test("the first status is accessible, local, and in sync with each running locale", () => {
  assert.equal(withFirstWatchTexts(html), html);
  assert.match(html, /id="first-status" role="status"/);
  assert.ok(html.indexOf('id="first-status-text"') < html.indexOf('rel="stylesheet"'));
  for (const [saved, device] of [
    ["es", "en-US"],
    ["en", "ja-JP"],
    ["ja", "es"],
    ["invalid", "ja-JP"],
    ["", "it"],
    ["__proto__", "en"],
  ]) {
    const code = preferredLanguage(saved, device);
    const copy = { es, en, ja }[code];
    assert.deepEqual(paint({ saved, device }), { lang: code, textContent: copy["status.openingApp"] });
    for (const hash of ["#i=secret", "#j=abc"]) {
      assert.equal(paint({ saved, device, hash }).textContent, copy["joining.connectingToTheComputer"]);
    }
  }
  assert.equal(paint({ blocked: true, device: "ja-JP" }).textContent, ja["status.openingApp"]);
  assert.equal(paint({ blocked: true, hash: "#i=private" }).textContent, es["joining.connectingToTheComputer"]);
});

test("an old, foreign, computer or future marker never promises a camera on the cover", () => {
  const home = { fingerprint: "local" };
  const join = { ...home, time: 3999999 };
  assert.equal(paint({ home, join }).textContent, es["status.openingAfterJoin"]);
  assert.equal(paint({ home, resume: 3999999 }).textContent, es["status.openingCamera"]);
  assert.equal(paint({ home, join, hash: "#i=fresh" }).textContent, es["joining.connectingToTheComputer"]);
  for (const input of [
    { home, join, hash: "#i=phone&c=computer" },
    { join },
    { home, join: { ...join, time: 3940000 } },
    { home, join: { ...join, time: 4000001 } },
    { home, join: { ...join, fingerprint: "other" } },
    { home, resume: 1 },
    { resume: 3999999 },
  ]) {
    assert.equal(paint(input).textContent, es["status.openingApp"]);
  }
});
