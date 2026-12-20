// The Multivista ribbon: shown on phones and computers, never on the computer's own page, and closed for good.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { beforeEach, test } from "node:test";
import "./app_modules.mjs";
import { installBrowserFixture } from "./browser_fixture.mjs";

const { document, elements, stored } = installBrowserFixture();
const { setLanguage } = await import("../../app/js/i18n/i18n.js");
const { initComputerPageMode } = await import("../../app/js/core/env.js");
const { initMultivistaRibbon, renderMultivistaRibbon } = await import("../../app/js/screens/multivista-ribbon.js");
const get = (id) => document.getElementById(id);
const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 Version/18.1 Mobile Safari";
const MAC = "Mozilla/5.0 (Macintosh; Intel Mac OS X 15_1) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari";

// A fresh page: the ribbon starts hidden in the markup, and only storage survives.
function loadPage(userAgent) {
  elements.clear();
  navigator.userAgent = userAgent;
  get("multivista-ribbon").hidden = true;
  get("multivista-ribbon").contains = () => false;
  get("help").focus = () => {};
  initMultivistaRibbon();
  return get("multivista-ribbon");
}

beforeEach(() => {
  stored.clear();
  setLanguage("es");
});

test("the ribbon shows on a phone and on a computer, and leads to the download page in the app's language", () => {
  assert.equal(loadPage(IPHONE).hidden, false);
  assert.equal(get("multivista-ribbon-link").href, "https://pajaritos.app/downloads/");
  assert.equal(loadPage(MAC).hidden, false);
  setLanguage("en");
  renderMultivistaRibbon();
  assert.equal(get("multivista-ribbon-link").href, "https://pajaritos.app/en/downloads/");
  setLanguage("ja");
  renderMultivistaRibbon();
  assert.equal(get("multivista-ribbon-link").href, "https://pajaritos.app/en/downloads/");
});

test("after closing, the ribbon stays hidden after a reload", () => {
  const ribbon = loadPage(IPHONE);
  get("multivista-ribbon-close").onclick();
  assert.equal(ribbon.hidden, true);
  assert.equal(loadPage(IPHONE).hidden, true);
  stored.clear();
  assert.equal(loadPage(IPHONE).hidden, false);
});

test("the page and the three languages hold the ribbon's texts", () => {
  const page = readFileSync(new URL("../../app/index.html", import.meta.url), "utf8");
  assert.match(page, /<div id="multivista-ribbon" hidden>/);
  assert.match(page, /id="multivista-ribbon-close" aria-label="\{\{ribbon\.close\}\}"/);
  assert.match(page, /id="multivista-ribbon-link"[^>]*aria-label="\{\{ribbon\.getMultivista\}\}"/);
  for (const language of ["es", "en", "ja"]) {
    const texts = readFileSync(new URL(`../../app/locales/${language}.js`, import.meta.url), "utf8");
    assert.match(texts, /"ribbon\.getMultivista": "[^"]+"/, language);
    assert.match(texts, /"ribbon\.close": "[^"]+"/, language);
  }
});

// Last: the computer's own page stays that way for the rest of this file.
test("the ribbon never shows on Multivista's own page", () => {
  initComputerPageMode();
  assert.equal(loadPage(MAC).hidden, true);
});
