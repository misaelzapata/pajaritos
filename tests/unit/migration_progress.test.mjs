// Migration status translation, throttling and cleanup without a browser.
import assert from "node:assert/strict";
import { test } from "node:test";
import "./app_modules.mjs";

const { createMigrationProgress, startStorageWait } = await import("../../app/js/ui/migration-progress.js");
const { setLanguage } = await import("../../app/js/i18n/i18n.js");
const { showStatus } = await import("../../app/js/ui/status.js");

test("migration status uses the selected locale, limits updates and clears at the end", (t) => {
  let now = 0;
  const element = { textContent: "", setAttribute() {} };
  t.mock.method(performance, "now", () => now);
  const previousDocument = globalThis.document;
  t.after(() => {
    if (previousDocument === undefined) delete globalThis.document;
    else globalThis.document = previousDocument;
  });
  globalThis.document = {
    getElementById: (id) => {
      assert.equal(id, "status");
      return element;
    },
  };
  for (const [language, initial, final] of [
    ["es", "Preparando tus visitas para esta versión… 0 de 3", "Preparando tus visitas para esta versión… 3 de 3"],
    ["en", "Preparing your visits for this version… 0 of 3", "Preparing your visits for this version… 3 of 3"],
  ]) {
    setLanguage(language);
    const report = createMigrationProgress();
    assert.equal(element.textContent, "");
    report({ done: 0, total: 3 });
    assert.equal(element.textContent, initial);
    now += 100;
    report({ done: 1, total: 3 });
    assert.equal(element.textContent, initial);
    now += 150;
    report({ done: 2, total: 3 });
    assert.match(element.textContent, /2/);
    report({ done: 3, total: 3 });
    assert.equal(element.textContent, final);
    report(null);
    assert.equal(element.textContent, "");
  }
  // The screen is drawn before the pass ends: a message another part of the app showed meanwhile stays.
  const report = createMigrationProgress();
  report({ done: 0, total: 3 });
  showStatus("status.openTheAppFromHttpsToUseTheCamera");
  const other = element.textContent;
  report(null);
  assert.equal(element.textContent, other);
  assert.notEqual(other, "");
});

function withWait(t) {
  const previous = { document: globalThis.document, location: globalThis.location };
  const waits = new Map();
  let id = 0;
  t.mock.method(globalThis, "setTimeout", (fn, delay) => {
    waits.set(++id, { fn, delay });
    return id;
  });
  t.mock.method(globalThis, "clearTimeout", (key) => waits.delete(key));
  const notices = [];
  globalThis.document = {
    createElement: (tag) => ({
      tag, children: [],
      append(node) { this.children.push(node); },
      setAttribute(name, value) { this[name] = value; },
      remove() { assert.equal(notices.pop(), this); },
    }),
    body: { append: (node) => notices.push(node) },
  };
  let reloads = 0;
  globalThis.location = { reload() { reloads++; } };
  t.after(() => {
    for (const [name, value] of Object.entries(previous)) {
      if (value === undefined) delete globalThis[name];
      else globalThis[name] = value;
    }
    setLanguage("es");
  });
  return {
    notices, waits, reloads: () => reloads,
    fire(delay) {
      const timer = [...waits].find(([, entry]) => entry.delay === delay);
      assert.ok(timer);
      waits.delete(timer[0]);
      timer[1].fn();
    },
  };
}

test("normal storage startup leaves no hint, timer or stale callback", (t) => {
  const { waits, notices, reloads } = withWait(t);
  const finish = startStorageWait();
  const late = [...waits.values()];
  finish();
  assert.equal(waits.size, 0);
  for (const { fn } of late) fn();
  assert.deepEqual(notices, []);
  assert.equal(reloads(), 0);
});

test("a slow open can recover between the hint and the action", (t) => {
  const { fire, notices, waits } = withWait(t);
  const finish = startStorageWait();
  fire(500);
  assert.equal(notices.length, 1);
  assert.equal(notices[0].children.length, 1);
  assert.equal(notices[0].children[0].role, "status");
  finish();
  assert.equal(waits.size, 0);
  assert.equal(notices.length, 0);
});

test("waiting for storage never reloads automatically or after migration starts", (t) => {
  const { fire, notices, reloads } = withWait(t);
  let clicks = 0;
  for (const language of ["es", "en", "ja"]) {
    setLanguage(language);
    const finish = startStorageWait();
    assert.deepEqual(notices, []);
    fire(500);
    const hint = notices[0].children[0].textContent;
    fire(8000);
    const [message, retry] = notices[0].children;
    assert.equal(notices.length, 1);
    assert.equal(notices[0].id, "storage-wait");
    assert.ok(hint && message.textContent && hint !== message.textContent);
    assert.equal(retry.type, "button");
    assert.ok(retry.textContent);
    assert.equal(reloads(), clicks);
    retry.onclick();
    assert.equal(reloads(), ++clicks);
    finish();
    finish();
    assert.equal(notices.length, 0);
    retry.onclick();
    assert.equal(reloads(), clicks);
  }
});

test("the half-second line survives a slow current-store pass with no retry during writes", (t) => {
  const { fire, waits, notices,reloads } = withWait(t);
  const cover = {lang:"en",textContent:"Opening Pajaritos…"};
  document.getElementById = () => cover;
  const finish = startStorageWait();
  const stale = [...waits.values()].find(({delay}) => delay === 8000);
  finish.beginPass();
  assert.equal(cover.textContent, "Opening Pajaritos…");
  fire(500);
  assert.equal(cover.textContent, "Opening your visits…");
  stale.fn();
  assert.deepEqual(notices, []);
  assert.equal(reloads(),0);
  finish();
  assert.equal(cover.textContent, "Opening Pajaritos…");
  assert.equal(waits.size,0);
});

test("even a previously visible retry cannot reload the migration", (t) => {
  const { fire, notices, reloads } = withWait(t);
  const finish = startStorageWait();
  fire(500);
  fire(8000);
  const button = notices[0].children[1];
  finish.beginPass();
  button.onclick();
  assert.equal(reloads(),0);
  assert.equal(notices.length,0);
  finish();
});
