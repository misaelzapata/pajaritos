// When a phone resumes automatically, diagnostics and release notes must not block its watch or navigation.
import assert from 'node:assert/strict';
import { test, beforeEach } from 'node:test';
import './app_modules.mjs';
import { installBrowserFixture } from './browser_fixture.mjs';
const { document, stored } = installBrowserFixture();
document.documentElement.dataset.version = 'v148';
const env = await import('../../app/js/core/env.js');
const { initWhatsNewVersion, initWhatsNewClose } = await import('../../app/js/screens/whats-new.js');
const { dialogStack, inertBefore } = await import('../../app/js/ui/dialogs.js');
const get = document.getElementById;
const make = id => {
  const classes=new Set();
  return Object.assign(get(id), {
    setAttribute() {}, classList:{add:name=>classes.add(name),remove:name=>classes.delete(name),contains:name=>classes.has(name)},
    isConnected:true, inert:false, style:{removeProperty() {}}, contains(other) {return other===this;},
    focus() {document.activeElement=this;}, closest:()=>null, getClientRects:()=>[{}],
  });
};
const watch = make('watch-toggle'), settings = make('tab-settings'), notes = make('whats-new-dialog');
const version = make('app-version');
make('whats-new-ok');
make('help');
make('whats-new-open');
document.body={children:[watch, settings, notes]};
document.activeElement=watch;
// The markers of the second numbering's pages (whats-new.js); they read the first numbering's only when these are absent.
const seen = 'pajaritos-seen-build';
const checkpoint = 'pajaritos-notes-build';
beforeEach(() => {
  assert.equal(dialogStack.length,0);
  stored.clear();
  document.hidden = false;
});
function open(local, previous, touched = false) {
  Object.assign(location, local ? {hostname:'pajaritos.local',origin:'https://pajaritos.local',search:'?diag'}
    : {hostname:'pajaritos.test',origin:'https://pajaritos.test',search:''});
  env.initPrivateHost();
  env.initMultivistaMode();
  if (previous !== null) stored.set(seen, previous);
  initWhatsNewClose();
  initWhatsNewVersion(touched);
}

test('auto-resume never waits for the network or lets a late update mask Stop and Settings', async t => {
  const fetches = t.mock.method(globalThis, 'fetch', async () => new Response("const VERSION = 'pajaritos-v999'"));
  stored.set('pajaritos-resume', String(Date.now()));
  open(true,'v147');
  await new Promise(setImmediate);
  assert.equal(fetches.mock.callCount(),0);
  assert.match(version.textContent, /v148/);
  assert.equal(stored.get(seen), 'v148');
  assert.equal(dialogStack.length,0);
  assert.equal(watch.inert,false);
  assert.equal(settings.inert,false);
  get('whats-new-open').onclick();
  assert.equal(dialogStack.length,1);
  assert.equal(watch.inert,true);
  get('whats-new-ok').onclick();
  assert.equal(watch.inert,false);
  assert.equal(settings.inert,false);
  assert.equal(inertBefore.size,0);
  assert.equal(document.activeElement,watch);
});

test('a standalone update still announces once and an older tab cannot roll the seen version back', () => {
  stored.delete('pajaritos-resume');
  open(false,'v147');
  assert.equal(dialogStack.length,1);
  assert.equal(notes.classList.contains('is-on'),true);
  get('whats-new-ok').onclick();
  open(false,'v148');
  assert.equal(dialogStack.length,0);
  open(false,'v999');
  assert.equal(stored.get(seen),'v999');
  assert.equal(dialogStack.length,0);
});

test('an earlier tab can learn about a new worker without showing its notes', () => {
  open(false,'v148');
  assert.equal(dialogStack.length,1);
  assert.equal(stored.get(checkpoint),'v148');
  assert.ok(get('whats-new-list').innerHTML);
  get('whats-new-ok').onclick();
  open(false,'v148');
  assert.equal(dialogStack.length,0);
  assert.equal(inertBefore.size,0);
});

