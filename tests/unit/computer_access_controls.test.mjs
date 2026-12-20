// Computer approval controls expose persistent access only for supported identities and keep revocation explicit.
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { beforeEach, test } from "node:test";
import "./app_modules.mjs";
import { installBrowserFixture } from "./browser_fixture.mjs";

const fixture = installBrowserFixture();
const env = await import("../../app/js/core/env.js");
const { setLanguage } = await import("../../app/js/i18n/i18n.js");
const { renderJoinRequests } = await import("../../app/multivista/js/add-phone.js");
const { initPairedPhonesPanel } = await import("../../app/multivista/js/paired-phones-panel.js");
const catalogs = Object.fromEntries(
  ["es", "en"].map((language) => {
    const source = fs.readFileSync(
      new URL("../../tools/multivista/viewer/locales/" + language + ".js", import.meta.url),
      "utf8",
    );
    return [language, vm.runInNewContext(source + "\n" + (language === "es" ? "SPANISH_TEXTS" : "ENGLISH_TEXTS"))];
  }),
);

class Element {
  constructor(tag = "div") {
    this.tagName = tag.toUpperCase();
    this.children = [];
    this.listeners = new Map();
    this.hidden = true;
  }
  set textContent(value) {
    this.words = value;
    this.children = [];
  }
  get textContent() {
    return (this.words || "") + this.children.map((child) => child.textContent).join(" ");
  }
  append(...children) {
    this.children.push(...children);
  }
  replaceChildren(...children) {
    this.words = "";
    this.children = children;
  }
  addEventListener(type, callback) {
    this.listeners.set(type, callback);
  }
  async click() {
    if (!this.disabled) await this.listeners.get("click")?.();
  }
}
let elements;
beforeEach(() => {
  elements = new Map();
  fixture.stored.clear();
  fixture.document.createElement = (tag) => new Element(tag);
  fixture.document.getElementById = (id) => {
    if (!elements.has(id)) elements.set(id, new Element());
    return elements.get(id);
  };
  fixture.document.documentElement.lang = "en";
  setLanguage("en");
  env.initComputerPageMode();
});

function viewer(language = "en") {
  return {
    confirmations: [],
    accepted: true,
    text(key, values = {}) {
      assert.ok(Object.hasOwn(catalogs[language], key), "missing viewer locale key: " + key);
      return catalogs[language][key].replace(/\{(\w+)\}/g, (match, name) => values[name] ?? match);
    },
    confirm(message) {
      this.confirmations.push(message);
      return this.accepted;
    },
  };
}
const buttonsOf = (row) => row.children.filter((child) => child.tagName === "BUTTON");
const listed = () => elements.get("pairedPhonesList").children;

test("modern requests get a third localized action while legacy requests keep working without it", async () => {
  const answer = [];
  for (const [language, label] of [
    ["en", "Always allow"],
    ["es", "Permitir siempre"],
  ]) {
    setLanguage(language);
    const container = new Element();
    const requests = [
      { id: "modern", name: "Camera", canAlwaysAllow: true, deviceKey: "never shown" },
      { id: "legacy", name: "Camera" },
      { id: "invalid", name: "Camera", canAlwaysAllow: "true" },
    ];
    renderJoinRequests(container, requests, async (kind, request) => answer.push([kind, request.id]));
    assert.equal(buttonsOf(container.children[0]).length, 3);
    assert.equal(buttonsOf(container.children[0])[1].textContent, label);
    assert.equal(buttonsOf(container.children[1]).length, 2);
    assert.equal(buttonsOf(container.children[2]).length, 2);
    assert.equal(container.textContent.includes("never shown"), false);
    await buttonsOf(container.children[0])[1].click();
    await buttonsOf(container.children[1])[0].click();
  }
  assert.deepEqual(answer, [
    ["approve-always", "modern"],
    ["approve", "legacy"],
    ["approve-always", "modern"],
    ["approve", "legacy"],
  ]);
});

