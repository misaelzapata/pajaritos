// Every text of the page a person can read or hear, in document order: the text nodes, and the labels that live in
// attributes. Each item says where it is (tag names and positions from <body>, and the nearest id), what kind it is,
// and whether it is shown right now: its element has a box and is not hidden by `visibility`.
// Runs of white space count as one space: the layout of the source is not text.
() => {
  const LABELS = ['aria-label', 'title', 'placeholder', 'alt', 'label'];
  const BUTTON_INPUTS = new Set(['button', 'submit', 'reset']);
  const NOT_TEXT = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE']);
  const clean = text => text.replace(/\s+/g, ' ').trim();
  const place = element => {
    const steps = [];
    for (let e = element; e && e !== document.body && e.parentElement; e = e.parentElement) {
      const alike = [...e.parentElement.children].filter(sibling => sibling.tagName === e.tagName);
      steps.unshift(e.tagName.toLowerCase() + (alike.length > 1 ? `[${alike.indexOf(e) + 1}]` : ''));
    }
    const named = element.closest('[id]');
    return steps.join(' > ') + (named ? ` (in #${named.id})` : '');
  };
  const visible = element => getComputedStyle(element).visibility === 'visible';
  const items = [{place: 'title', kind: 'document title', text: clean(document.title), shown: true}];
  const range = document.createRange();
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node.nodeType === Node.TEXT_NODE) {
      const parent = node.parentElement;
      const text = clean(node.nodeValue);
      if (!text || NOT_TEXT.has(parent.tagName)) continue;
      range.selectNodeContents(node);
      const shown = range.getClientRects().length > 0 && visible(parent);
      items.push({place: place(parent), kind: 'text', text, shown});
      continue;
    }
    const shown = node.getClientRects().length > 0 && visible(node);
    for (const label of LABELS) {
      const text = clean(node.getAttribute(label) || '');
      if (text) items.push({place: place(node), kind: label, text, shown});
    }
    if (node.tagName === 'INPUT' && BUTTON_INPUTS.has(node.type) && clean(node.value)) {
      items.push({place: place(node), kind: 'value', text: clean(node.value), shown});
    }
  }
  return items;
}
