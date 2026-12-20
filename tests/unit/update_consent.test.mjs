// A waiting update must receive an idle reply from every app page before taking control.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { serviceWorker, SCOPE } from './service_worker_fixture.mjs';

const page = (path, answer) => ({
  url: SCOPE + path,
  postMessage(message, [reply]) {
    assert.equal(message.type, 'may-update?');
    if (answer !== 'silent') reply.postMessage(answer);
  },
});

test('an update can activate when every app window is idle', async () => {
  const worker = serviceWorker();
  worker.state.clients = [page('', { busy: false }), page('index.html', { busy: false })];
  assert.equal((await worker.takeOverIfAllAgree()).type, 'activating');
  assert.equal(worker.state.activations, 1);
});

for (const [name, answer, reason] of [
  ['watching', { busy: true }, 'busy'], ['no reply', 'silent', 'silent'],
  ['malformed reply', {}, 'busy'], ['null reply', null, 'busy'],
]) {
  test(`an app window with ${name} prevents activation in all windows`, async () => {
    const worker = serviceWorker();
    worker.state.clients = [page('', { busy: false }), page('index.html', answer)];
    const response = await worker.takeOverIfAllAgree();
    assert.equal(response.type, 'refused');
    assert.equal(response.reason, reason);
    assert.equal(worker.state.activations, 0);
  });
}

test('credits and the home viewer do not block an update after all app windows close', async () => {
  const worker = serviceWorker();
  worker.state.clients = [page('licencias.html', 'silent'), page('_viewer', 'silent')];
  assert.equal((await worker.takeOverIfAllAgree()).type, 'activating');
  assert.equal(worker.state.activations, 1);
});

test('a landing page outside the app scope cannot block an idle app update', async () => {
  const worker = serviceWorker();
  worker.state.clients = [page('', { busy: false }), page('../', 'silent'), page('../en/', 'silent')];
  assert.equal((await worker.takeOverIfAllAgree()).type, 'activating');
  assert.equal(worker.state.activations, 1);
});
