// Empty bands (Multivista's viewer): space a person reads as something missing. In the shown section it finds a gap
// between two blocks stacked one over the other larger than twice the column's --block-gap; a panel (a block with a
// background, border or shadow of its own, at least 64 px tall) whose content ends more than 48 px above its inner
// foot; a panel that opens with a photo that does not reach the panel's top (a theme's mat, --photo-mat, aside); and
// a page wider than the screen. A page over the page (a visit, a sheet) passes its own column: {column, section}, two
// selectors; the shown tab panel of main.page otherwise. Returns one [problem, where, measured, allowed] per finding.
// Passed to page.evaluate: it uses nothing from outside.
(scope) => {
  const FOOT_BAND = 48;
  const PANEL_HEIGHT = 64;
  const TOLERANCE = 0.5;
  const MEDIA = 'img, video, canvas, picture';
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
  const panel = (element) => {
    if (element.matches(CONTROLS) || element.getBoundingClientRect().height < PANEL_HEIGHT) return false;
    const style = getComputedStyle(element);
    if (style.display.startsWith('inline')) return false;
    const painted = !transparent(style.backgroundColor) || style.backgroundImage !== 'none';
    if (painted || style.boxShadow !== 'none') return true;
    return ['Top', 'Right', 'Bottom', 'Left'].every((side) =>
      parseFloat(style[`border${side}Width`]) > 0 && !transparent(style[`border${side}Color`]));
  };
  const blocksOf = (element) => [...element.children].flatMap((child) =>
    getComputedStyle(child).display === 'contents' ? blocksOf(child) : shown(child) ? [child] : []);
  // the bottom of what a panel shows: its shown descendants' boxes, and its own words
  const contentBottom = (element) => {
    let bottom = -Infinity;
    for (const inner of element.querySelectorAll('*')) {
      if (!shown(inner) || inner.matches('br, wbr')) continue;
      const box = inner.getBoundingClientRect();
      if (box.width > 0 && box.height > 0) bottom = Math.max(bottom, box.bottom);
    }
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    for (let text = walker.nextNode(); text; text = walker.nextNode()) {
      if (!text.textContent.trim() || !shown(text.parentElement)) continue;
      const range = document.createRange();
      range.selectNodeContents(text);
      for (const rect of range.getClientRects()) if (rect.height > 0) bottom = Math.max(bottom, rect.bottom);
    }
    return bottom;
  };
  const columnSelector = (scope && scope.column) || 'main.page';
  const column = document.querySelector(columnSelector);
  if (!column) return [['no page column', columnSelector, null, null]];
  const section = (scope && scope.section && document.querySelector(scope.section)) ||
    column.querySelector('.tab-panel:not([hidden])') || column;
  const blockGap = parseFloat(getComputedStyle(column).getPropertyValue('--block-gap')) || 0;
  const findings = [];

  // gaps between blocks stacked one over the other, at every level of the section's wrappers
  const gaps = (holder) => {
    // in the order they are seen, top to bottom: a layout may set a block's place apart from its place in the page
    const blocks = blocksOf(holder).sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top);
    for (let index = 1; index < blocks.length; index++) {
      const above = blocks[index - 1].getBoundingClientRect(), below = blocks[index].getBoundingClientRect();
      const gap = below.top - above.bottom;
      if (below.top >= above.bottom - TOLERANCE && gap > 2 * blockGap + TOLERANCE)
        findings.push(['gap between blocks', where(blocks[index - 1]) + ' → ' + where(blocks[index]), round(gap),
          2 * blockGap]);
    }
    for (const block of blocks) if (!panel(block)) gaps(block);
  };
  gaps(section);

  for (const element of section.querySelectorAll('*')) {
    if (!shown(element) || !panel(element)) continue;
    const box = element.getBoundingClientRect(), style = getComputedStyle(element);
    const innerTop = box.top + parseFloat(style.borderTopWidth);
    const innerBottom = box.bottom - parseFloat(style.borderBottomWidth) - parseFloat(style.paddingBottom);
    // a painted shape with nothing in its flow (a chart's bar, its count laid above it) holds no content to end early
    const bottom = contentBottom(element);
    if (bottom === -Infinity) continue;
    const band = innerBottom - bottom;
    if (band > FOOT_BAND) findings.push(['empty band at a panel\'s foot', where(element), round(band), FOOT_BAND]);
    // a panel that opens with a photo: the photo reaches its top, but for the mat a print has around it
    let first = blocksOf(element)[0];
    while (first && !first.matches(MEDIA) && blocksOf(first).length) first = blocksOf(first)[0];
    if (first && first.matches(MEDIA)) {
      // A leading icon beside the heading shares its row with the words.
      const photo = first.getBoundingClientRect();
      const beside = blocksOf(first.parentElement).some((sibling) => {
        if (sibling === first || !sibling.textContent.trim()) return false;
        const text = sibling.getBoundingClientRect();
        return (text.left >= photo.right || text.right <= photo.left) && text.top < photo.bottom && text.bottom > photo.top;
      });
      if (beside) continue;
      const mat = parseFloat(style.getPropertyValue('--photo-mat')) || 0;
      const above = photo.top - innerTop;
      if (above > mat + TOLERANCE) findings.push(['photo below its panel\'s top', where(element), round(above), mat]);
    }
  }

  const wide = document.documentElement.scrollWidth - innerWidth;
  if (wide > 1) findings.push(['page wider than the screen', 'html', document.documentElement.scrollWidth, innerWidth]);
  return findings;
}
