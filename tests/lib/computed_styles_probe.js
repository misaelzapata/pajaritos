// The computed style of every element of the page, for comparing two apps.
//
// Elements are taken in document order: <html>, <body> and everything inside <body>, except the ones that never
// draw anything (scripts, style sheets, templates): moving a script or a style sheet is not a change of style.
// An element is known by its place, which is its parent's position in this list and its tag, never by its id or
// its classes: those may be renamed. Custom properties are left out for the same reason; what they do shows in the
// properties that use them. The app's own address is cut out of every value, so that a picture named by a style
// sheet reads the same on both sides.
//
// A pseudo-element (::before, ::after) is read whole when it has content, and as its `content` alone when it has
// none: then it draws nothing.
//
// Two values are not read as the browser gives them, because two loads of one page give them differently:
// - a margin of an element is read as the style sheets compute it (`auto`, a length), where the browser has a
//   computed style map, and not as the layout used it. Chrome answers the used size of an `auto` margin from an
//   earlier layout: 0px in one load and 40px in another for the same centered box. Firefox has no such map; its
//   used margins are the same in every load;
// - the ratio a canvas, a picture or a video takes from its `width` and `height` attributes ("auto 716 / 538") is
//   read as `auto`. A script gives a canvas those attributes when it draws, at a moment of its own; what a style
//   sheet says of the ratio comes without them.
//
// Without `full`, the answer is one item per element, [parent's position, tag, fingerprint]: the fingerprint is a
// hash of every property of the element and of its pseudo-elements.
// With `full`, a list of positions, the answer is the whole style of those elements, {position: {label, style}}:
// `label` is the element as a person would name it, and the properties of a pseudo-element are named with it in
// front ("::before content").
({ownAddress, full}) => {
  const NEVER_DRAWN = new Set(['SCRIPT', 'STYLE', 'LINK', 'META', 'TITLE', 'BASE', 'TEMPLATE', 'NOSCRIPT']);
  const PSEUDO_ELEMENTS = ['::before', '::after'];
  const properties = [...getComputedStyle(document.documentElement)].filter(name => !name.startsWith('--'));
  const elements = [document.documentElement, document.body,
    ...[...document.body.querySelectorAll('*')].filter(e => !NEVER_DRAWN.has(e.tagName) && !e.closest('template'))];
  const position = new Map(elements.map((element, index) => [element, index]));
  const parentOf = element => {
    let parent = element.parentElement;
    while (parent && !position.has(parent)) parent = parent.parentElement;
    return parent ? position.get(parent) : -1;
  };
  const NO_CONTENT = new Set(['none', 'normal', '']);
  const MARGINS = new Set(properties.filter(name => /^margin-(top|right|bottom|left|block|inline)/.test(name)));
  const ratioFromAttributes = element => `auto ${element.getAttribute('width')} / ${element.getAttribute('height')}`;
  // [property, value] of everything read of an element, or of one of its pseudo-elements.
  const styleOf = (element, pseudo) => {
    const style = getComputedStyle(element, pseudo);
    const computed = !pseudo && element.computedStyleMap ? element.computedStyleMap() : null;
    const read = name => {
      if (computed && MARGINS.has(name)) return String(computed.get(name));
      const given = style.getPropertyValue(name);
      return name === 'aspect-ratio' && !pseudo && given === ratioFromAttributes(element) ? 'auto' : given;
    };
    const value = name => read(name).split(ownAddress).join('');
    if (pseudo && NO_CONTENT.has(value('content'))) return [['content', value('content')]];
    return properties.map(name => [name, value(name)]);
  };
  if (full) {
    const answer = {};
    for (const index of full) {
      const element = elements[index];
      const classes = [...element.classList].map(name => '.' + name).join('');
      const style = Object.fromEntries(styleOf(element));
      for (const pseudo of PSEUDO_ELEMENTS) {
        for (const [name, value] of styleOf(element, pseudo)) style[pseudo + ' ' + name] = value;
      }
      answer[index] = {label: element.tagName.toLowerCase() + (element.id ? '#' + element.id : '') + classes, style};
    }
    return answer;
  }
  const fingerprint = element => {
    let high = 0xdeadbeef;
    let low = 0x41c6ce57;
    for (const pseudo of [undefined, ...PSEUDO_ELEMENTS]) {
      for (const [, value] of styleOf(element, pseudo)) {
        for (let k = 0; k < value.length; k++) {
          const code = value.charCodeAt(k);
          high = Math.imul(high ^ code, 2654435761);
          low = Math.imul(low ^ code, 1597334677);
        }
        // The end of a value is part of the fingerprint: "1px" then "2px" is not "1px2" then "px".
        high = Math.imul(high ^ 0x1f, 2654435761);
        low = Math.imul(low ^ 0x1f, 1597334677);
      }
    }
    return (high >>> 0).toString(36) + '.' + (low >>> 0).toString(36);
  };
  return elements.map(element => [parentOf(element), element.tagName.toLowerCase(), fingerprint(element)]);
}
