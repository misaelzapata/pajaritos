// Exercise the same selection callback on the tour and in Settings, using the real preference store.
import assert from "node:assert/strict";
import { test } from "node:test";
import "./app_modules.mjs";
import { installBrowserFixture } from "./browser_fixture.mjs";

const { document, stored } = installBrowserFixture();
const get = (name) => document.getElementById(name);
const decorate = (element) => {
  const classes = new Set();
  return Object.assign(element, {
    attributes: {},
    dataset: {},
    scrollIntoView() {},
    removeAttribute(key) {
      delete this.attributes[key];
    },
    setAttribute(key, value) {
      this.attributes[key] = value;
    },
    append(...nodes) {
      this.children = nodes;
    },
    replaceChildren(...nodes) {
      this.children = nodes;
      nodes.forEach((node, i) => {
        node.previousElementSibling = nodes[i - 1];
        node.nextElementSibling = nodes[i + 1];
      });
    },
    classList: {
      contains: (key) => classes.has(key),
      add: (key) => classes.add(key),
      remove: (key) => classes.delete(key),
    },
  });
};
for (const id of ["toast", "toast-action", "toast-text", "finder-status", "panel-visits", "delete-saved"])
  decorate(get(id));
const element = document.createElement;
document.createElement = (tag) => decorate(element(tag));
const { createCountryPicker, initCountrySearch, renderCountryPickers } =
  await import("../../app/js/screens/country-picker.js");
const country = await import("../../app/js/country/selection.js");
const { setRecording } = await import("../../app/js/state/activity.js");
const { countryMessage } = await import("../../app/js/country/names.js");
const { t, setLanguage } = await import("../../app/js/i18n/i18n.js");
const { holdSpeciesModel } = await import("../../app/js/species/model-update.js");
const { showText } = await import("../../app/js/i18n/text-bindings.js");
const { showToast } = await import("../../app/js/ui/status.js");

function select(picker, value) {
  picker.value = value;
  picker.onchange({ target: picker });
}

test("both pickers show one location, keep the language and preserve other settings", () => {
  country.initCountry("AR");
  setLanguage("es");
  stored.set("pajaritos-settings", JSON.stringify({ untouched: 12 }));
  get("setting-language").value = "es";
  const [tourFlag, tour] = createCountryPicker().children;
  const [flag, settings] = createCountryPicker().children;
  renderCountryPickers();
  assert.equal(settings.children[0].value, "");
  assert.equal(settings.children[0].textContent.startsWith("Automático"), true);
  assert.equal(settings.children.length, 251);
  assert.deepEqual(
    settings.children.map((item) => item.value),
    tour.children.map((item) => item.value),
  );
  assert.equal(get("argentina-filter-row").hidden, false);
  const firstFlag = flag.innerHTML;
  select(tour, "IE");
  assert.equal(country.currentCountry, "IE");
  assert.equal(tourFlag.innerHTML, flag.innerHTML);
  assert.notEqual(firstFlag, flag.innerHTML);
  assert.equal(settings.value, "IE");
  assert.equal(settings.attributes["aria-label"], "País · Irlanda");
  assert.equal(get("species-model-row").hidden, false);
  const saved = JSON.parse(stored.get("pajaritos-settings"));
  assert.equal(saved.country, "IE");
  assert.equal(saved.language, "es");
  assert.equal(saved.untouched, 12);
  setLanguage("en");
  renderCountryPickers();
  assert.match(tour.attributes["aria-label"], /Ireland/);
  assert.equal(tour.value, "IE");
  setLanguage("es");
  renderCountryPickers();
  select(settings, "BR");
  assert.equal(tour.value, "BR");
  assert.match(get("country-notice").textContent, /Brasil.*lista mundial/);
  select(tour, "");
  assert.equal(country.currentCountry, country.automaticCountry);
  assert.equal(JSON.parse(stored.get("pajaritos-settings")).country, "");
});

test("a recording or scan holds the selection, and camera and update notices keep their place", () => {
  country.initCountry("US");
  const [, picker] = createCountryPicker().children;
  renderCountryPickers();
  showText("finder-status", "status.cameraBusy");
  const camera = get("finder-status").textContent;
  setRecording(true);
  select(picker, "JP");
  assert.equal(country.currentCountry, "US");
  assert.equal(picker.value, "US");
  assert.equal(get("toast").classList.contains("is-on"), true);
  setRecording(false);
  const release = holdSpeciesModel();
  showToast("settings.updatingTheApp");
  const update = get("toast-text").textContent;
  select(picker, "JP");
  assert.equal(country.currentCountry, "US");
  assert.equal(get("toast-text").textContent, update);
  release();
  select(picker, "JP");
  assert.equal(country.currentCountry, "JP");
  assert.equal(get("finder-status").textContent, camera);
  assert.equal(get("toast-text").textContent, update);
  assert.ok(get("toast").classList.contains("is-on"));
});

