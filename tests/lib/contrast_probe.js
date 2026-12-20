// Contrast of words on their real ground, the first half (the second is tests/lib/text_contrast.py). With «read» it
// lists every run of words a person can see, and every icon drawn in its text's colour, then makes all words and
// icons transparent, so a screenshot shows the ground under each: a photo, glass over a photo, a plate, a veil. With
// «restore» it brings them back. A run is skipped when something else covers it (a sheet's dimming, the tab bar),
// when it is outside the screen or its scroller, and when it belongs to a disabled control, which WCAG exempts; the
// part of a run that such a layer covers is cut away.
// Each run: {where, words, colour: [r, g, b, a] with its ancestors' opacity, large: words of 24 px, or 18.66 px in
// bold, and icons, which need 3:1 rather than 4.5:1, rects: [[left, top, right, bottom], ...] in CSS px}.
// Passed to page.evaluate: it uses nothing from outside.
(action) => {
  const HIDING = 'contrast-probe-hiding';
  if (action === 'restore') {
    document.getElementById(HIDING)?.remove();
    return [];
  }
  // Black and white passes reveal the pixels painted by text and currentColor icons.
  if (action === 'black' || action === 'white') {
    const hiding = document.getElementById(HIDING);
    hiding.textContent = '*, *::before, *::after { color: ' + action + ' !important;' +
      ' -webkit-text-fill-color: ' + action + ' !important; caret-color: transparent !important;' +
      ' transition-property: none !important; }';
    return [];
  }
  const shown = (element) => {
    if (!element.getClientRects().length || element.closest('[hidden], [inert]')) return false;
    return getComputedStyle(element).visibility !== 'hidden';
  };
  const where = (element) => (element.id ? '#' + element.id : element.tagName.toLowerCase() +
    (element.classList.length ? '.' + [...element.classList].join('.') : ''));
  const parse = (colour) => {
    const numbers = colour.match(/[\d.]+/g)?.map(Number) || [0, 0, 0, 0];
    return [numbers[0], numbers[1], numbers[2], numbers.length > 3 ? numbers[3] : 1];
  };
  const opacity = (element) => {
    let product = 1;
    for (let node = element; node && node.nodeType === 1; node = node.parentElement)
      product *= parseFloat(getComputedStyle(node).opacity);
    return product;
  };
  const colourOf = (element) => {
    const style = getComputedStyle(element);
    const own = style.webkitTextFillColor;
    const fill = own && own !== style.color ? own : style.color;
    const [r, g, b, a] = parse(fill);
    return [r, g, b, a * opacity(element)];
  };
  // the visible part of a box: inside the screen, inside every ancestor that clips, and inside the block that holds
  // it: a font's own height can reach past a tight line, onto what lies under the block, which is not its ground
  const clipped = (element, rect) => {
    let [left, top, right, bottom] = [rect.left, rect.top, rect.right, rect.bottom];
    let block = element;
    while (block.parentElement && getComputedStyle(block).display.startsWith('inline')) block = block.parentElement;
    for (let node = block; node && node !== document.documentElement; node = node.parentElement) {
      const style = getComputedStyle(node);
      if (node !== block && style.overflowX === 'visible' && style.overflowY === 'visible') continue;
      const box = node.getBoundingClientRect();
      [left, top] = [Math.max(left, box.left), Math.max(top, box.top)];
      [right, bottom] = [Math.min(right, box.right), Math.min(bottom, box.bottom)];
    }
    [left, top] = [Math.max(left, 0), Math.max(top, 0)];
    [right, bottom] = [Math.min(right, innerWidth), Math.min(bottom, innerHeight)];
    return right - left >= 2 && bottom - top >= 4 ? [left, top, right, bottom] : null;
  };
  // seen: what the screen shows at the middle of the run is the run's element, or inside it
  const seen = (element, [left, top, right, bottom]) => {
    const hit = document.elementFromPoint((left + right) / 2, (top + bottom) / 2);
    return !!hit && (hit === element || element.contains(hit) || hit.contains(element));
  };
  const exempt = (element) => !!element.closest(':disabled, [aria-disabled="true"], input, textarea, select, option');
  // the parts of a rectangle that a painted part laid over it does not cover: up to four bands around the cover
  const uncovered = ([left, top, right, bottom], cover) => {
    const [l, t, r, b] = [cover.left, cover.top, cover.right, cover.bottom];
    if (r <= left || l >= right || b <= top || t >= bottom) return [[left, top, right, bottom]];
    return [[left, top, right, Math.max(top, t)], [left, Math.min(bottom, b), right, bottom],
      [left, Math.max(top, t), Math.max(left, l), Math.min(bottom, b)],
      [Math.min(right, r), Math.max(top, t), right, Math.min(bottom, b)]]
      .filter(([a, c, d, e]) => d - a >= 2 && e - c >= 2);
  };
  const painted = (element) => {
    const style = getComputedStyle(element);
    return !/rgba\(.*,\s*0\)$|transparent/.test(style.backgroundColor) || style.backgroundImage !== 'none';
  };
  // the fixed layers laid over the page (the navigation, a sheet): the part of a run under one is not seen, so it is
  // not part of the run's ground; a run inside such a layer is measured on it
  const layers = [...document.querySelectorAll('body *')].filter((element) => {
    const style = getComputedStyle(element);
    return style.position === 'fixed' && parseInt(style.zIndex, 10) > 0 && shown(element) && painted(element);
  });
  const visible = (element, rects) => layers.filter((layer) => !layer.contains(element))
    .reduce((parts, layer) => parts.flatMap((part) => uncovered(part, layer.getBoundingClientRect())), rects);
  const runs = [];
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let text = walker.nextNode(); text; text = walker.nextNode()) {
    const element = text.parentElement;
    if (!text.textContent.trim() || !element || !shown(element) || exempt(element)) continue;
    if (element.closest('script, style, noscript, template')) continue;
    const range = document.createRange();
    range.selectNodeContents(text);
    const rects = visible(element, [...range.getClientRects()].map((rect) => clipped(element, rect))
      .filter((rect) => rect && seen(element, rect)));
    if (!rects.length) continue;
    const style = getComputedStyle(element), size = parseFloat(style.fontSize), weight = parseFloat(style.fontWeight);
    runs.push({where: where(element), words: text.textContent.replace(/\s+/g, ' ').trim().slice(0, 40),
      colour: colourOf(element), large: size >= 24 || (size >= 18.66 && weight >= 700), rects});
  }
  for (const icon of document.querySelectorAll('svg.icon')) {
    if (!shown(icon) || exempt(icon)) continue;
    const rect = clipped(icon, icon.getBoundingClientRect());
    const holder = icon.parentElement;
    if (!rect || !seen(holder, rect)) continue;
    // a count laid over the icon's corner covers that part of it: the icon's ground is only what lies around it
    const covers = [...holder.querySelectorAll('*')].filter((part) => part !== icon && !icon.contains(part) &&
      shown(part) && ['absolute', 'fixed'].includes(getComputedStyle(part).position) && painted(part));
    const rects = visible(icon, covers.reduce((parts, cover) =>
      parts.flatMap((part) => uncovered(part, cover.getBoundingClientRect())), [rect]));
    if (rects.length)
      runs.push({where: where(holder) + ' icon', words: '', colour: colourOf(icon), large: true, rects});
  }
  // the words and icons made transparent, their shadows kept: a shadow is part of the ground that carries them
  const hiding = document.createElement('style');
  hiding.id = HIDING;
  hiding.textContent = '*, *::before, *::after { color: transparent !important;' +
    ' -webkit-text-fill-color: transparent !important; caret-color: transparent !important;' +
    ' transition-property: none !important; }';
  document.head.append(hiding);
  return runs.filter(run => run.colour[3] > 0);
}
