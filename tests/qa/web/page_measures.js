// What a reviewer checks by eye on one screen, measured: the header (sticky or not, logo and title sizes), the help
// button, the bottom tab bar, text cut short, elements off the screen and buttons on two lines.
// Returns one plain object; `problems` lists [kind, where, measure] like tests/lib/fit_probe.js.
() => {
  const viewportWidth = innerWidth, viewportHeight = innerHeight;
  const visible = (element) => {
    if (!element) return false;
    const box = element.getBoundingClientRect(), style = getComputedStyle(element);
    return box.width > 1 && box.height > 1 && style.visibility !== 'hidden' && style.display !== 'none' &&
      !element.closest('[hidden]') && !element.closest('[inert]');
  };
  const label = (element) => (element.id ? '#' + element.id : element.tagName.toLowerCase() +
    (element.classList[0] ? '.' + element.classList[0] : '')) + ' «' +
    (element.textContent || element.getAttribute('aria-label') || '').replace(/\s+/g, ' ').trim().slice(0, 50) + '»';
  const boxOf = (element) => {
    if (!element) return null;
    const box = element.getBoundingClientRect();
    return {left: Math.round(box.left), top: Math.round(box.top), width: Math.round(box.width),
      height: Math.round(box.height)};
  };
  const textLines = (element) => {
    const middles = new Set(), walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (!node.textContent.trim()) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      for (const rect of range.getClientRects()) if (rect.width > 2 && rect.height > 4) middles.add(Math.round((rect.top + rect.bottom) / 12));
    }
    return middles.size;
  };

  const header = document.querySelector('header.app-header, header.top, header');
  const headerStyle = header ? getComputedStyle(header) : null;
  const logoImage = header ? header.querySelector('h1 img:not([hidden])') : null;
  const visibleLogoImage = header ? [...header.querySelectorAll('h1 img')].find(visible) || null : null;
  const title = header ? header.querySelector('h1') : null;
  const titleStyle = title ? getComputedStyle(title) : null;
  const help = document.getElementById('help');
  const tabs = document.querySelector('nav.tabs');

  const problems = [];
  if (document.documentElement.scrollWidth > viewportWidth + 1)
    problems.push(['page wider than the screen', 'html', document.documentElement.scrollWidth + ' > ' + viewportWidth]);
  const candidates = document.querySelectorAll('button, a, select, label, h1, h2, h3, h4, p, span, li, summary, b, small, td, th');
  for (const element of candidates) {
    if (!visible(element)) continue;
    const box = element.getBoundingClientRect(), style = getComputedStyle(element);
    const clips = /hidden|clip|ellipsis/.test(style.overflow + style.overflowX + style.textOverflow) || style.textOverflow === 'ellipsis';
    if (clips && element.scrollWidth > element.clientWidth + 2 && element.textContent.trim())
      problems.push(['text cut short', label(element), element.scrollWidth + ' > ' + element.clientWidth]);
    if (clips && element.scrollHeight > element.clientHeight + 3 && element.textContent.trim() && style.webkitLineClamp !== 'none')
      problems.push(['text cut (clamped)', label(element), element.scrollHeight + ' > ' + element.clientHeight]);
    const inScroller = element.closest('.chips, [style*="overflow"], .scroll-row');
    if (!inScroller && (box.right > viewportWidth + 1 || box.left < -1) && box.width < viewportWidth * 3)
      problems.push(['off the screen', label(element), Math.round(box.left) + '..' + Math.round(box.right)]);
    if (element.tagName === 'BUTTON' && !element.closest('nav.tabs') && textLines(element) > 1)
      problems.push(['button on two lines', label(element), textLines(element)]);
    if (element.tagName === 'BUTTON' && box.height < 30 && box.width < 30 && !element.closest('nav.tabs'))
      problems.push(['small touch target', label(element), Math.round(box.width) + 'x' + Math.round(box.height)]);
  }

  return {
    viewport: [viewportWidth, viewportHeight],
    scrollY: Math.round(scrollY),
    pageHeight: document.documentElement.scrollHeight,
    header: header && {
      position: headerStyle.position, top: headerStyle.top, box: boxOf(header),
      logoSource: visibleLogoImage ? visibleLogoImage.currentSrc || visibleLogoImage.src : (logoImage ? logoImage.src : null),
      logoBox: boxOf(visibleLogoImage),
      titleText: title ? title.textContent.trim() : null,
      titleFontSize: titleStyle ? titleStyle.fontSize : null,
      titleFontWeight: titleStyle ? titleStyle.fontWeight : null,
    },
    help: help && {visible: visible(help), text: help.textContent.trim(), box: boxOf(help)},
    tabs: tabs && {visible: visible(tabs), position: getComputedStyle(tabs).position, box: boxOf(tabs)},
    problems,
  };
}
