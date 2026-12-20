// Where the page registers the service worker: for the whole origin where the host allows it, as the site does to show
// the app at its root, and for the worker's own folder elsewhere; the folder's older registration steps aside once the
// worker for the whole origin is active, and nothing else is unregistered.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  pageRegistration,
  registerWorker,
  retireFolderRegistration,
} from '../../app/js/shell/worker-registration.js';

const ORIGIN = 'https://pajaritos.app/';
const SCRIPT = ORIGIN + 'app/sw.js';

function registration(scope, { state = 'activated', scriptURL = SCRIPT } = {}) {
  const worker = Object.assign(new EventTarget(), { state, scriptURL });
  const settled = state === 'activated';
  return {
    scope,
    active: settled ? worker : null,
    installing: settled ? null : worker,
    waiting: null,
    unregistered: false,
    async unregister() { this.unregistered = true; return true; },
    // Moves the installing worker on, as the browser does.
    settle(next) {
      worker.state = next;
      if (next === 'activated') { this.active = worker; this.installing = null; }
      worker.dispatchEvent(new Event('statechange'));
    },
  };
}

const container = (registrations, register) => ({ register, getRegistrations: async () => registrations });

test('the worker is registered for the whole origin, and for its own folder where the host refuses that', async () => {
  const asked = [];
  const allowed = await registerWorker({ register: async (script, options) => (asked.push([script, options]), 'origin') });
  assert.equal(allowed, 'origin');
  assert.deepEqual(asked, [['sw.js', { scope: '/' }]]);
  asked.length = 0;
  const refused = await registerWorker({
    register: async (script, options) => {
      asked.push([script, options]);
      if (options) throw new DOMException('scope not allowed', 'SecurityError');
      return 'folder';
    },
  });
  assert.equal(refused, 'folder');
  assert.deepEqual(asked, [['sw.js', { scope: '/' }], ['sw.js', undefined]]);
});

test("the page looks up the registration for its own address, not its files' folder", async () => {
  const asked = [];
  await pageRegistration({ getRegistration: async (address) => asked.push(address) }, ORIGIN + '?diag');
  assert.deepEqual(asked, [ORIGIN + '?diag']);
});

test("once the origin's worker is active, only the folder's older registration is unregistered", async () => {
  const root = registration(ORIGIN);
  const folder = registration(ORIGIN + 'app/');
  const viewer = registration(ORIGIN + 'app/multivista/', { scriptURL: ORIGIN + 'app/multivista/sw.js' });
  await retireFolderRegistration(root, container([root, folder, viewer]));
  assert.deepEqual([root, folder, viewer].map((entry) => entry.unregistered), [false, true, false]);
});

test("a first registration for the origin waits for its worker's activation before the folder's steps aside", async () => {
  const root = registration(ORIGIN, { state: 'installing' });
  const folder = registration(ORIGIN + 'app/');
  const retiring = retireFolderRegistration(root, container([root, folder]));
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(folder.unregistered, false);
  root.settle('installed');
  root.settle('activating');
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(folder.unregistered, false);
  root.settle('activated');
  await retiring;
  assert.equal(folder.unregistered, true);
});

test('a failed install leaves the folder registration, which still controls its pages', async () => {
  const root = registration(ORIGIN, { state: 'installing' });
  const folder = registration(ORIGIN + 'app/');
  retireFolderRegistration(root, container([root, folder]));
  root.settle('redundant');
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(folder.unregistered, false);
});

test("a worker registered for its own folder, or served at the host's root, retires nothing", async () => {
  for (const [scope, scriptURL] of [[ORIGIN + 'app/', SCRIPT], ['https://pajaritos.local/', 'https://pajaritos.local/sw.js']]) {
    const own = registration(scope, { scriptURL });
    const other = registration(ORIGIN + 'app/');
    await retireFolderRegistration(own, container([own, other]));
    assert.deepEqual([own.unregistered, other.unregistered], [false, false], scope);
  }
});
