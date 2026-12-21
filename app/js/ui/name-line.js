// A species name on one line where it fits: smaller for a long name, on two lines only when even that does not fit.
// Below this many letters a name fits a 360 px phone's visit card at its full size; from the second step it needs the
// smallest one. A Japanese letter is about twice as wide as a Latin one.
const LONG_NAME = 17,
  VERY_LONG_NAME = 19;
const WIDE_LETTER = /[\u3000-\u9fff\uf900-\ufaff\uff00-\uffef]/u;

export function nameWidth(name) {
  let width = 0;
  for (const letter of name) width += WIDE_LETTER.test(letter) ? 2 : 1;
  return width;
}

// "is-very-long", "is-long" or "": the step visits.css and visit-detail.css size a name by.
export function nameLengthClass(name) {
  const width = nameWidth(name);
  return width >= VERY_LONG_NAME ? "is-very-long" : width >= LONG_NAME ? "is-long" : "";
}

// Writes `name` into `element` as a name line. The title keeps the whole name readable where a line has to cut it.
export function fillNameLine(element, name) {
  element.textContent = name;
  element.title = name;
  element.classList.remove("is-long", "is-very-long");
  element.classList.add("name-line");
  const lengthClass = nameLengthClass(name);
  if (lengthClass) element.classList.add(lengthClass);
  return element;
}