test("a retained country name follows the language without reselecting Brazil", async () => {
  const { spanishText } = await import("../../app/js/i18n/i18n.js");
  const { redrawBoundTexts } = await import("../../app/js/i18n/text-bindings.js");
  setLanguage("es");
  const data = { country: countryMessage("BR") };
  const status = decorate(get("country-status"));
  document.querySelectorAll = () => [status];
  showText(status, "country.world", data);
  assert.match(status.textContent, /Brasil.+mundial/);
  setLanguage("en");
  redrawBoundTexts();
  assert.match(status.textContent, /Brazil.+world/i);
  assert.equal(t("country.world", data), status.textContent);
  assert.match(spanishText("country.world", data), /Brasil.+mundial/);
  setLanguage("es");
});
test("a world selection changes the settings note, including after changing countries", () => {
  country.initCountry("AR");
  get("setting-argentina-only").checked = true;
  get("setting-species-model-id").value = "aiy";
  renderCountryPickers();
  assert.match(get("country-notice").textContent, /Argentina.*mundial/);
  get("setting-species-model-id").value = "auto";
  get("setting-argentina-only").checked = false;
  renderCountryPickers();
  assert.match(get("country-notice").textContent, /Argentina.*mundial/);
  get("setting-argentina-only").checked = true;
  renderCountryPickers();
  assert.match(get("country-notice").textContent, /Aves locales.*Argentina/);
  for (const [code, label] of [
    ["UY", /Uruguay.*Argentina/],
    ["CL", /Chile.*Argentina/],
    ["PY", /Paraguay.*Argentina/],
    ["CA", /Canadá.*Estados Unidos/],
    ["BR", /Brasil.*mundial/],
  ]) {
    country.initCountry(code);
    renderCountryPickers();
    assert.match(get("country-notice").textContent, label);
    if (code !== "BR") {
      const source = code === "CA" ? "US" : "AR";
      assert.equal(get("regional-list-option").textContent, t("country.birdList", { country: countryMessage(source) }));
      assert.doesNotMatch(get("regional-list-option").textContent, /Aves locales/);
    }
  }
});
test("closed-select navigation commits only the last choice and ignores stale failures", async (t) => {
  country.initCountry("AR");
  const offline = await import("../../app/js/species/offline-region.js");
  const messages = [];
  navigator.serviceWorker = {
    ready: Promise.resolve({ active: { postMessage: (message, ports) => messages.push([message, ports[0]]) } }),
  };
  t.after(() => {
    for (const [, port] of messages) port.close();
    delete navigator.serviceWorker;
    get("setting-name-species").checked = false;
  });
  get("setting-name-species").checked = true;
  const [, picker] = createCountryPicker().children;
  renderCountryPickers();
  const tick = () => new Promise((resolve) => setImmediate(resolve));
  const arrows = (...codes) => {
    for (const code of codes) {
      picker.onkeydown({ key: "ArrowDown" });
      select(picker, code);
    }
  };
  arrows("US", "IE", "JP");
  await tick();
  assert.equal(country.currentCountry, "AR");
  assert.equal(messages.length, 0);
  picker.onblur();
  await tick();
  assert.equal(country.currentCountry, "JP");
  assert.equal(messages.length, 1);
  assert.equal(messages[0][0].base, "bird-species-jp");
  arrows("CA", "UY");
  picker.onkeydown({ key: "Escape" });
  assert.equal(picker.value, "JP");
  arrows("CA", "GB", "IE");
  await new Promise((resolve) => setTimeout(resolve, 700));
  assert.equal(country.currentCountry, "IE");
  assert.equal(messages.length, 2);
  assert.equal(messages[1][0].base, "bird-species-uk");
  messages[0][1].postMessage(false);
  await tick();
  assert.equal(get("country-problem").hidden, true);
  messages[1][1].postMessage(false);
  await tick();
  assert.equal(get("country-problem").hidden, false);
  await offline.saveCountryForOffline();
  assert.equal(get("country-problem").hidden, true);
  messages[2][1].postMessage(true);
  await tick();
  assert.equal(get("country-problem").hidden, true);
  select(picker, "BR");
  await tick();
  assert.deepEqual(messages[3][0], { type: "cache-world-species" });
  messages[3][1].postMessage(true);
  await tick();
});

test("a phone with naming off records that preference without requesting a package or showing a retry", async (t) => {
  const { saveCountryForOffline } = await import("../../app/js/species/offline-region.js");
  const messages = [];
  navigator.serviceWorker = {
    ready: Promise.resolve({ active: { postMessage: (message) => messages.push(message) } }),
  };
  t.after(() => {
    delete navigator.serviceWorker;
  });
  for (const code of ["AR", "GB", "BR"]) {
    country.initCountry(code);
    get("setting-name-species").checked = true;
    const pending = saveCountryForOffline();
    get("setting-name-species").checked = false;
    await Promise.all([pending, saveCountryForOffline()]);
    assert.equal(get("country-problem").hidden, true);
  }
  assert.deepEqual(messages, Array(3).fill({ type: "no-species-list" }));
});

