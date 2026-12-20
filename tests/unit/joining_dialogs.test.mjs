// A phone can lose its pairing while any dialog is still open. Exercise the real focus and inert stack.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import './app_modules.mjs';
import { installBrowserFixture } from './browser_fixture.mjs';

const { document, elements, stored } = installBrowserFixture();
const listeners = new Map();
document.addEventListener = (name, callback) => listeners.set(name, callback);
const create = document.createElement;
function make(localName, id = '') {
  const classes = new Set();
  const children = [];
  const el = Object.assign(create(), {
    localName, children, inert: false, hidden: false, isConnected: true, tabIndex: localName === 'button' ? 0 : -1,
    classList: { add: name => classes.add(name), remove: name => classes.delete(name), contains: name => classes.has(name) },
    style: { removeProperty() {} }, setAttribute() {}, addEventListener() {}, removeEventListener() {},
    append(...nodes) { for (const node of nodes) { node.parent = this; children.push(node); } },
    contains(node) { return this === node || children.some(child => child.contains(node)); },
    closest(selector) { return this[selector.slice(1, -1)] ? this : this.parent?.closest(selector); },
    querySelector(selector) { return elements.get(selector.slice(1)); },
    querySelectorAll() { return [...elements.values()].filter(node => this.contains(node) && node.localName === 'button'); },
    getClientRects() { return this.closest('[hidden]') ? [] : [{}]; },
    focus() { if (!this.closest('[inert]') && this.getClientRects().length) document.activeElement = this; },
    click() { if (!this.closest('[inert]') && this.getClientRects().length) this.onclick?.(); },
    showModal() { this.open = true; },
    close() { this.open = false; },
  });
  let name;
  Object.defineProperty(el, 'id', { get: () => name, set(value) { name = value; if (value) elements.set(value, el); } });
  el.id = id;
  return el;
}
const get = document.getElementById = id => elements.get(id) || make('div', id);
document.createElement = make;
document.body = make('body');
const help = make('button', 'help');
const settings = make('button', 'tab-settings');
const reserved = make('div', 'reserved');
reserved.inert = true;
document.body.append(help, settings, reserved);
function dialog(id, button, tag = 'div') {
  const el = make(tag, id);
  el.append(make('button', button));
  document.body.append(el);
  return el;
}
const about = dialog('about-dialog', 'about-open-notes');
const notes = dialog('whats-new-dialog', 'whats-new-ok');
const { closeDialog, dialogStack, inertBefore, initDialogs, openDialog } = await import('../../app/js/ui/dialogs.js');
const { closeJoiningScreen, showJoiningScreen } = await import('../../app/js/screens/joining-screen.js');
initDialogs();

test('modal changes skip preloads and scripts and preserve an already inert control', () => {
  const writes = [];
  const nodes = ['link', 'script', 'button'].map(tag => {
    const el = make(tag);
    let inactive = tag === 'button';
    Object.defineProperty(el, 'inert', {
      get: () => inactive,
      set(value) { writes.push([tag, value]); inactive = value; },
    });
    return el;
  });
  document.body.append(...nodes);
  settings.focus();
  openDialog(about.id, 'about-open-notes');
  assert.equal(settings.inert, true);
  assert.equal(inertBefore.has(nodes[2]), true);
  openDialog(notes.id, 'whats-new-ok');
  assertFront(notes.id, 'whats-new-ok');
  closeDialog(notes.id);
  assertFront(about.id, 'about-open-notes');
  closeDialog(about.id);
  restored();
  assert.equal(nodes[2].inert, true);
  assert.deepEqual(writes, []);
});

function escape() {
  listeners.get('keydown')({ key: 'Escape', preventDefault() {}, stopImmediatePropagation() {} });
}
function assertFront(id, control) {
  const active = get(control);
  assert.equal(dialogStack.at(-1)?.element.id, id);
  assert.equal(active.closest('[inert]'), undefined);
  assert.equal(document.activeElement?.id, control);
}
function restored() {
  assert.equal(dialogStack.length, 0);
  assert.equal(inertBefore.size, 0);
  assert.equal(settings.inert, false);
  assert.equal(reserved.inert, true);
  assert.equal(document.activeElement, settings);
}

test('a cancelled or rejected native picker releases the page and allows a new attempt', async () => {
  const { openVisitPicker } = await import('../../app/js/screens/date-choices.js');
  const picker = dialog('test-picker', 'test-picker-done', 'dialog');
  const available = picker.showModal;
  for (const reason of ['cancel', 'throw']) {
    settings.focus();
    try {
      picker.showModal = () => {
        if (reason === 'throw') throw new DOMException('Synthetic refusal', 'InvalidStateError');
      };
      openDialog(picker.id, 'test-picker-done', settings);
      restored();
      if (reason === 'cancel') {
        openVisitPicker(picker, settings);
        restored();
      }
      if (reason === 'throw') {
        assert.equal(get('toast').classList.contains('is-on'), true);
        get('toast-action').click();
      }
      openDialog(about.id, 'about-open-notes');
      closeDialog(about.id);
      restored();
      picker.showModal = available;
      openDialog(picker.id, 'test-picker-done', settings);
      assertFront(picker.id, 'test-picker-done');
    } finally {
      picker.showModal = available;
      closeDialog(picker.id);
    }
    restored();
  }
});

