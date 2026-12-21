// A visit's name keeps one line: the size step its length asks for, and the whole name kept as the title.
import assert from "node:assert/strict";
import { test } from "node:test";
import { fillNameLine, nameLengthClass, nameWidth } from "../../app/js/ui/name-line.js";

function fakeElement(classes = []) {
  const names = new Set(classes);
  return {
    textContent: "",
    title: "",
    classList: {
      add: (...added) => added.forEach((name) => names.add(name)),
      remove: (...removed) => removed.forEach((name) => names.delete(name)),
      contains: (name) => names.has(name),
    },
    classes: names,
  };
}

test("a short name keeps its size; a long one and a very long one step down", () => {
  assert.equal(nameLengthClass("Calandria grande"), "");
  assert.equal(nameLengthClass("Carpintero campestre"), "is-very-long");
  assert.equal(nameLengthClass("Cachudito pico negro"), "is-very-long");
  assert.equal(nameLengthClass("Zorzal chalchalero"), "is-long");
  assert.equal(nameLengthClass("Especie desconocida"), "is-very-long");
  assert.equal(nameLengthClass("Golondrina de rabadilla canela"), "is-very-long");
});

test("a Japanese letter counts as two Latin ones", () => {
  assert.equal(nameWidth("スズメ"), 6);
  assert.equal(nameWidth("Zorzal"), 6);
  assert.equal(nameLengthClass("ムネアカタヒバリ"), "");
  assert.equal(nameLengthClass("コシジロウミツバメ"), "is-long");
});

test("the name line holds the whole name as its text and title, with only the current step", () => {
  const element = fakeElement(["is-very-long"]);
  assert.equal(fillNameLine(element, "Calandria grande"), element);
  assert.equal(element.textContent, "Calandria grande");
  assert.equal(element.title, "Calandria grande");
  assert.deepEqual([...element.classes], ["name-line"]);
  fillNameLine(element, "Zorzal chalchalero");
  assert.deepEqual([...element.classes].sort(), ["is-long", "name-line"]);
  fillNameLine(element, "Hornero");
  assert.deepEqual([...element.classes], ["name-line"]);
});