test("every menu starts with the device and sorts all named countries in the current language", async () => {
  const { countries } = await import("../../app/js/country/detection.js");
  country.initCountry("BR");
  const [, picker] = createCountryPicker().children;
  for (const locale of ["es", "en", "ja"]) {
    setLanguage(locale);
    renderCountryPickers();
    const names = new Intl.DisplayNames([locale], { type: "region" });
    const compare = new Intl.Collator(locale).compare;
    const codes = countries().sort((a, b) => compare(names.of(a), names.of(b)));
    assert.equal(picker.lang, locale);
    assert.equal(picker.value, "BR");
    const [automatic, ...options] = picker.children;
    assert.equal(automatic.value, "");
    assert.equal(automatic.textContent, t("country.automatic", { country: names.of(country.automaticCountry) }));
    assert.deepEqual(
      options.map(({ value, textContent }) => [value, textContent]),
      codes.map((code) => [code, names.of(code)]),
    );
  }
});

test("saved pages with only a native picker can still open Settings", (context) => {
  const lookup = document.getElementById.bind(document);
  context.mock.method(document, "getElementById", (id) =>
    ["country-find", "country-search", "country-results", "country-close"].includes(id) ? null : lookup(id),
  );
  initCountrySearch();
  const picker = createCountryPicker();
  renderCountryPickers();
  assert.ok(picker);
});

test("search offers the same choices, waits for confirmation and respects recording", () => {
  country.initCountry("JP");
  setLanguage("es");
  const [, picker] = createCountryPicker().children;
  renderCountryPickers();
  document.body = { children: [] };
  get("save-panel").hidden = true;
  const dialog = Object.assign(get("country-dialog"), {
    localName: "dialog",
    addEventListener() {},
    removeEventListener() {},
    showModal() {
      this.open = true;
    },
    close() {
      this.open = false;
    },
    style: { removeProperty() {} },
  });
  const opener = Object.assign(get("country-find"), {
    isConnected: true,
    closest: () => null,
    getClientRects: () => [1],
    focus() {
      document.activeElement = this;
    },
  });
  const search = Object.assign(decorate(get("country-search")), {
    focus() {
      document.activeElement = this;
    },
  });
  const results = decorate(get("country-results"));
  const type = (query) => {
    search.value = query;
    search.oninput();
    return results.children.map((row) => row.dataset.code);
  };
  const press = (key, isComposing = false) => search.onkeydown({ key, isComposing, preventDefault() {} });
  initCountrySearch();
  opener.onclick();
  assert.equal(document.activeElement, search);
  assert.deepEqual(
    results.children.map((row) => row.textContent),
    picker.children.map((option) => option.textContent),
  );
  assert.equal(results.children.find((row) => row.dataset.code === "JP").attributes["aria-selected"], "true");
  assert.deepEqual(type("no such country"), []);
  assert.equal(get("country-empty").hidden, false);
  assert.equal(search.attributes["aria-activedescendant"], undefined);
  press("Enter");
  assert.equal(dialog.open, true);
  assert.deepEqual(type("  CANADA "), ["CA"]);
  assert.equal(get("country-empty").hidden, true);
  press("Enter", true);
  assert.equal(country.currentCountry, "JP");
  press("Enter");
  assert.equal(country.currentCountry, "CA");
  assert.equal(picker.value, "CA");
  assert.equal(document.activeElement, opener);
  assert.match(get("country-notice").textContent, /Canadá.*Estados Unidos/);
  opener.onclick();
  assert.equal(search.value, "");
  press("ArrowDown");
  assert.equal(search.attributes["aria-activedescendant"], results.children[1].id);
  press("ArrowUp");
  press("Enter");
  assert.equal(country.countryChoice, "");
  assert.equal(picker.value, "");
  setLanguage("ja");
  renderCountryPickers();
  opener.onclick();
  assert.deepEqual(type("ぶらじる"), ["BR"]);
  results.onclick({ target: { closest: () => results.children[0] } });
  assert.equal(picker.value, "BR");
  assert.equal(JSON.parse(stored.get("pajaritos-settings")).country, "BR");
  setLanguage("en");
  renderCountryPickers();
  opener.onclick();
  assert.deepEqual(type("Uruguay"), ["UY"]);
  setRecording(true);
  press("Enter");
  assert.equal(picker.value, "BR");
  setRecording(false);
  opener.onclick();
  type("Uruguay");
  press("Enter");
  assert.equal(picker.value, "UY");
  assert.match(get("country-notice").textContent, /Uruguay.*Argentina/);

  // A partial name such as Australia must not take the Enter key away from an exact code like US.
  for (const locale of ["es", "en", "ja"]) {
    setLanguage(locale);
    renderCountryPickers();
    opener.onclick();
    for (const { value, textContent } of picker.children.slice(1)) {
      assert.equal(type(value)[0], value, locale + " " + value);
      assert.equal(type(textContent)[0], value, locale + " " + textContent);
    }
    const code = locale === "en" ? "CA" : "US";
    type(" " + code.toLowerCase() + " ");
    assert.equal(search.attributes["aria-activedescendant"], "country-option-" + code);
    press("Enter");
    assert.equal(country.currentCountry, code);
    assert.equal(picker.value, code);
  }
});
