// The content column's geometry (Multivista's viewer), the Mac app's rules (multivista/mac ColumnLayoutCheck.swift on
// the mac-new-design branch): every block of a screen starts on the column's left edge, a block reaching across ends
// on its right edge, nothing is drawn past the column or the window, the first block starts at the column's top, and
// the blocks stack one gap apart. It returns the blocks it measured, for the empty-band reading of the cards and the
// comparison with the Mac app's drawings, and its findings.
//
// A screen's blocks are found as a person sees them: a wrapper with no surface of its own (no background, border or
// shadow) is looked through to the blocks stacked in it; a row of things side by side (a flex row, a grid row) is one
// block, and the rows of a grid of tiles together are one (a grid's lone tile is one too), as is a list of alike
// things stacked (the same element and classes, one under the other), whose own spacing is the list's; a heading
// with what goes with it is one. A block is measured where it is drawn: a block with a surface by its box (and a
// plate a ::before draws around it), any other across by what shows in it (its words, its parts with a surface, its
// pictures, each cut by the parts that clip it) and up and down by its lines.
//
// scope: {root, columns, left, right, top, gap, tolerance}: the screen's root element; the selectors of columns side
// by side in it, each with its own blocks (none: one column); the column's edges and the first block's top expected,
// in window pixels (top null: not measured); the gap between blocks. Passed to page.evaluate: it uses nothing from
// outside.
(scope) => {
  const TOLERANCE = scope.tolerance ?? 1;
  // nothing moves while the probe reads: every element's style and box is read once
  const styles = new Map(), marks = new Map(), boxes = new Map();
  const styleOf = (element, pseudo) => {
    const read = pseudo ? marks : styles;
    if (!read.has(element)) read.set(element, getComputedStyle(element, pseudo));
    return read.get(element);
  };
  const CONTROLS = 'button, a, input, select, textarea, img, video, canvas, svg, picture, iframe';
  const round = (value) => Math.round(value * 10) / 10;
  const transparent = (colour) => colour === 'transparent' || /rgba\(.*,\s*0\)$/.test(colour);
  const shown = (element) => {
    if (!element.getClientRects().length || element.closest('[hidden]')) return false;
    const style = styleOf(element);
    return style.visibility !== 'hidden' && style.position !== 'fixed' && Number(style.opacity) > 0;
  };
  const where = (element) => (element.id ? '#' + element.id : element.tagName.toLowerCase() +
    (element.classList.length ? '.' + [...element.classList].join('.') : '')) + ' «' +
    (element.textContent || element.getAttribute('aria-label') || '').replace(/\s+/g, ' ').trim().slice(0, 32) + '»';
  const painted = (style) => !transparent(style.backgroundColor) || style.backgroundImage !== 'none' ||
    style.boxShadow !== 'none' || ['Top', 'Right', 'Bottom', 'Left'].some((side) =>
      parseFloat(style[`border${side}Width`]) > 0 && !transparent(style[`border${side}Color`]));
  const surfaced = (element) => element.matches(CONTROLS) || painted(styleOf(element));
  const box = (element) => {
    if (!boxes.has(element)) {
      const r = element.getBoundingClientRect();
      boxes.set(element, {l: r.left, t: r.top, r: r.right, b: r.bottom});
    }
    return boxes.get(element);
  };
  const union = (rects) => rects.reduce((a, b) => a ? {l: Math.min(a.l, b.l), t: Math.min(a.t, b.t),
    r: Math.max(a.r, b.r), b: Math.max(a.b, b.b)} : b, null);
  const meet = (a, b) => ({l: Math.max(a.l, b.l), t: Math.max(a.t, b.t), r: Math.min(a.r, b.r), b: Math.min(a.b, b.b)});
  const empty = (rect) => !rect || rect.r - rect.l < 0.5 || rect.b - rect.t < 0.5;
  const root = document.querySelector(scope.root);
  if (!root) return {blocks: [], findings: [['no screen', scope.root, null, null]]};
  // a rect as drawn: cut by every ancestor up to the root (and the root) that clips what overflows it
  const clipped = (node, rect) => {
    for (let parent = node.parentElement; parent && rect; parent = parent.parentElement) {
      const style = styleOf(parent);
      if (style.overflowX !== 'visible' || style.overflowY !== 'visible') rect = meet(rect, box(parent));
      if (parent === root) break;
    }
    return empty(rect) ? null : rect;
  };
  // a plate a ::before draws around the element (a heading's), where it reaches past the element's box
  const plateOf = (element) => {
    const mark = styleOf(element, '::before');
    if (['none', 'normal'].includes(mark.content) || mark.position !== 'absolute' || !painted(mark)) return null;
    const insets = ['top', 'right', 'bottom', 'left'].map((side) => parseFloat(mark[side]));
    if (insets.some(Number.isNaN)) return null;
    const own = box(element);
    return {l: own.l + insets[3], t: own.t + insets[0], r: own.r - insets[1], b: own.b - insets[2]};
  };
  // what shows of an element: its surfaces, words and pictures (or its surfaces and pictures only), each where it is
  // drawn
  const ink = (element, words = true) => {
    const rects = [];
    const visit = (node) => {
      if (node.nodeType === Node.TEXT_NODE) {
        if (!words || !node.textContent.trim()) return;
        const range = document.createRange();
        range.selectNodeContents(node);
        for (const rect of range.getClientRects()) {
          const drawn = clipped(node, {l: rect.left, t: rect.top, r: rect.right, b: rect.bottom});
          if (drawn) rects.push(drawn);
        }
        return;
      }
      if (node.nodeType !== Node.ELEMENT_NODE || node.closest('[hidden]')) return;
      // a box-less wrapper (display: contents, as the date row's chips on a computer) shows through its children
      if (styleOf(node).display === 'contents') {
        for (const child of node.childNodes) visit(child);
        return;
      }
      if (!node.getClientRects().length) return;
      const style = styleOf(node);
      if (style.visibility === 'hidden' || style.display === 'none' || Number(style.opacity) === 0) return;
      const plate = plateOf(node);
      if (plate) rects.push(clipped(node, plate) || plate);
      if (surfaced(node)) {
        const drawn = clipped(node, box(node));
        if (drawn) rects.push(drawn);
        return;
      }
      for (const child of node.childNodes) visit(child);
    };
    visit(element);
    return union(rects.filter(Boolean));
  };
  // A block with a surface is drawn as its box (and a plate round it); any other across what shows in it, and from
  // the top of its first line to the foot of its last, as the Mac measures words by their line, not their letters,
  // with the surfaces in it that reach beyond.
  const drawn = (element) => {
    // The camera caption keeps the same padded plate when the theme makes it transparent.
    if (surfaced(element) || element.classList.contains('caption-plate'))
      return union([box(element), plateOf(element)].filter(Boolean));
    const across = ink(element);
    if (!across) return box(element);
    const lines = union([box(element), ink(element, false)].filter(Boolean));
    return {l: across.l, t: lines.t, r: across.r, b: lines.b};
  };
  const display = (element) => styleOf(element).display;
  const kidsOf = (element) => [...element.children].flatMap((child) =>
    display(child) === 'contents' ? kidsOf(child) : shown(child) && styleOf(child).position !== 'absolute'
      ? [child] : []);
  const ownWords = (element) => [...element.childNodes].some((node) =>
    node.nodeType === Node.TEXT_NODE && node.textContent.trim());
  // the children in rows: a child that overlaps another vertically shares its row
  const rowsOf = (kids) => {
    const rows = [];
    for (const kid of [...kids].sort((a, b) => box(a).t - box(b).t)) {
      const rect = box(kid);
      const row = rows.find((one) => one.some((other) => {
        const o = box(other);
        return Math.min(rect.b, o.b) - Math.max(rect.t, o.t) > TOLERANCE;
      }));
      if (row) row.push(kid); else rows.push([kid]);
    }
    return rows;
  };
  // what makes stacked siblings alike: their element and classes, but for the state classes
  const kind = (element) => element.tagName + '.' + [...element.classList].filter((name) =>
    name !== 'on' && !name.startsWith('is-')).sort().join('.');
  // a card opening with a picture across it: its top is the picture, never an empty band
  const opensWithPicture = (element) => {
    const own = element.getBoundingClientRect();
    return [...element.querySelectorAll('img, video, canvas')].some((picture) => {
      const r = picture.getBoundingClientRect();
      return r.top <= own.top + 4 && r.width >= own.width / 2;
    });
  };
  const leaf = (element) => ({element, name: where(element), rect: drawn(element),
    card: surfaced(element) && !element.matches(CONTROLS) && element.getBoundingClientRect().height >= 64 &&
      !opensWithPicture(element)});
  // a heading with what goes with it (its date, its state, its view switch) is one block, its plate drawn or not
  const extract = (element) => {
    const kids = kidsOf(element);
    if (surfaced(element) || element.classList.contains('heading-plate') || !kids.length || ownWords(element) ||
        kids.some((kid) => display(kid).startsWith('inline'))) return [leaf(element)];
    const style = styleOf(element);
    if (style.display.endsWith('flex') && !style.flexDirection.startsWith('column'))
      return kids.length === 1 ? extract(kids[0]) : [leaf(element)];
    const rows = rowsOf(kids);
    // a grid's one tile in its row (a day with one visit) is a tile, its words and picture together
    const tile = (kid) => style.display.endsWith('grid') &&
      box(kid).r - box(kid).l < box(element).r - box(element).l - TOLERANCE;
    if (rows.length === 1) return rows[0].length > 1 ? [leaf(element)] : tile(rows[0][0]) ? [leaf(rows[0][0])]
      : extract(rows[0][0]);
    const blocks = [];
    let run = null, list = null;
    for (const row of rows) {
      // the last row of a grid of tiles may hold one tile: it is still the grid's
      if (row.length === 1 && run && run.kinds.has(kind(row[0]))) {
        run.rect = union([run.rect, drawn(row[0])]);
        continue;
      }
      if (row.length === 1) {
        run = null;
        const [only] = row;
        if (tile(only)) {
          blocks.push(leaf(only));
          list = null;
          continue;
        }
        if (list && list.kind === kind(only)) {
          list.block.rect = union([list.block.rect, drawn(only)]);
          list.block.name = list.block.name.replace(/( \(a list\))?$/, ' (a list)');
          continue;
        }
        const found = extract(only);
        blocks.push(...found);
        list = found.length === 1 && found[0].element === only ? {kind: kind(only), block: found[0]} : null;
        continue;
      }
      list = null;
      const rect = union(row.map(drawn));
      if (run) {
        run.rect = union([run.rect, rect]);
        run.rows += 1;
      } else {
        blocks.push(run = {element, name: where(element) + ' (its tiles)', rect, card: false, kinds: new Set(),
          rows: 1, firstRow: rect});
      }
      row.forEach((tile) => run.kinds.add(kind(tile)));
    }
    return blocks;
  };

  const findings = [];
  const split = (scope.columns || []).map((selector) => [selector, root.querySelector(selector)])
    .filter(([, column]) => column && shown(column));
  const columns = split.length ? split : [['main', root]];
  const measured = [];
  for (const [name, column] of columns) {
    const blocks = (column === root ? kidsOf(root).flatMap(extract) : extract(column)).filter((block) =>
      !empty(block.rect));
    blocks.forEach((block) => measured.push({column: name, ...block}));
  }
  // the column's edges: the screen's for one column; side by side, the first starts on its left and the last ends on
  // its right, and each keeps one right edge of its own
  const byColumn = new Map();
  measured.forEach((block) => byColumn.set(block.column, [...(byColumn.get(block.column) || []), block]));
  const names = [...byColumn.keys()];
  names.forEach((name, index) => {
    const blocks = byColumn.get(name);
    const left = index === 0 ? scope.left : Math.min(...blocks.map((block) => block.rect.l));
    const right = index === names.length - 1 ? scope.right : Math.max(...blocks.map((block) => block.rect.r));
    const width = right - left;
    for (const block of blocks) {
      if (Math.abs(block.rect.l - left) > TOLERANCE)
        findings.push(['left edge', `${name}: ${block.name}`, round(block.rect.l), round(left)]);
      // a wide card ends on the right edge, and so does a full row of tiles: the first of two rows or more (a grid's
      // last row may hold fewer)
      const ends = block.firstRow ? (block.rows > 1 ? block.firstRow.r : null)
        : block.card && block.rect.r - block.rect.l > (2 * width) / 3 ? block.rect.r : null;
      if ((ends !== null && Math.abs(ends - right) > TOLERANCE) || block.rect.r > right + TOLERANCE)
        findings.push(['right edge', `${name}: ${block.name}`, round(ends ?? block.rect.r), round(right)]);
    }
    const stacked = [...blocks].sort((a, b) => a.rect.t - b.rect.t);
    if (scope.top !== null && scope.top !== undefined && stacked.length &&
        Math.abs(stacked[0].rect.t - scope.top) > TOLERANCE)
      findings.push(['first block top', `${name}: ${stacked[0].name}`, round(stacked[0].rect.t), round(scope.top)]);
    for (let index = 1; index < stacked.length; index++) {
      const above = stacked[index - 1], below = stacked[index];
      if (below.rect.t < above.rect.b - TOLERANCE) continue;
      const gap = below.rect.t - above.rect.b;
      const wanted = Object.entries(scope.gapBefore || {}).find(([selector]) => below.element.matches(selector))?.[1] ?? scope.gap;
      if (Math.abs(gap - wanted) > TOLERANCE)
        findings.push(['gap', `${name}: ${above.name} → ${below.name}`, round(gap), wanted]);
    }
  });
  // nothing drawn past the column or the window: every word, surface and picture of the screen, as it is drawn; one
  // finding per block, its widest reach
  const sides = {l: scope.left - TOLERANCE, r: scope.right + TOLERANCE};
  const past = new Map();
  const walk = (node) => {
    for (const child of node.children) {
      if (!shown(child)) continue;
      if (surfaced(child) || ownWords(child)) {
        const rect = surfaced(child) ? clipped(child, box(child)) : ink(child);
        if (rect && (rect.l < sides.l || rect.r > sides.r || rect.l < -TOLERANCE || rect.r > innerWidth + TOLERANCE)) {
          const block = measured.find((one) => one.element.contains(child));
          const key = block ? `${block.column}: ${block.name}` : where(child);
          past.set(key, union([past.get(key), rect].filter(Boolean)));
          continue;
        }
      }
      walk(child);
    }
  };
  walk(root);
  for (const [key, rect] of past)
    findings.push(['past the column', key, `${round(rect.l)}–${round(rect.r)}`,
      `${round(scope.left)}–${round(scope.right)}`]);
  if (document.documentElement.scrollWidth > innerWidth + TOLERANCE)
    findings.push(['page wider than the window', 'html', document.documentElement.scrollWidth, innerWidth]);
  return {
    blocks: measured.map((block) => {
      const grouped = block.name.endsWith('(its tiles)') || block.name.endsWith('(a list)');
      const laid = grouped ? block.rect : box(block.element);
      const rounded = (rect) => ({l: round(rect.l), t: round(rect.t), r: round(rect.r), b: round(rect.b)});
      return {column: block.column, name: block.name, card: block.card, surfaced: surfaced(block.element),
        rect: rounded(block.rect), box: rounded(laid)};
    }),
    findings,
  };
}