test('a failed install prompt cannot open help over a newer screen or a native picker', async () => {
  const { initInstallPrompt } = await import('../../app/js/shell/install-hint.js');
  const browser = new Map();
  const on = globalThis.addEventListener;
  const query = document.querySelector;
  const picker = dialog('install-test-picker', 'install-test-close', 'dialog');
  const guide = dialog('install-guide', 'install-finish');
  const panel = make('section');
  const other = make('section');
  let active = panel;
  document.querySelector = () => active;
  globalThis.addEventListener = (event, listener) => browser.set(event, listener);
  try {
    initInstallPrompt();
    for (const state of ['picker', 'hidden', 'moved', 'current']) {
      settings.focus();
      active = panel;
      let reject;
      const promise = new Promise((_, fail) => { reject = fail; });
      browser.get('beforeinstallprompt')({ preventDefault() {}, prompt: () => promise });
      const request = get('install-open').onclick();
      if (state === 'picker') openDialog(picker.id, 'install-test-close');
      if (state === 'hidden') document.hidden = true;
      if (state === 'moved') active = other;
      reject(new DOMException('Synthetic refusal', 'AbortError'));
      await request;
      if (state === 'picker') assertFront(picker.id, 'install-test-close');
      assert.equal(guide.classList.contains('is-on'), state === 'current', state);
      if (state === 'current') get('install-finish').click();
      if (state === 'picker') closeDialog(picker.id);
      document.hidden = false;
      restored();
    }
  } finally {
    globalThis.addEventListener = on;
    document.querySelector = query;
    document.hidden = false;
    closeDialog(guide.id);
    closeDialog(picker.id);
  }
});

test('first and repeated revocations over two open dialogs keep pairing, QR, return and settings usable', () => {
  const qr = dialog('qr-scanner', 'qr-scanner-cancel');
  for (let repeat = 0; repeat < 2; repeat++) {
    settings.focus();
    openDialog(about.id, 'about-open-notes');
    openDialog(notes.id, 'whats-new-ok');
    showJoiningScreen('homeComputer.disconnected', null, true, true);
    assertFront('joining-screen', 'joining-scan');
    assert.equal(notes.inert, true);
    assert.equal(settings.inert, true);
    openDialog(qr.id, 'qr-scanner-cancel');
    assertFront(qr.id, 'qr-scanner-cancel');
    assert.equal(get('joining-screen').inert, true);
    escape();
    assertFront('joining-screen', 'joining-scan');
    if (repeat) escape();
    else get('joining-offline').click();
    assertFront(notes.id, 'whats-new-ok');
    assert.equal(get('joining-screen').hidden, true);
    escape();
    assertFront(about.id, 'about-open-notes');
    closeDialog(about.id);
    restored();
  }
});

test('a native date picker or an interrupted scan yields to pairing, and Escape cannot accept an invitation', () => {
  const picker = dialog('date-picker', 'date-done', 'dialog');
  for (const [id, control] of [[picker.id, 'date-done'], ['qr-scanner', 'qr-scanner-cancel']]) {
    settings.focus();
    openDialog(id, control);
    showJoiningScreen('homeComputer.disconnected');
    assertFront('joining-screen', 'joining-screen');
    assert.equal(dialogStack.length, 1);
    assert.equal(picker.open, false);
    escape();
    assertFront('joining-screen', 'joining-screen');
    showJoiningScreen('homeComputer.disconnected', null, true);
    assertFront('joining-screen', 'joining-scan');
    assert.equal(dialogStack.length, 1);
    closeJoiningScreen();
    restored();
  }
});

test('a pending invitation keeps a reachable cancel action and restores the underlying phone', () => {
  for (const byKey of [false, true]) {
    let cancellations = 0;
    settings.focus();
    const cancel = () => cancellations++;
    showJoiningScreen('joining.connectingToTheComputer', null, false, false, cancel);
    assertFront('joining-screen', 'joining-offline');
    assert.equal(settings.inert, true);
    assert.equal(get('joining-scan').hidden, true);
    assert.equal(get('joining-offline').hidden, false);
    showJoiningScreen('joining.waitingForTheComputerToApprove', null, false, false, cancel);
    if (byKey) escape();
    else get('joining-offline').click();
    assert.equal(cancellations, 1);
    restored();
  }
});

test('leaving a refused pairing is optional, local, and restores keyboard focus', () => {
  settings.focus();
  let exits = 0;
  const leave = () => exits++;
  showJoiningScreen('joining.theComputerRemovedThisPhone', null, true, leave);
  assertFront('joining-screen', 'joining-scan');
  assert.equal(get('joining-offline').hidden, false);
  closeJoiningScreen();
  restored();
  assert.equal(exits, 0, 'a successful renewal does not choose the local exit');
  showJoiningScreen('joining.theComputerRemovedThisPhone', null, true, leave);
  get('joining-offline').click();
  assert.equal(exits, 1);
  restored();
  showJoiningScreen('joining.theComputerRemovedThisPhone', null, true);
  assert.equal(get('joining-offline').hidden, true);
  closeJoiningScreen();
  restored();
  assert.equal(exits, 1, 'no stale handler');
});

