import vm from 'node:vm';

export function harness(source) {
  let writes = 0, failedPaint = false;
  const frames = [], mutations = [], sizes = [], queries = [], events = new Map();
  class Node {
    constructor(name, classes = '') {
      this.name = name; this.nodeType = 1; this.parentElement = null; this.children = []; this.attributes = new Map();
      const names = new Set(classes.split(/\s+/).filter(Boolean));
      this.classList = {add: value => names.add(value), remove: value => names.delete(value), contains: value => names.has(value)};
      this.style = {visibility: 'visible', position: 'relative', transform: 'none', getPropertyValue: () => '#fff'};
      this.before = {visibility: 'visible', position: 'absolute', display: 'block', boxSizing: 'border-box',
        inset: '0px', padding: '1px', width: '200px', height: '100px', content: '""', maskImage: 'linear-gradient()',
        backgroundImage: 'linear-gradient(), conic-gradient()', borderTopLeftRadius: '22px',
        borderTopRightRadius: '22px', borderBottomRightRadius: '22px', borderBottomLeftRadius: '22px'};
    }
    setAttribute(name, value) { writes++; this.attributes.set(name, String(value)); }
    getAttribute(name) { return this.attributes.get(name) ?? null; }
    hasAttribute(name) { return this.attributes.has(name); }
    removeAttribute(name) { if (this.attributes.delete(name)) writes++; }
    matches(selector) {
      if (selector.includes(',')) return selector.split(',').some(part => this.matches(part));
      if (selector === '[hidden]') return this.hasAttribute('hidden');
      if (/^\.[\w-]+$/.test(selector)) return this.classList.contains(selector.slice(1));
      return selector.toLowerCase() === this.name.toLowerCase();
    }
    closest(selector) { for (let node = this; node; node = node.parentElement) if (node.matches(selector)) return node; return null; }
    contains(node) { return node === this || this.children.some(child => child.contains(node)); }
    querySelectorAll(selector) { return this.children.flatMap(child => [...(child.matches(selector) ? [child] : []), ...child.querySelectorAll(selector)]); }
    querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
    appendChild(child) { child.remove(); child.parentElement = this; this.children.push(child); return child; }
    append(...children) { children.forEach(child => this.appendChild(child)); }
    prepend(child) { child.remove(); child.parentElement = this; this.children.unshift(child); }
    remove() { if (this.parentElement) { const list = this.parentElement.children; list.splice(list.indexOf(this), 1); this.parentElement = null; } }
    get isConnected() { return this === root || !!this.parentElement?.isConnected; }
    getClientRects() { return this.isConnected && !this.closest('[hidden]') ? [{}] : []; }
    getBBox() { if (failedPaint) throw Error(); return {width: +this.getAttribute('width'), height: +this.getAttribute('height')}; }
  }
  const root = new Node('html'), body = new Node('body'), host = new Node('article', 'surface');
  root.dataset = {theme: 'vidrio'}; root.appendChild(body); body.appendChild(host);
  const document = {documentElement: root, hidden: false, querySelectorAll: selector => root.querySelectorAll(selector),
    createElementNS: (_, name) => new Node(name), addEventListener: (name, fn) => events.set(name, fn)};
  class MutationObserver { constructor(fn) { this.callback = fn; mutations.push(this); } observe() {} }
  class ResizeObserver {
    constructor(fn) { this.callback = fn; this.observed = new Set(); sizes.push(this); }
    observe(node) { this.observed.add(node); } unobserve(node) { this.observed.delete(node); }
  }
  const context = vm.createContext({document, SVGElement: Node, MutationObserver, ResizeObserver,
    requestAnimationFrame: fn => frames.push(fn), getComputedStyle: (node, pseudo) => pseudo ? node.before : node.style,
    matchMedia: () => { const query = {matches: false, addEventListener: (_, fn) => { query.change = fn; }}; queries.push(query); return query; },
    window: {addEventListener: (name, fn) => events.set(name, fn)}});
  vm.runInContext(source, context);
  const step = () => { const next = frames.splice(0); next.forEach(fn => fn()); };
  const notify = record => mutations[0].callback([{type: 'childList', target: host, addedNodes: [], removedNodes: [], ...record}]);
  return {host, root, body, Node, step, notify, sizes, queries, events, frames,
    writes: () => writes, fail: () => { failedPaint = true; }};
}