test("paired phones remain listed offline with device context and only explicit persistent grants show a badge", async () => {
  const panel = initPairedPhonesPanel(
    async () =>
      Response.json({
        phones: [
          {
            id: "one",
            name: "Camera",
            device: "Test browser",
            alwaysAllowed: true,
            deviceKey: "never render this key",
          },
          { id: "two", name: "Camera", device: "Older browser" },
        ],
      }),
    viewer(),
  );
  await panel.refresh();
  assert.equal(listed().length, 2, "matching names must not merge phone rows");
  assert.match(listed()[0].textContent, /Test browser/);
  assert.match(listed()[0].textContent, /No recent connection/);
  assert.match(listed()[0].textContent, /Always allowed/);
  assert.equal(buttonsOf(listed()[0]).length, 2);
  assert.equal(buttonsOf(listed()[1]).length, 1);
  assert.equal(elements.get("pairedPhonesList").textContent.includes("never render this key"), false);
});

test("turning off persistent access uses its authenticated route and refreshes the server policy", async () => {
  const calls = [];
  let always = true;
  const panel = initPairedPhonesPanel(async (path, init) => {
    calls.push([path, init]);
    if (init.method === "POST") {
      always = false;
      return Response.json({ ok: true });
    }
    return Response.json({ phones: [{ id: "p/1", name: "Camera", alwaysAllowed: always }] });
  }, viewer());
  await panel.refresh();
  await buttonsOf(listed()[0])[0].click();
  assert.deepEqual(calls[1], ["_app/phones/set-always?id=p%2F1&allowed=false", { method: "POST" }]);
  assert.equal(buttonsOf(listed()[0]).length, 1);
  assert.equal(listed()[0].textContent.includes("Always allowed"), false);
});

test("removal explains QR re-pairing and revokes the whole phone only after confirmation", async () => {
  const screen = viewer(),
    calls = [];
  let phones = [{ id: "p1", name: "Camera", alwaysAllowed: true }];
  const panel = initPairedPhonesPanel(async (path, init) => {
    calls.push(path);
    if (init.method === "POST") {
      phones = [];
      return Response.json({ ok: true });
    }
    return Response.json({ phones });
  }, screen);
  await panel.refresh();
  screen.accepted = false;
  await buttonsOf(listed()[0]).at(-1).click();
  assert.equal(calls.length, 1);
  assert.match(screen.confirmations[0], /Always allow.*removed.*new code/);
  screen.accepted = true;
  await buttonsOf(listed()[0]).at(-1).click();
  assert.equal(calls[1], "_app/phones/revoke?id=p1");
  assert.equal(listed().length, 0);
  assert.equal(elements.get("pairedPhonesEmpty").hidden, false);
});

test("an unsuccessful update keeps the grant visible and leaves the controls usable", async () => {
  const panel = initPairedPhonesPanel(
    async (path, init) =>
      init.method === "POST"
        ? Response.json({ ok: false }, { status: 500 })
        : Response.json({ phones: [{ id: "p1", name: "Camera", alwaysAllowed: true }] }),
    viewer(),
  );
  await panel.refresh();
  await buttonsOf(listed()[0])[0].click();
  assert.match(listed()[0].textContent, /Always allowed/);
  assert.equal(
    buttonsOf(listed()[0]).some((button) => button.disabled),
    false,
  );
  assert.equal(elements.get("pairedPhonesStatus").hidden, false);
});

test("unsupported phone-list endpoints stay hidden and an older response cannot restore stale policy", async () => {
  const unsupported = initPairedPhonesPanel(async () => new Response(null, { status: 404 }), viewer());
  await unsupported.refresh();
  assert.equal(elements.get("pairedPhonesSection").hidden, true);
  let first;
  let calls = 0;
  const panel = initPairedPhonesPanel(
    async () =>
      ++calls === 1
        ? new Promise((resolve) => {
            first = resolve;
          })
        : Response.json({ phones: [{ id: "p1", name: "Camera", alwaysAllowed: false }] }),
    viewer(),
  );
  const older = panel.refresh();
  await panel.refresh();
  first(Response.json({ phones: [{ id: "p1", name: "Camera", alwaysAllowed: true }] }));
  await older;
  assert.equal(listed()[0].textContent.includes("Always allowed"), false);
});

test("outside the computer page the panel sends nothing", async () => {
  Object.assign(location, { hostname: "pajaritos.app", search: "", hash: "" });
  env.initPrivateHost();
  env.initMultivistaMode();
  const calls = [];
  const panel = initPairedPhonesPanel(async (path) => {
    calls.push(path);
    return Response.json({ phones: [] });
  }, viewer());
  await panel.refresh();
  await elements.get("aboutButton").click();
  assert.deepEqual(calls, []);
});
