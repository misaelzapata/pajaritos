// Changing a setting must leave the current visit's detector available through review and storage.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import "./app_modules.mjs";
import { installBrowserFixture } from "./browser_fixture.mjs";

const { document } = installBrowserFixture();
const activity = await import("../../app/js/state/activity.js");
const url = new URL("../../app/js/finder/finder.js", import.meta.url);
const source = readFileSync(url, "utf8").replace(/(from\s+")([^"]+)"/g, (_, prefix, path) => {
  const mock = {
    "../recording/recorder.js": "export const finishVisit = () => { throw Error('ended active recording'); };",
    "../screens/settings-panel.js": "export const renderFinderList = () => {};",
    "../i18n/text-bindings.js": "export const showText = () => {};",
    "../ui/status.js": "export const showStatus = () => {};",
    "./built-in-finder.js": "export const loadBuiltInFinder = async () => ({id:'basic'});",
  }[path];
  const real = new URL(path, url).href;
  const module = mock ? "data:text/javascript," + encodeURIComponent('export * from "' + real + '";' + mock) : real;
  return prefix + module + '"';
});
const subject = await import("data:text/javascript," + encodeURIComponent(source + "\nexport function attach(value){finder=value}"));

function useFinder(t) {
  let released = 0;
  const current = { id:"tuned", release(){ released++; } };
  subject.attach(current);
  t.after(() => {
    activity.setWatching(false);
    activity.setRecording(false);
    while (activity.storingCount) activity.endStore();
    subject.attach(null);
  });
  return () => released;
}

test("several choices wait for the recording, final review and every save", async t => {
  const released = useFinder(t);
  activity.setRecording(true);
  subject.selectFinder("lightweight");
  assert.equal(document.getElementById("setting-finder-id").value, "lightweight");
  assert.equal(released(), 0);
  activity.beginStore();
  activity.beginStore();
  activity.setRecording(false);
  subject.selectFinder("medium");
  activity.endStore();
  await Promise.resolve();
  assert.equal(released(), 0);
  activity.endStore();
  await Promise.resolve();
  assert.equal(released(), 1);
  assert.equal(subject.finder, null);
});

test("selecting the initial detector again cancels the pending replacement", async t => {
  const released = useFinder(t);
  activity.beginStore();
  subject.selectFinder("basic");
  subject.selectFinder("tuned");
  activity.endStore();
  await Promise.resolve();
  assert.equal(released(), 0);
  assert.equal(subject.finder.id, "tuned");
});

test("a new recording before the deferred change keeps the detector through discard", async t => {
  const released = useFinder(t);
  activity.beginStore();
  subject.selectFinder("basic");
  activity.endStore();
  activity.setRecording(true);
  await Promise.resolve();
  assert.equal(released(), 0);
  activity.setRecording(false);
  await Promise.resolve();
  assert.equal(released(), 1);
});

test("an idle change while watching loads the new detector", async t => {
  const released = useFinder(t);
  activity.setWatching(true);
  subject.selectFinder("basic");
  assert.equal(released(), 1);
  assert.equal(await subject.loadFinder(), true);
  assert.equal(subject.finder.id, "basic");
});
