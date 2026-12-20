// One left edge (Multivista's viewer): every block of the shown section starts on the page column's content edge,
// within 0.5 px, as does the start of every line inside a block that is only a wrapper (a row, a grid, a section
// head, a day group), and the wordmark's pole in a top bar. A block with a surface of its own (a background, a
// border, a shadow, a control or a picture) is measured by its box; a block without one by the first thing in it a
// person sees, its first words or its first part with a surface: a heading's plate reaches beyond its words on
// purpose, and words pushed in by padding or centred are off the edge though their box is not.
// A page over the page (a visit, a sheet) passes its own column: {column, section}, two selectors; the shown tab
// panel of main.page otherwise, with the wordmark's pole.
// Returns one [problem, where, left, edge] per finding. Passed to page.evaluate: it uses nothing from outside.
(scope) => {
  const TOLERANCE = 0.5;
  const CONTROLS = 'button, a, input, select, textarea, label, img, video, canvas, svg, picture, iframe';
  const round = (value) => Math.round(value * 10) / 10;
  const shown = (element) => {
    if (!element.getClientRects().length || element.closest('[hidden]')) return false;
    const style = getComputedStyle(element);
    return style.visibility !== 'hidden' && style.position !== 'fixed' && style.position !== 'absolute';
  };
  const where = (element) => (element.id ? '#' + element.id : element.tagName.toLowerCase() +
    (element.classList.length ? '.' + [...element.classList].join('.') : '')) + ' «' +
    (element.textContent || element.getAttribute('aria-label') || '').replace(/\s+/g, ' ').trim().slice(0, 40) + '»';
  const transparent = (colour) => colour === 'transparent' || /rgba\(.*,\s*0\)$/.test(colour);
  const surfaced = (element) => {
    // A caption keeps its padded plate even when the theme makes it transparent.
    if (element.matches(CONTROLS) || element.classList.contains('caption-plate')) return true;
    const style = getComputedStyle(element);
    const painted = !transparent(style.backgroundColor) || style.backgroundImage !== 'none';
    if (painted || style.boxShadow !== 'none') return true;
    return ['Top', 'Right', 'Bottom', 'Left'].some((side) =>
      parseFloat(style[`border${side}Width`]) > 0 && !transparent(style[`border${side}Color`]));
  };
  const blockLevel = (element) => !getComputedStyle(element).display.startsWith('inline');
  // the children that lay out as blocks of `element`, through display: contents
  const blocksOf = (element) => [...element.children].flatMap((child) =>
    getComputedStyle(child).display === 'contents' ? blocksOf(child) : shown(child) ? [child] : []);
  // the blocks that start a line: no other block of the same set beside them on the left
  const lineStarts = (blocks) => blocks.filter((block) => {
    const box = block.getBoundingClientRect();
    return !blocks.some((other) => {
      if (other === block) return false;
      const beside = other.getBoundingClientRect();
      const overlap = Math.min(box.bottom, beside.bottom) - Math.max(box.top, beside.top);
      return overlap > Math.min(box.height, beside.height) / 2 && beside.left < box.left - TOLERANCE;
    });
  });
  // a mark drawn before the words in the flow (a state's dot): where it starts, the content box's start
  const markBefore = (element) => {
    const mark = getComputedStyle(element, '::before');
    if (['none', 'normal'].includes(mark.content) || mark.display === 'none') return null;
    if (mark.position === 'absolute' || mark.position === 'fixed') return null;
    const painted = !transparent(mark.backgroundColor) || mark.backgroundImage !== 'none' || mark.boxShadow !== 'none';
    if (!painted) return null;
    const style = getComputedStyle(element);
    return element.getBoundingClientRect().left + parseFloat(style.borderLeftWidth) + parseFloat(style.paddingLeft);
  };
  // where a person sees a block start: its box, or the first of its words, of its parts with a surface or of the
  // marks drawn before words
  const visibleLeft = (element) => {
    if (surfaced(element)) return element.getBoundingClientRect().left;
    if (markBefore(element) !== null) return markBefore(element);
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (node.nodeType === Node.ELEMENT_NODE) {
        if (shown(node) && surfaced(node)) return node.getBoundingClientRect().left;
        if (shown(node) && markBefore(node) !== null) return markBefore(node);
        continue;
      }
      if (!node.textContent.trim() || !shown(node.parentElement)) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      const first = [...range.getClientRects()].find((rect) => rect.width > 0);
      if (first) return first.left;
    }
    return element.getBoundingClientRect().left;
  };
  const columnSelector = (scope && scope.column) || 'main.page';
  const column = document.querySelector(columnSelector);
  if (!column) return [['no page column', columnSelector, null, null]];
  const columnStyle = getComputedStyle(column);
  const edge = column.getBoundingClientRect().left + parseFloat(columnStyle.borderLeftWidth) +
    parseFloat(columnStyle.paddingLeft);
  const findings = [];
  // a row that slides sideways (a phone's chips) is measured where it starts, wherever a person or the page slid it
  const slid = (element) => {
    let by = 0;
    for (let parent = element.parentElement; parent && parent !== column; parent = parent.parentElement) by += parent.scrollLeft;
    return by;
  };
  const measure = (element) => {
    const left = visibleLeft(element) + slid(element);
    if (Math.abs(left - edge) > TOLERANCE) findings.push(['off the edge', where(element), round(left), round(edge)]);
  };
  // A block without a surface that holds blocks is only a wrapper: the lines inside it are what must start on the
  // edge. Anything else is measured where a person sees it start.
  const walk = (element) => {
    // A status line starts with its own words. The version and battery follow those words.
    const style = getComputedStyle(element);
    const textRow = style.display === 'flex' && style.flexDirection === 'row' && style.flexWrap === 'nowrap' &&
      [...element.childNodes].some((node) => node.nodeType === Node.TEXT_NODE && node.textContent.trim());
    const inner = surfaced(element) || textRow ? [] : blocksOf(element).filter(blockLevel);
    if (inner.length) lineStarts(blocksOf(element)).forEach(walk);
    else measure(element);
  };
  const section = (scope && scope.section && document.querySelector(scope.section)) ||
    column.querySelector('.tab-panel:not([hidden])') || column;
  lineStarts(blocksOf(section)).forEach(walk);
  if (scope) return findings;
  // the wordmark's pole in a top bar: 6 px of clear space in its 200 px artwork, or its plate where a theme draws one;
  // and, between a phone's tab bar and the side plate, the bar's first section under the wordmark
  const nav = document.querySelector('.nav-bar');
  const side = document.documentElement.dataset.nav === 'side' && innerWidth >= 1100;
  if (nav && !side) {
    const wordmark = nav.querySelector('.nav-wordmark');
    const image = wordmark && wordmark.querySelector('img');
    if (image && shown(wordmark)) {
      const box = image.getBoundingClientRect();
      const plate = !transparent(getComputedStyle(wordmark).backgroundColor);
      const pole = plate ? wordmark.getBoundingClientRect().left : box.left + (box.width * 6) / 200;
      if (Math.abs(pole - edge) > TOLERANCE)
        findings.push(['off the edge', 'the wordmark\'s pole', round(pole), round(edge)]);
    }
    const first = nav.querySelector('.nav-sections .nav-item');
    const firstLeft = first && first.getBoundingClientRect().left;
    if (first && innerWidth >= 760 && innerWidth < 1100 && Math.abs(firstLeft - edge) > TOLERANCE)
      findings.push(['off the edge', 'the first section', round(firstLeft), round(edge)]);
  }
  return findings;
}