const links = JSON.parse(readFileSync(new URL('../fixtures/direct_join_links.json', import.meta.url)));
const env = await import('../../app/js/core/env.js');
const {multivistaFetch, storePairingToken, onTokenRefused, pairingToken} = await import('../../app/js/protocol/multivista.js');
const {initJoining, joinDirectly} = await import('../../app/js/multivista/joining.js');
const {useTransport} = await import('../../app/js/multivista/transport/transport.js');
const nextTask = () => new Promise(resolve => setImmediate(resolve));
function enter(t, direct, hash = '') {
  stored.clear();
  const host = direct ? 'pajaritos.app' : 'pajaritos.local';
  Object.assign(location, {hostname:host, pathname:'/app/', origin:'https://' + host,
    href:'https://' + host + '/app/', search:direct ? '' : '?diag', hash});
  globalThis.history = {state:null,replaceState() {}};
  globalThis.sessionStorage = {getItem: k => stored.get('tab.' + k), setItem:(k,v) => stored.set('tab.' + k,v),
    removeItem:k => stored.delete('tab.' + k)};
  if (direct && !hash) stored.set('pajaritos-direct-home', JSON.stringify(links.valid[0].fields));
  storePairingToken('test-token');
  env.initPrivateHost();
  env.initMultivistaMode();
  settings.focus();
  t.after(() => {
    onTokenRefused(() => {});
    closeJoiningScreen();
    settings.onclick = null;
    stored.clear();
  });
}

for (const direct of [false,true]) {
  for (const recover of ['leave','renew']) {
    test('a refusal during a settings tap defeats an older reply, ' + (direct ? 'direct ' : 'local ') + recover, async t => {
      enter(t,direct);
      let reply, taps = 0, started = 0, accepted = 0, left = 0, checked = 0, refuse = 0;
      let storage;
      t.mock.method(globalThis,'addEventListener',(name, callback) => { if (name === 'storage') storage = callback; });
      settings.onclick = () => taps++;
      useTransport({kind:direct ? 'direct' : 'same-origin',fetch:async path => {
        if (path.startsWith('_diag')) return new Response(null, {status:401});
        assert.ok(path.startsWith('_pairing/check'));
        if (checked++) return Response.json({state:'paired',computer:'Renewed'});
        const response = Response.json({});
        response.json = () => new Promise(resolve => { reply = resolve; });
        return response;
      }});
      const check = initJoining(stillPaired => { if (stillPaired()) started++; },'v149',{
        paired:() => accepted++,refused:() => refuse++,leaveThisTab:() => { left++; env.leaveMultivista(); },
      },null,null,true);
      await nextTask();
      assert.equal(typeof reply,'function');
      // The diagnostic request from pointerdown can finish before click reaches the tab.
      assert.equal((await multivistaFetch('_diag')).status,401);
      settings.click();
      assert.equal(taps,0);
      assertFront('joining-screen','joining-scan');
      assert.equal(get('joining-offline').hidden,false);
      reply({state:'paired',computer:'Older'});
      await check;
      assert.equal(started,0);
      assert.equal(accepted,0);
      assert.equal(refuse,1);
      assertFront('joining-screen','joining-scan');
      if (recover === 'leave') {
        escape();
        assert.equal(left,1);
        assert.equal(env.IS_MULTIVISTA,false);
        assert.equal(pairingToken(),'test-token');
      } else {
        // The app installs a fresh transport on the next authorized session.
        useTransport({kind:direct ? 'direct' : 'same-origin',fetch:async () => Response.json({state:'paired'})});
        storePairingToken('replacement');
        storage({key:'pajaritos-pairing-token',newValue:'replacement'});
        await nextTask();
        assert.equal(accepted,1);
        assert.equal(started,0);
        assert.equal(left,0);
      }
      restored();
      settings.click();
      assert.equal(taps,1);
    });
  }
}

for (const mode of ['throw','postponed','newer']) {
  test('a direct approval always leaves a local exit if navigation is ' + mode, async t => {
    enter(t,true,links.valid[0].link.slice(links.app.length));
    const key = 'pajaritos-start-after-join';
    let reloads = 0;
    location.reload = () => { reloads++; if (mode === 'throw') throw new Error('navigation blocked'); };
    useTransport({kind:'direct',fetch:async () => Response.json({state:'approved',token:'new'})});
    assert.equal(await joinDirectly(),true);
    assert.equal(reloads,1);
    assert.equal(get('joining-offline').hidden,false);
    assert.ok(sessionStorage.getItem(key));
    if (mode === 'newer') sessionStorage.setItem(key,'newer-marker');
    get('joining-offline').click();
    restored();
    assert.equal(env.IS_JOINING_DIRECTLY,false);
    assert.equal(env.IS_MULTIVISTA,false);
    assert.equal(pairingToken(),'new');
    assert.equal(sessionStorage.getItem(key),mode === 'newer' ? 'newer-marker' : undefined);
  });
}
