// Everything visible that should fit: text cut short, an element off the screen, a button on two lines, an icon outside
// its button, the test-mode notice covering the header. Returns one [problem, where, ...measures] per finding.
() => {
  const vw = innerWidth, out = [];
  const visible = el => { const r = el.getBoundingClientRect(), s = getComputedStyle(el);
    return r.width > 1 && r.height > 1 && s.visibility !== 'hidden' && !el.closest('[hidden]') && !el.closest('[inert]'); };
  const name = el => (el.id ? '#' + el.id : el.tagName.toLowerCase() + (el.classList[0] ? '.' + el.classList[0] : ''))
    + ' «' + (el.textContent || el.getAttribute('aria-label') || '').replace(/\s+/g, ' ').trim().slice(0, 45) + '»';
  // text lines only (an icon sits a little lower than its text: not a second line, nor is a count laid over the icon,
  // placed absolutely)
  const overlaid = (node, el) => { for (let p = node.parentElement; p && p !== el; p = p.parentElement)
    if (['absolute', 'fixed'].includes(getComputedStyle(p).position)) return true; return false; };
  const lines = el => {
    const centres = [], w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    for (let t = w.nextNode(); t; t = w.nextNode()) { if (!t.textContent.trim() || overlaid(t, el)) continue;
      const r = document.createRange(); r.selectNodeContents(t);
      for (const q of r.getClientRects()) if (q.width > 2 && q.height > 4) centres.push((q.top + q.bottom) / 2); }
    // Measure offsets from the first centre on each line. Rounding absolute positions can split
    // an icon and its label across a bin boundary even when their centres differ by less than 1 px.
    let first = -Infinity, count = 0;
    for (const y of centres.sort((a, b) => a - b)) if (y - first >= 6) { first = y; count++; }
    return count; };
  if (document.documentElement.scrollWidth > vw + 1) out.push(['page wider than the screen', document.documentElement.scrollWidth + ' > ' + vw]);
  for (const el of document.querySelectorAll('button, a, select, label, h1, h2, h3, .chips, nav.tabs, #status')) {
    if (!visible(el)) continue;
    const r = el.getBoundingClientRect(), inChipRow = el.parentElement && el.parentElement.closest('.chips');
    const width = el.clientWidth || Math.ceil(r.width);
    if (el.scrollWidth > width + 2 && !el.matches('.chips')) out.push(['text cut short', name(el), el.scrollWidth + ' > ' + width]);
    if (!inChipRow && (r.right > vw + 1 || r.left < -1)) out.push(['off the screen', name(el), Math.round(r.left) + '..' + Math.round(r.right)]);
    // Native SettingsSectionRow has two lines; SpeciesTile is a multirow button with name, scientific name and dates.
    const settingsSection = el.matches('.settings-section-link'), albumTile = el.matches('.album-seen-tile, .guide-tile, .guide-reference');
    const maximumLines = settingsSection ? 2 : albumTile ? 4 : 1;
    // On narrow screens the badge occupies the icon slot above the caption.
    // Measure each line independently and still check the entire button's bounds.
    if (el.matches('.nav-item') && getComputedStyle(el).flexDirection === 'column') {
      for (const part of el.querySelectorAll(':scope > span')) {
        if (visible(part) && (lines(part) > 1 || part.scrollWidth > part.clientWidth + 1))
          out.push(['navigation label does not fit', name(el), name(part)]);
      }
    } else if (el.tagName === 'BUTTON' && !el.closest('nav.tabs, .visit-place-row') && lines(el) > maximumLines)
      out.push([settingsSection ? 'settings section exceeds two lines' : albumTile ? 'species card exceeds four text rows' : 'button on two lines', name(el), lines(el)]);
    if ((settingsSection || albumTile) && el.scrollHeight > el.clientHeight + 1)
      out.push(['structured control text clipped vertically', name(el), el.scrollHeight + ' > ' + el.clientHeight]);
    if (el.matches('.nav-action')) for (const pseudo of ['::before', '::after']) {
      const rim = getComputedStyle(el, pseudo);
      if (rim.display !== 'none' && !['none', 'normal'].includes(rim.content)
          && (parseFloat(rim.width) > r.width + 4 || parseFloat(rim.height) > r.height + 4))
        out.push(['navigation rim exceeds its control', name(el), pseudo, rim.width + ' x ' + rim.height]);
    }
    if (albumTile) {
      const pictures = el.querySelector('.album-pictures'), caption = el.querySelector('.album-name-row');
      if (pictures && caption) {
        const row = pictures.getBoundingClientRect(), label = caption.getBoundingClientRect();
        for (const part of pictures.children) { const q = part.getBoundingClientRect();
          if (q.left < row.left - 1 || q.right > row.right + 1 || q.top < row.top - 1 || q.bottom > row.bottom + 1)
            out.push(['species picture outside its row', name(el)]);
          if (q.bottom > label.top + 1) out.push(['species picture overlaps its label', name(el)]);
        }
      }
    }
    // An image that draws nothing (no picture yet: no box) cannot stick out of its button.
    for (const img of el.querySelectorAll('img')) { const q = img.getBoundingClientRect();
      if (el.tagName === 'BUTTON' && !el.classList.contains('thumbnail-button') && q.width > 0 && q.height > 0 && (q.right > r.right + 1 || q.left < r.left - 1 || q.bottom > r.bottom + 1))
        out.push(['icon outside its button', name(el)]); }
  }
  // Controls can all fit while the flex layout shrinks the video to zero on a short phone.
  const player = document.querySelector('#visit-dialog.is-on #visit-player:not([hidden])');
  if (player) {
    const video = player.querySelector('#visit-video');
    const controls = player.querySelector('.video-controls');
    if (video && controls && visible(controls) && !video.hidden) {
      const r = video.getBoundingClientRect(), c = controls.getBoundingClientRect();
      if (r.height + 1 < Math.min(innerHeight * 0.4, vw * 0.45) || r.width + 1 < Math.min(140, vw / 3))
        out.push(['video too small for playback', name(video), Math.round(r.width), Math.round(r.height)]);
      if (Math.min(r.right, c.right) > Math.max(r.left, c.left) + 1 &&
          Math.min(r.bottom, c.bottom) > Math.max(r.top, c.top) + 1)
        out.push(['playback controls overlap the video', name(video)]);
      const caption = document.querySelector('#visit-time-caption');
      if (caption && visible(caption)) {
        const rect = caption.getBoundingClientRect();
        if (Math.min(r.right, rect.right) > Math.max(r.left, rect.left) + 1 &&
            Math.min(r.bottom, rect.bottom) > Math.max(r.top, rect.top) + 1)
          out.push(['visit time overlaps the video', name(caption)]);
      }
    }
  }
  const notice = document.getElementById('multivista-banner');
  // As the page scrolls, the header can pass behind the fixed notice.
  if (notice && visible(notice) && scrollY <= 1) { const a = notice.getBoundingClientRect();
    for (const el of document.querySelectorAll('header button, header h1, header .marca, #help')) { if (!visible(el)) continue;
      const b = el.getBoundingClientRect();
      if (a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom) out.push(['the test-mode notice covers', name(el)]); } }
  return out;
}
