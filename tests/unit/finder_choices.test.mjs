import assert from "node:assert/strict";
import { test } from "node:test";
import "./app_modules.mjs";
const { drawFinderChoices, finderPace } = await import("../../app/js/screens/finder-options.js");
const { setLanguage, t } = await import("../../app/js/i18n/i18n.js");
const roles = () => ({ live: t("settings.fast"), review: t("visits.tunedTest") });
const list = ["lightweight", "tuned", "medium", "precise"].map((id) => ({ id }));

function draw(testCase) {
  const element = (tag) => ({
    tag, children: [], dataset: {}, classList: { toggle() {} }, setAttribute() {},
    append(...items) { this.children.push(...items); },
    replaceChildren(...items) { this.children = items; },
    contains: () => false, querySelectorAll: () => [], querySelector: () => null,
  });
  const nodes = new Map();
  const byId = (id) => {
    if (!nodes.has(id)) nodes.set(id, element("div"));
    return nodes.get(id);
  };
  globalThis.document = { createElement: element, getElementById: byId };
  testCase.after(() => {
    delete globalThis.document;
    setLanguage("es");
  });
  const descendants = (item) => [item, ...item.children.flatMap(descendants)];
  return (options = {}) => {
    drawFinderChoices(byId("finder-list"), {
      entries: list, selected: "basic", downloaded: {}, progress: {}, times: {}, errors: {}, ...options,
    });
    const rows = [...byId("finder-primary").children, ...byId("finder-others").children];
    const marked = (match) => rows.filter((row) => descendants(row).some(match)).map((row) => row.dataset.id);
    assert.equal(rows[0].dataset.id, "basic");
    assert.deepEqual(marked((node) => node.className === "finder-pick"), ["basic"]);
    assert.deepEqual(marked((node) => node.checked), [options.selected || "basic"]);
    return byId("finder-advice").textContent;
  };
}

test("the default explains live detection and optional review without ranking by one measured look", (context) => {
  const render = draw(context);
  const advice = render();
  assert.equal(advice, t("settings.finderDefault", roles()));
  for (const times of [{ basic: 650 }, { basic: 650, tuned: 400 }, { tuned: 1510 }, { precise: 2000, tuned: 270 }])
    assert.equal(render({ times, downloaded: { tuned: true } }), advice);
  for (const language of ["en", "ja"]) {
    setLanguage(language);
    const notice = render({ progress: { tuned: 0.5 } });
    assert.ok(notice.includes(t("settings.fast")) && notice.includes(t("visits.tunedTest")));
  }
});

test("a missing catalog or failed review offers Fast and manual choices remain selected", (context) => {
  const render = draw(context);
  assert.equal(render({ entries: [] }), t("settings.finderOffline", roles()));
  const errors = { tuned: ["error.incompleteDownload"] };
  assert.equal(render({ errors }), t("settings.finderLoadFailed", roles()));
  for (const { id } of list) {
    const options = { selected: id, downloaded: { [id]: true }, times: { tuned: 1700 } };
    assert.equal(render(options), t("settings.finderStart"));
    if (id !== "tuned") assert.equal(render({ ...options, errors }), t("settings.finderStart"));
  }
  assert.equal(render({ selected: "tuned", errors }), t("settings.finderLoadFailed", roles()));
});
test("only measured times are labelled, using the speed bands of the device test", () => {
  for (const value of [0, null, -2, NaN, Infinity, "20", undefined])
    assert.equal(finderPace({ tuned: value }, "tuned"), "");
  for (const [id, start, end] of [
    ["basic", 150, 500],
    ["tuned", 500, 1500],
    ["precise", 500, 1500],
  ]) {
    assert.equal(finderPace({ [id]: start - 1 }, id), "fast");
    assert.equal(finderPace({ [id]: start }, id), "steady");
    assert.equal(finderPace({ [id]: end - 1 }, id), "steady");
    assert.equal(finderPace({ [id]: end }, id), "slow");
  }
});