test('a first visit and a language reload skip automatic notes until a genuine update', () => {
  open(false,null);
  assert.equal(dialogStack.length,0);
  assert.equal(stored.get(seen),'v148');
  assert.equal(stored.get(checkpoint),'from:v148');
  open(false,'v148');
  assert.equal(dialogStack.length,0);
  get('whats-new-open').onclick();
  assert.equal(stored.get(checkpoint),'v148');
  get('whats-new-ok').onclick();
  open(false,'v147');
  assert.equal(dialogStack.length,0);
  assert.equal(stored.get(seen),'v148');
});

test('a phone that was connected can see pending notes once on its next standalone open', () => {
  open(true,'v148');
  assert.equal(dialogStack.length,0);
  assert.equal(stored.get(checkpoint),'from:v147');
  open(false,'v148');
  assert.equal(dialogStack.length,1);
  assert.equal(stored.get(checkpoint),'v148');
  get('whats-new-ok').onclick();
  open(false,'v148');
  assert.equal(dialogStack.length,0);
});

test('a manual read on the connected phone also consumes the public reminder', () => {
  open(true,'v147');
  assert.equal(dialogStack.length,0);
  get('whats-new-open').onclick();
  get('whats-new-ok').onclick();
  open(false,'v148');
  assert.equal(dialogStack.length,0);
  assert.equal(stored.get(checkpoint),'v148');
});

test('an older tab cannot lower a newer notes checkpoint, even on manual open', () => {
  stored.set(checkpoint,'v149');
  open(false,'v149');
  assert.equal(dialogStack.length,0);
  get('whats-new-open').onclick();
  assert.equal(dialogStack.length,1);
  get('whats-new-ok').onclick();
  assert.equal(stored.get(checkpoint),'v149');
  assert.equal(stored.get(seen),'v149');
});

test('background and busy starts preserve the pending range without interrupting a person', () => {
  document.hidden = true;
  open(false,'v146');
  assert.equal(dialogStack.length,0);
  assert.equal(stored.get(checkpoint),'from:v146');
  document.hidden = false;
  dialogStack.push({element:settings});
  open(false,'v148');
  assert.equal(dialogStack.length,1);
  assert.equal(dialogStack.pop().element,settings);
  assert.equal(stored.get(checkpoint),'from:v146');
  open(false,'v148');
  assert.equal(dialogStack.length,1);
  assert.match(get('whats-new-list').innerHTML,/147/);
  assert.match(get('whats-new-list').innerHTML,/148/);
  get('whats-new-ok').onclick();
  assert.equal(stored.get(checkpoint),'v148');
});

test('the checkpoint beats an older worker marker and an unrelated newer marker is left alone', () => {
  stored.set(checkpoint,'v146');
  open(false,'v148');
  assert.equal(dialogStack.length,1);
  assert.match(get('whats-new-list').innerHTML,/147/);
  assert.match(get('whats-new-list').innerHTML,/148/);
  get('whats-new-ok').onclick();
  open(false,'v151');
  assert.equal(dialogStack.length,0);
  assert.equal(stored.get(seen),'v151');
  assert.equal(stored.get(checkpoint),'v148');
});

for (const method of ['getItem','setItem']) {
  test('notes remain available manually when storage rejects '+method, t => {
    t.mock.method(localStorage,method,()=>{throw new Error('Storage denied');});
    open(false,'v148');
    assert.equal(dialogStack.length,0);
    assert.equal(stored.has(checkpoint),false);
    get('whats-new-open').onclick();
    assert.equal(dialogStack.length,1);
    get('whats-new-ok').onclick();
    assert.equal(inertBefore.size,0);
    assert.equal(settings.inert,false);
  });
}

test('early input during a slow startup defers the automatic notice until a quiet visit', () => {
  open(false,'v148',true);
  assert.equal(dialogStack.length,0);
  assert.equal(stored.get(checkpoint),'from:v147');
  assert.equal(watch.inert,false);
  open(false,'v148');
  assert.equal(dialogStack.length,1);
  get('whats-new-ok').onclick();
  assert.equal(stored.get(checkpoint),'v148');
});
