// The header's flag shows the current language and opens the same language and country choice as Settings.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import vm from "node:vm";
import "./app_modules.mjs";
import { installBrowserFixture } from "./browser_fixture.mjs";

const page = readFileSync(new URL("../../app/index.html", import.meta.url), "utf8");
const header = page.slice(page.indexOf('<header class="app-header">'), page.indexOf("</header>"));
const code = readFileSync(new URL("../../app/js/screens/language-switch.js", import.meta.url), "utf8")
  .replace(/^import .*$/gm, "")
  .replace(/^export /gm, "");

const { document } = installBrowserFixture();
Object.assign(globalThis, { scrollX: 0, scrollY: 0 });
const { setLanguage, t } = await import("../../app/js/i18n/i18n.js");
const { initLanguageMenu, renderLanguageFlag } = await import("../../app/js/screens/language-menu.js");
const { countryFlag } = await import("../../app/js/country/flags.js");
const get = (id) => document.getElementById(id);

// Every language group in the page, in page order, as a container that records what it receives.
function pickerGroups() {
  return [...page.matchAll(/<div\s+class="language-picker"[^>]*>/g)].map(([tag]) => ({
    id: tag.match(/\sid="([^"]+)"/)?.[1] || "",
    children: [],
    append(...nodes) {
      this.children.push(...nodes);
    },
  }));
}

function fillGroups(groups) {
  const changes = [];
  const context = vm.createContext({
    document: {
      querySelectorAll: (selector) => (selector === ".language-picker" ? groups : []),
      createElement: (tag) => ({ tag, dataset: {} }),
    },
    changeLanguage: (code, chosen) => changes.push([code, chosen]),
    japanese: { name: "日本語" },
    t: (id) =>
      ({ "language.spanish": "Español", "language.english": "English", "language.portuguese": "Português" })[id],
    countryPicker: { createCountryPicker: () => ({ tag: "label", className: "country-picker" }) },
  });
  vm.runInContext(code, context);
  context.initLanguageButtons();
  return changes;
}

function withAttributes(element) {
  return Object.assign(element, {
    attributes: {},
    setAttribute(key, value) {
      this.attributes[key] = String(value);
    },
    getAttribute(key) {
      return this.attributes[key];
    },
  });
}

// The flag and its menu as the page has them, with document events that really dispatch.
function headerFlag() {
  const events = new EventTarget();
  Object.assign(document, {
    addEventListener: events.addEventListener.bind(events),
    removeEventListener: events.removeEventListener.bind(events),
    documentElement: { ...document.documentElement, clientWidth: 320 },
  });
  const button = withAttributes(get("language-open"));
  const menu = get("language-menu");
  const inside = { id: "inside-the-menu" };
  Object.assign(button, {
    getBoundingClientRect: () => ({ left: 120, bottom: 48 }),
    contains: (node) => node === button,
    focus() {
      document.activeElement = button;
    },
  });
  Object.assign(menu, { hidden: true, offsetWidth: 260, contains: (node) => node === inside });
  initLanguageMenu();
  const press = (target) => {
    const event = new Event("pointerdown");
    Object.defineProperty(event, "target", { value: target });
    events.dispatchEvent(event);
  };
  const key = (name) => events.dispatchEvent(Object.assign(new Event("keydown"), { key: name }));
  return { button, menu, inside, press, key };
}

test("the header holds the flag button, and its menu holds a language group", () => {
  const button = header.match(/<button[^>]*id="language-open"[^>]*>/)?.[0];
  assert.ok(button, "no flag button in the app header");
  assert.match(button, /aria-expanded="false"/);
  assert.match(button, /aria-controls="language-menu"/);
  assert.match(button, /aria-label="\{\{country\.languageAndCountry\}\}"/);
  const start = header.indexOf('<div id="language-menu" hidden>');
  assert.ok(start > 0, "no closed menu in the app header");
  assert.match(
    header.slice(start),
    /^<div id="language-menu" hidden>\s*<div\s+class="language-picker"\s+id="header-languages"/,
  );
});

test("the menu's group gets the same four languages and country flag as the others", () => {
  const groups = pickerGroups();
  assert.ok(groups.some((group) => group.id === "header-languages"));
  fillGroups(groups);
  for (const group of groups) {
    const [es, en, ja, pt, country] = group.children;
    assert.deepEqual(
      [es, en, ja, pt].map((button) => [button.className, button.dataset.language, button.lang, button.textContent]),
      [
        ["language-flag", "es", "es", "Español"],
        ["language-flag", "en", "en", "English"],
        ["language-flag", "ja", "ja", "日本語"],
        ["language-flag", "pt", "pt", "Português"],
      ],
    );
    assert.equal(country.className, "country-picker");
  }
  assert.ok(groups.length >= 3, "Settings, the tour and the header");
});

test("a language in the menu is chosen and saved like the one in Settings", () => {
  const groups = pickerGroups();
  const changes = fillGroups(groups);
  const headerGroup = groups.find((group) => group.id === "header-languages");
  headerGroup.children[1].onclick();
  headerGroup.children[2].onclick();
  headerGroup.children[3].onclick();
  assert.deepEqual(changes, [
    ["en", true],
    ["ja", true],
    ["pt", true],
  ]);
});

test("the flag shows the current language, with its name in the button's label", () => {
  const button = withAttributes(get("language-open"));
  for (const [code, country, name] of [
    ["es", "AR", "Español"],
    ["en", "US", "English"],
    ["ja", "JP", "日本語"],
    ["pt", "BR", "Português"],
  ]) {
    setLanguage(code);
    renderLanguageFlag();
    const label = t("language.current", { language: name });
    assert.equal(button.innerHTML, countryFlag(country), code);
    assert.ok(label.endsWith(name) && label !== "language.current", label);
    assert.equal(button.getAttribute("aria-label"), label);
    assert.equal(button.title, label);
  }
  setLanguage("es");
});

test("the flag opens the menu under it, and a tap outside, Escape or the flag again closes it", () => {
  const { button, menu, inside, press, key } = headerFlag();
  button.onclick();
  assert.equal(menu.hidden, false);
  assert.equal(button.getAttribute("aria-expanded"), "true");
  assert.deepEqual([menu.style.top, menu.style.left], ["54px", "52px"]);
  press(inside);
  assert.equal(menu.hidden, false, "a tap inside the menu keeps it open");
  press({ id: "camera" });
  assert.equal(menu.hidden, true);
  assert.equal(button.getAttribute("aria-expanded"), "false");
  button.onclick();
  key("Enter");
  assert.equal(menu.hidden, false);
  key("Escape");
  assert.equal(menu.hidden, true);
  assert.equal(document.activeElement, button);
  button.onclick();
  button.onclick();
  assert.equal(menu.hidden, true);
  press({ id: "camera" });
  assert.equal(menu.hidden, true, "a closed menu stops listening");
});
