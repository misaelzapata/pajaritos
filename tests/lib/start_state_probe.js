// Reads what a loaded page shows and holds: every element with its attributes, its own text and the state of a
// control that no attribute shows; the localStorage entries; the names of the caches.
//
// The elements that only deliver code and style (script, style, link) are left out: where the code is kept is
// what a rebuild changes on purpose, and it is not something the page shows or holds.
async () => {
  const DELIVERY = new Set(['script', 'style', 'link', 'noscript']);
  const CONTROLS = 'input, select, textarea, option, button, output, progress, meter';
  const elements = [];
  const focused = document.activeElement;

  function read(element, depth) {
    if (DELIVERY.has(element.localName)) return;
    const attributes = {};
    for (const attribute of element.attributes) attributes[attribute.name] = attribute.value;
    const texts = [];
    for (const node of element.childNodes) {
      const text = node.nodeType === Node.TEXT_NODE ? node.nodeValue.replace(/\s+/g, ' ').trim() : '';
      if (text) texts.push(text);
    }
    const state = {};
    if (element.matches(CONTROLS) && 'value' in element) state.value = String(element.value);
    if ('checked' in element) state.checked = element.checked;
    if (element.localName === 'option') state.selected = element.selected;
    if (element.disabled === true) state.disabled = true;
    if (element.inert === true) state.inert = true;
    if (element === focused) state.focused = true;
    elements.push({depth, tag: element.localName, attributes, texts, state});
    for (const child of element.children) read(child, depth + 1);
  }
  read(document.documentElement, 0);

  const stored = {};
  for (const key of Object.keys(localStorage).sort()) stored[key] = localStorage.getItem(key);
  const cacheNames = window.caches ? (await caches.keys()).sort() : [];
  return {elements, localStorage: stored, cacheNames};
}
