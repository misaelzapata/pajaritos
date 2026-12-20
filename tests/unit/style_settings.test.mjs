// A temporary test on a paired phone changes both the banner and the privacy card.
import assert from "node:assert/strict";
import { test } from "node:test";
import "./app_modules.mjs";
import { installBrowserFixture } from "./browser_fixture.mjs";

const { document } = installBrowserFixture();
const { initMultivistaMode, initPrivateHost } = await import("../../app/js/core/env.js");
const { setGuardOffUntil } = await import("../../app/js/privacy/people-guard.js");
const { renderLiveNotice } = await import("../../app/js/multivista/live-view.js");
const { t } = await import("../../app/js/i18n/i18n.js");

test("the family card and phone notice follow the temporary guard and its expiry", (context) => {
  const banner = document.getElementById("multivista-banner-text");
  const classes = new Map();
  document.getElementById("family-card").classList = { toggle: (name, value) => classes.set(name, value) };
  let now = 1000;
  context.mock.method(Date, "now", () => now);
  let expire;
  context.mock.method(globalThis, "setTimeout", (fn) => { expire = fn; });
  globalThis.location = new URL("https://pajaritos.app/?diag");
  initPrivateHost();
  initMultivistaMode();
  setGuardOffUntil(1500);
  renderLiveNotice();
  assert.equal(classes.get("is-guard-paused"), false);
  globalThis.location = new URL("https://localhost/?diag");
  initPrivateHost();
  initMultivistaMode();
  renderLiveNotice();
  assert.equal(classes.get("is-guard-paused"), true);
  assert.equal(banner.textContent, t("multivista.multivistaRecordsEvenIfItSeesPeople"));
  now = 1600;
  expire();
  assert.equal(classes.get("is-guard-paused"), false);
  assert.equal(banner.textContent, t("multivista.multivistaPicturesOnTheHomeComputer"));
});
