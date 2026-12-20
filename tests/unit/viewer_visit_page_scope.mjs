// The viewer's visit page scripts in one shared scope, as the page runs them, over a small stand-in for the page's
// elements: enough for the scripts to load, open a visit and answer what they drew. The tracking drawing and the rest
// of the page are stand-ins that record what they were asked.
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const VIEWER = new URL('../../tools/multivista/viewer/', import.meta.url);
export const VISIT_PAGE_SCRIPTS = ['texts.js', 'common.js', 'date-words.js', 'species-names.js', 'bird-count.js', 'species-counts.js',
  'photo-loading.js', 'visits-list.js', 'visit-runs.js', 'todays-best.js', 'species-art.js', 'visit-toast.js', 'visit-seen.js', 'visit-dialog.js',
  'visit-toolbar.js', 'visit-player-card.js', 'visit-photos.js', 'visit-facts-panel.js', 'visit-place-sheet.js',
  'species-picker.js', 'visit-save.js', 'visit-deletion.js', 'visit-steps.js', 'visit-address.js', 'media-fullscreen.js'];

class FakeElement {
  constructor(id, tag = 'div') {
    Object.assign(this, { id, tagName: tag.toUpperCase(), hidden: false, muted: false, paused: true, ended: false,
      currentTime: 0, duration: NaN, attributes: {}, dataset: {}, children: [], listeners: {}, value: '',
      textContent: '', innerHTML: '', className: '', disabled: false, clientWidth: 739, src: '', title: '' });
    const classes = new Set();
    this.classList = {
      add: (...names) => names.forEach(name => classes.add(name)),
      remove: (...names) => names.forEach(name => classes.delete(name)),
      toggle: (name, on = !classes.has(name)) => (on ? classes.add(name) : classes.delete(name), on),
      contains: name => classes.has(name),
    };
    const properties = {};
    this.style = { setProperty: (name, value) => { properties[name] = value; }, getPropertyValue: name => properties[name] ?? '' };
  }
  setAttribute(name, value) { this.attributes[name] = String(value); }
  getAttribute(name) { return Object.hasOwn(this.attributes, name) ? this.attributes[name] : null; }
  removeAttribute(name) { delete this.attributes[name]; }
  hasAttribute(name) { return Object.hasOwn(this.attributes, name); }
  toggleAttribute(name, on) { if (on) this.attributes[name] = ''; else delete this.attributes[name]; }
  addEventListener(type, listener) { (this.listeners[type] ||= []).push(listener); }
  removeEventListener(type, listener) { this.listeners[type] = this.listeners[type]?.filter(item => item !== listener); }
  dispatch(type, extra = {}) { for (const listener of this.listeners[type] || []) listener({ type, target: this, ...extra }); }
  replaceChildren(...children) { this.children = children; }
  append(...children) { this.children.push(...children); }
  before() {}
  insertAdjacentHTML(position, html) { this.innerHTML += html; }
  querySelector(selector) { return this.scope.element(this.id + ' ' + selector); }
  querySelectorAll() { return []; }
  closest() { return null; }
  contains() { return false; }
  focus() {}
  select() {}
  click() { this.onclick?.(); }
  play() { this.paused = false; this.dispatch('play'); return Promise.resolve(); }
  pause() { this.paused = true; this.dispatch('pause'); }
  load() {}
  setPointerCapture() {}
  hasPointerCapture() { return false; }
  getClientRects() { return this.hidden ? [] : [{}]; }
  getBoundingClientRect() { return { left: 0, top: 0, width: this.clientWidth, height: 36, right: this.clientWidth, bottom: 36 }; }
  get parentElement() { return this.scope.element(this.id + ' parent'); }
}

// {scope, element, run, requests}: the scripts loaded; `requests` lists every fetch as [method, address]
export function visitPage({ language = 'es', answers = {} } = {}) {
  const elements = new Map(), requests = [];
  const scope = {};
  const element = (id, tag) => {
    if (!elements.has(id)) { const made = new FakeElement(id, tag); made.scope = scope; elements.set(id, made); }
    return elements.get(id);
  };
  scope.element = element;
  let made = 0;
  const document = { getElementById: id => element(id), querySelector: selector => element(selector),
    querySelectorAll: () => [], createElement: tag => element(`made-${tag}-${made++}`, tag),
    addEventListener() {}, body: element('body') };
  const respond = (address, init = {}) => {
    requests.push([init.method || 'GET', address]);
    const found = Object.entries(answers).find(([start]) => address.startsWith(start));
    const [status, body] = found ? found[1] : [404, null];
    return Promise.resolve({ ok: status >= 200 && status < 300, status, json: () => Promise.resolve(body),
      blob: () => Promise.resolve(new Blob(['file'])) });
  };
  Object.assign(scope, {
    window: { scrollTo() {}, addEventListener() {} }, document, navigator: { userAgent: 'test', language: language === 'en' ? 'en-US' : 'es-AR', maxTouchPoints: 0 },
    localStorage: { getItem: key => (key === 'viewer-language' ? language : null), setItem() {} },
    sessionStorage: { getItem: () => null, setItem() {} },
    history: { pushState() {}, replaceState() {}, back() { scope.wentBack = (scope.wentBack || 0) + 1; }, state: null },
    location: { reload() {}, hash: '', pathname: '/', search: '' }, fetch: respond, Blob, File, URL, Intl, Math, JSON, Promise, Map, Set, Number, String,
    setTimeout, clearTimeout, console,
    addEventListener() {}, matchMedia: () => ({ matches: false, addEventListener() {} }),
    getComputedStyle: () => ({ width: '64px', rowGap: '14px' }), requestAnimationFrame: () => 0, cancelAnimationFrame() {},
    ResizeObserver: class { observe() {} }, Image: class { addEventListener() {} removeEventListener() {} remove() {} },
    // the rest of the page, as stand-ins
    syncPhoneLive() {}, stopLiveView() {}, startLiveView() {}, enlargePhoto() {}, closeEnlargedPhoto() {}, forgetBackdropVisit() {},
    pollStatus() {}, readAddress() {}, showColumnPage() {}, hideColumnPage() {}, updateColumnPages() {},
    setColumnPageOrigin() {}, markReturnedOrigin() {}, dialogs: [],
    openDialog(dialog) { dialog.hidden = false; }, closeDialog(dialog) { dialog.hidden = true; },
    followVideoTrack(video, looks) { scope.followed = looks; }, showWhereTrack() {}, renderWhereMarker() {},
    refreshVideoTrack() {}, trackLooks: looks => looks.filter(look => look.box),
    selectedCamera: '', phoneViewMode: '', STORED_LIVE_MODE: 'vivo',
  });
  vm.createContext(scope);
  vm.runInContext(readFileSync(new URL('../../app/multivista/js/visit-tracking.js', import.meta.url), 'utf8'), scope);
  vm.runInContext(readFileSync(new URL('locales/es.js', VIEWER), 'utf8') + readFileSync(new URL('locales/en.js', VIEWER), 'utf8'), scope);
  for (const file of VISIT_PAGE_SCRIPTS) vm.runInContext(readFileSync(new URL('js/' + file, VIEWER), 'utf8'), scope, { filename: file });
  return { scope, element, run: code => vm.runInContext(code, scope), requests };
}
