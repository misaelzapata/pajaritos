// Each Multivista tab can be connected to a different home computer.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import vm from 'node:vm';

const worker = readFileSync(new URL('../../app/multivista/sw.js', import.meta.url), 'utf8');
const scope = 'https://pajaritos.app/app/multivista/';

function relay(ids) {
  const sent = [], listeners = {};
  const pages = ids.map(id => ({
    id,
    postMessage(message, [port]) {
      sent.push([id, message.method]);
      port.postMessage({ status: 204, body: null, headers: [] });
      port.close();
    },
  }));
  const self = {
    registration: { scope },
    clients: { get: async id => pages.find(page => page.id === id), matchAll: async () => pages },
    addEventListener(type, handler) { listeners[type] = handler; },
  };
  vm.runInNewContext(worker, { self, URL, Response, MessageChannel, setTimeout, clearTimeout });
  const send = (clientId, method) => {
    let answer;
    const request = new Request(scope + (method === 'POST' ? '_app/delete?f=synthetic' : '_videos/still.jpg'), { method });
    listeners.fetch({ clientId, request, respondWith(response) { answer = response; } });
    return answer;
  };
  return { send, sent };
}

test('an absent originating tab cannot transfer a write or a read to another computer', async () => {
  const { send, sent } = relay(['other']);
  for (const [id, method] of [['closed', 'POST'], ['closed', 'GET'], ['', 'POST']]) {
    assert.equal((await send(id, method)).status, 503);
  }
  assert.deepEqual(sent, []);
});

test('only one possible viewer can supply a clientless media navigation', async () => {
  const single = relay(['only']);
  assert.equal((await single.send('', 'GET')).status, 204);
  assert.deepEqual(single.sent, [['only', 'GET']]);
  const multiple = relay(['first', 'second']);
  assert.equal((await multiple.send('', 'GET')).status, 503);
  assert.equal((await multiple.send('second', 'POST')).status, 204);
  assert.deepEqual(multiple.sent, [['second', 'POST']]);
});

for (const outcome of ['reply', 'timeout', 'closed tab']) {
  test(`the relay releases its timer and response port after a ${outcome}`, async () => {
    const timers = new Set();
    let closed = 0;
    class Channel {
      port1 = { close() { closed++; } };
      port2 = { reply: () => this.port1.onmessage({ data: { status: 204, headers: [], body: null } }) };
    }
    const page = {
      postMessage(message, [port]) {
        if (outcome === 'closed tab') throw new Error('tab closed');
        if (outcome === 'timeout') [...timers][0]();
        else port.reply();
      },
    };
    const context = vm.createContext({
      self: { addEventListener() {}, clients: { get: async () => page } },
      MessageChannel: Channel, Response,
      setTimeout(task) { timers.add(task); return task; },
      clearTimeout(task) { timers.delete(task); },
    });
    vm.runInContext(worker, context);
    const result = await context.relay({ clientId: 'viewer', request: new Request(scope + '_status') }, '_status');
    assert.equal(result.status, outcome === 'reply' ? 204 : 0);
    assert.equal(timers.size, 0);
    assert.equal(closed, 1);
  });
}

// The page names the computer's paths relative to itself, so its worker, registered beside it, relays the same names
// at the page's clean address as at its address in the app's folder.
test('the worker relays the same computer paths at /multivista/ as at /app/multivista/', () => {
  for (const page of ['https://pajaritos.app/multivista/', 'https://pajaritos.app/app/multivista/']) {
    const context = vm.createContext({ self: { registration: { scope: page }, addEventListener() {} }, URL });
    vm.runInContext(worker, context);
    for (const name of ['_app/species?country=AR', '_status', '_videos/visit.mp4', '_app/delete?f=synthetic']) {
      assert.equal(context.enginePath(new URL(name, page)), name, page + name);
    }
    for (const name of ['', 'sw.js', '_art/wordmark.webp', '../app/v1/js/main.js']) {
      assert.equal(context.enginePath(new URL(name, page)), null, page + name);
    }
  }
});
