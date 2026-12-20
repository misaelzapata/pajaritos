// The direct transport (app/js/multivista/transport/direct.js) against a stand-in computer on a stand-in channel: it
// says hello first, carries each request on a stream of its own with its body in frames no larger than a frame, hands
// back each answer as window.fetch would, waits while the channel has too much queued, gives up a request on its
// abort, fails the requests of a channel that closed and opens another for the next, waits longer before each new try
// at a computer out of reach, and sends nothing outside home-network mode.
//
//   node --test tests/unit/*.test.mjs
import assert from 'node:assert/strict';
import { getEventListeners } from 'node:events';
import { beforeEach, test } from 'node:test';
import './app_modules.mjs';
import { installBrowserFixture } from './browser_fixture.mjs';

installBrowserFixture();
const env = await import('../../app/js/core/env.js');
const { createDirectTransport } = await import('../../app/js/multivista/transport/direct.js');
const { KIND, MAX_FRAME, decodeFrame, encodeFrame, encodeJSONFrame, payloadJSON } = await import(
  '../../app/js/multivista/transport/frames.js'
);
const HOME = { address: '192.168.1.37', udpPort: 8793, fingerprint: 'x'.repeat(43) };
const text = (bytes) => new TextDecoder().decode(bytes);

// A data channel to a stand-in computer: it answers the hello, and each request whose end came with `answer(request)`
// ({ status, headers, body, reset }); every frame it got is kept.
class StandInChannel extends EventTarget {
  constructor(answer, hello = { protocol: 1, engine: '0.0.9' }) {
    super();
    Object.assign(this, { answer, hello, got: [], requests: new Map(), bufferedAmount: 0, closed: false });
  }
  send(message) {
    if (this.closed) throw new Error('InvalidStateError');
    assert.ok(message.byteLength <= MAX_FRAME);
    const frame = decodeFrame(message.slice());
    this.got.push(frame);
    if (frame.kind === KIND.hello) return this.reply(encodeJSONFrame(KIND.hello, 0, this.hello));
    if (frame.kind === KIND.request) this.requests.set(frame.stream, { head: payloadJSON(frame), body: [] });
    if (frame.kind === KIND.body) this.requests.get(frame.stream).body.push(...frame.payload);
    if (frame.kind === KIND.end) this.respond(frame.stream);
  }
  respond(stream) {
    const request = this.requests.get(stream);
    const answer = this.answer({ ...request.head, body: new Uint8Array(request.body) });
    if (!answer) return;
    if (answer.reset) return this.reply(encodeFrame(KIND.reset, stream));
    this.reply(encodeJSONFrame(KIND.answer, stream, { status: answer.status, headers: answer.headers || [] }));
    for (const piece of answer.body || []) this.reply(encodeFrame(KIND.body, stream, new TextEncoder().encode(piece)));
    this.reply(encodeFrame(KIND.end, stream));
  }
  reply(message) {
    queueMicrotask(() => this.dispatchEvent(new MessageEvent('message', { data: message.buffer })));
  }
  close() {
    this.closed = true;
    this.dispatchEvent(new Event('close'));
  }
}

// A transport whose channels are stand-ins answering with `answer`; `opened` keeps each channel opened.
function transportTo(answer, options = {}) {
  const opened = [];
  const open = async (home) => {
    assert.deepEqual(home, HOME);
    if (options.refuse) throw new TypeError('The home computer did not answer');
    const channel = new StandInChannel(answer, options.hello);
    opened.push(channel);
    return { channel, close: () => channel.close() };
  };
  return { transport: createDirectTransport(HOME, { open, headers: options.headers, onTiming: options.onTiming }), opened };
}

beforeEach(() => {
  location.hostname = 'pajaritos.local';
  location.search = '?diag';
  location.hash = '';
  env.initPrivateHost();
  env.initMultivistaMode();
});

test('a request goes on its stream after the hello, and its answer is a Response', async () => {
  const { transport, opened } = transportTo(({ method, target, headers }) => ({
    status: 200,
    headers: [['content-type', 'application/json']],
    body: ['{"method":"' + method + '",', '"target":"' + target + '","auth":"' + new Headers(headers).get('authorization') + '"}'],
  }));
  const response = await transport.fetch('_instructions?deviceName=Patio%20A', {
    headers: { Authorization: 'Bearer t0ken' },
    cache: 'no-store',
  });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('content-type'), 'application/json');
  assert.deepEqual(await response.json(), { method: 'GET', target: '/_instructions?deviceName=Patio%20A', auth: 'Bearer t0ken' });
  const [hello, request] = opened[0].got;
  assert.deepEqual([hello.kind, hello.stream, payloadJSON(hello)], [KIND.hello, 0, { protocol: 1 }]);
  assert.deepEqual([request.kind, request.stream, payloadJSON(request).length], [KIND.request, 1, 0]);
});

test('a direct QR reports only opening durations and sends just the usual hello frame', async t => {
  const old = Object.getOwnPropertyDescriptor(globalThis, 'RTCPeerConnection');
  t.after(() => {
    if (old) Object.defineProperty(globalThis, 'RTCPeerConnection', old);
    else delete globalThis.RTCPeerConnection;
  });
  location.hostname = 'pajaritos.test';
  location.search = '';
  location.hash = '#i=one.two&e=1&a=' + HOME.address + '&u=' + HOME.udpPort + '&f=' + HOME.fingerprint;
  env.initPrivateHost();
  env.initMultivistaMode();
  assert.equal(env.IS_JOINING_DIRECTLY, true);
  assert.equal(env.IS_MULTIVISTA, false);

  const peers = [], samples = [], listeners = [];
  let now = 723.5;
  let firstState = 'connected';
  const clock = t.mock.method(performance, 'now', () => now);
  class Channel extends StandInChannel {
    send(message) {
      if (!this.got.length) now += 40;
      super.send(message);
    }
  }
  class Peer extends EventTarget {
    createDataChannel() {
      peers.push(this);
      this.channel = new Channel(() => ({ status: 204 }));
      return this.channel;
    }
    async createOffer() {
      now += 30.25;
      return { sdp: 'v=0\r\na=ice-pwd:' + 'a'.repeat(24) + '\r\na=mid:0\r\n' };
    }
    async setLocalDescription(offer) {
      now += 10;
      this.localDescription = offer;
    }
    async setRemoteDescription() {
      listeners.push(getEventListeners(this, 'iceconnectionstatechange').length);
      if (firstState === 'pending') return new Promise(() => {});
      now += 1650;
      if (firstState === 'connected') {
        this.iceConnectionState = 'connected';
        this.dispatchEvent(new Event('iceconnectionstatechange'));
      }
      now += 10;
      if (firstState !== 'unreported') {
        this.iceConnectionState = 'completed';
        this.dispatchEvent(new Event('iceconnectionstatechange'));
      }
      now += 100;
      this.channel.dispatchEvent(new Event('open'));
    }
    close() { this.channel.close(); }
  }
  Object.defineProperty(globalThis, 'RTCPeerConnection', { value: Peer, configurable: true });
  const transport = createDirectTransport(HOME, { onTiming: sample => samples.push(sample) });
  t.after(() => transport.close());
  await Promise.all([transport.prepare(), transport.prepare()]);
  assert.equal(peers.length, 1);
  for (const state of ['completed', 'unreported']) {
    transport.close();
    firstState = state;
    await transport.prepare();
  }
  const common = { totalMs: 1840, setupMs: 1800, offerMs: 40, helloMs: 40 };
  assert.deepEqual(samples, [
    { ...common, iceMs: 1650, dataMs: 110 },
    { ...common, iceMs: 1660, dataMs: 100 },
    common,
  ]);
  const unmeasured = createDirectTransport(HOME);
  t.after(() => unmeasured.close());
  const reads = clock.mock.callCount();
  await unmeasured.prepare();
  assert.equal(clock.mock.callCount(), reads);
  assert.deepEqual(listeners, [1, 1, 1, 0]);
  for (const peer of peers) {
    assert.equal(getEventListeners(peer, 'iceconnectionstatechange').length, 0);
    assert.deepEqual(peer.channel.got.map(frame => frame.kind), [KIND.hello]);
  }

  transport.close();
  firstState = 'pending';
  const cancelled = assert.rejects(transport.prepare(), { name: 'AbortError' });
  await new Promise(resolve => setImmediate(resolve));
  const peer = peers.at(-1);
  assert.equal(getEventListeners(peer, 'iceconnectionstatechange').length, 1);
  transport.close();
  await cancelled;
  assert.equal(getEventListeners(peer, 'iceconnectionstatechange').length, 0);
  assert.equal(peer.channel.got.length, 0);
  assert.equal(samples.length, 3);
});

test('a failed hello has no timing and an observer cannot block or reject a working connection', async t => {
  const samples = [];
  const bad = transportTo(() => null, { hello: { protocol: 2 }, onTiming: sample => samples.push(sample) });
  t.after(() => bad.transport.close());
  await assert.rejects(bad.transport.prepare(), /another protocol/);
  assert.deepEqual(samples, []);
  for (const outcome of ['throw', 'reject', 'pending']) {
    const { transport } = transportTo(() => ({ status: 204 }), {
      onTiming(sample) {
        samples.push(sample);
        if (outcome === 'throw') throw new Error('observer failed');
        if (outcome === 'reject') return Promise.reject(new Error('observer failed'));
        return new Promise(() => {});
      },
    });
    t.after(() => transport.close());
    assert.equal((await transport.fetch('_status')).status, 204);
  }
  assert.equal(samples.length, 3);
  for (const sample of samples) {
    assert.deepEqual(Object.keys(sample).sort(), ['helloMs', 'setupMs', 'totalMs']);
    assert.ok(Object.values(sample).every(ms => Number.isInteger(ms) && ms >= 0));
    assert.equal(sample.totalMs, sample.setupMs + sample.helloMs);
  }
});

test('a body goes in frames of at most one frame each, with the type and length window.fetch would give', async () => {
  const seen = [];
  const { transport, opened } = transportTo((request) => {
    seen.push(request);
    return { status: 204, body: ['ignored'] };
  });
  const big = new Uint8Array(40000).map((_, index) => index % 251);
  const answers = await Promise.all([
    transport.fetch('_diag?cam=Patio', { method: 'post', body: 'a line ✓' }),
    transport.fetch('_video?id=1', { method: 'POST', body: new Blob([big], { type: 'video/mp4' }) }),
  ]);
  assert.deepEqual(answers.map((answer) => [answer.status, answer.body]), [[204, null], [204, null]]);
  const [line, video] = seen;
  assert.deepEqual([line.method, line.length, text(line.body)], ['POST', 10, 'a line ✓']);
  assert.equal(new Headers(line.headers).get('content-type'), 'text/plain;charset=UTF-8');
  assert.deepEqual([video.length, new Headers(video.headers).get('content-type')], [40000, 'video/mp4']);
  assert.deepEqual(video.body, big);
  assert.equal(opened[0].got.filter((frame) => frame.kind === KIND.body && frame.stream === 2).length, 3);
});

test('sends wait while the channel has too much queued', async () => {
  const { transport, opened } = transportTo(() => ({ status: 204 }));
  await transport.fetch('_status');
  const channel = opened[0];
  channel.bufferedAmount = 2 * 1024 * 1024;
  let answered = false;
  const pending = transport.fetch('_photo', { method: 'POST', body: new Uint8Array(100) }).then(() => (answered = true));
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(channel.got.some((frame) => frame.kind === KIND.body), false, 'a body frame went past a full queue');
  channel.bufferedAmount = 0;
  channel.dispatchEvent(new Event('bufferedamountlow'));
  await pending;
  assert.equal(answered, true);
});

test('a reset, an abort and a closed channel fail their requests, and the next request opens another channel', async () => {
  const { transport, opened } = transportTo(({ target }) => {
    if (target === '/reset') return { reset: true };
    if (target === '/_status') return { status: 200, body: ['again'] };
    return null;
  });
  const settle = () => new Promise((resolve) => setTimeout(resolve, 10));
  await assert.rejects(transport.fetch('reset'), TypeError);
  const controller = new AbortController();
  const aborted = transport.fetch('_rtc/pending', { signal: controller.signal });
  await settle();
  controller.abort();
  await assert.rejects(aborted, { name: 'AbortError' });
  const reset = opened[0].got.at(-1);
  assert.deepEqual([reset.kind, reset.stream], [KIND.reset, 2]);
  const held = transport.fetch('_rtc/pending');
  await settle();
  opened[0].close();
  await assert.rejects(held, TypeError);
  const answer = await transport.fetch('_status');
  assert.equal(opened.length, 2, 'the next request opened another channel');
  assert.equal(await answer.text(), 'again');
});

test('a computer out of reach fails at once for a moment, and one in another protocol is refused', async () => {
  const { transport, opened } = transportTo(() => ({ status: 204 }), { refuse: true });
  await assert.rejects(transport.fetch('_status'), TypeError);
  await assert.rejects(transport.fetch('_status'), /out of reach/);
  assert.equal(opened.length, 0);
  const other = transportTo(() => ({ status: 204 }), { hello: { protocol: 1, error: 'protocol' } });
  await assert.rejects(other.transport.fetch('_status'), /another protocol/);
  assert.equal(other.opened[0].closed, true);
});

test('a computer that stays out of reach is tried less and less often, and at the usual pace again once it answered', async (t) => {
  let now = 1_000_000;
  t.mock.method(Date, 'now', () => now);
  let refuse = true;
  let attempts = 0;
  const opened = [];
  const transport = createDirectTransport(HOME, {
    open: async () => {
      attempts++;
      if (refuse) throw new TypeError('The home computer did not answer');
      const channel = new StandInChannel(() => ({ status: 204 }));
      opened.push(channel);
      return { channel, close: () => channel.close() };
    },
  });
  // a request `afterMs` after the previous one: how many connections were tried so far
  const requestAfter = async (afterMs) => {
    now += afterMs;
    await transport.fetch('_status').catch(() => {});
    return attempts;
  };
  assert.equal(await requestAfter(0), 1);
  assert.equal(await requestAfter(1500), 1, 'not again within 2 s of the first failure');
  assert.equal(await requestAfter(1000), 2, 'again 2 s after the first failure');
  assert.equal(await requestAfter(2500), 2, 'not again within 4 s of the second failure in a row');
  assert.equal(await requestAfter(2000), 3, 'again 4 s after it');
  for (const afterMs of [8000, 16000, 30000, 30000]) await requestAfter(afterMs);
  assert.equal(attempts, 7, 'each wait doubled until 30 s');
  assert.equal(await requestAfter(29000), 7, 'a wait stays 30 s');
  assert.equal(await requestAfter(1000), 8, 'and never grows past it');
  refuse = false;
  assert.equal(await requestAfter(30000), 9, 'the computer answered');
  refuse = true;
  opened[0].close();
  assert.equal(await requestAfter(0), 10, 'a closed channel is opened again at once');
  assert.equal(await requestAfter(2000), 11, 'and after one failure the wait is 2 s again');
});

test("the transport's own headers go with every request", async () => {
  const { transport } = transportTo(({ headers }) => ({ status: 200, body: [new Headers(headers).get('x-pajaritos-admin')] }), {
    headers: { 'X-Pajaritos-Admin': 'the credential' },
  });
  assert.equal(await (await transport.fetch('_app/phones')).text(), 'the credential');
});

test('outside home-network mode the direct transport opens nothing', async () => {
  location.hostname = 'pajaritos.app';
  location.search = '';
  env.initPrivateHost();
  env.initMultivistaMode();
  const { transport, opened } = transportTo(() => ({ status: 204 }));
  await assert.rejects(transport.fetch('_status'), { message: 'Home-network mode required' });
  assert.equal(opened.length, 0);
});

test('a pagehide report is queued in full before the direct channel can close', async () => {
  const { transport, opened } = transportTo(() => ({status: 204}));
  await transport.fetch('_diag', {method:'POST', body:'watching'});
  const channel = opened[0];
  channel.got.length = 0;
  const response = transport.fetch('_diag?cameraIssue=hidden', {method:'POST', body:'camera: hidden', keepalive:true});
  assert.deepEqual(channel.got.map(frame => frame.kind), [KIND.request, KIND.body, KIND.end]);
  assert.equal(text(channel.got[1].payload), 'camera: hidden');
  assert.equal((await response).status, 204);
  transport.close();
});

test('video timing counts Blob reads and a full queue separately on just its stream', async t => {
  let now = 0;
  t.mock.method(performance, 'now', () => now);
  const { transport, opened } = transportTo(() => ({ status: 204 }));
  await transport.fetch('_status');
  const channel = opened[0];
  const measured = {}, other = {};
  class TimedBlob extends Blob {
    slice(...args) {
      const piece = super.slice(...args);
      return { arrayBuffer: async () => {
        const bytes = await piece.arrayBuffer();
        now += 12;
        return bytes;
      }};
    }
  }
  channel.bufferedAmount = 2 << 20;
  const pending = transport.fetch('_video', { method: 'POST', body: new TimedBlob(['video']), uploadTiming: measured });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(measured.blobMs, 12);
  now += 54;
  channel.bufferedAmount = 0;
  channel.dispatchEvent(new Event('bufferedamountlow'));
  await pending;
  await transport.fetch('_video', { method: 'POST', body: new Blob(['other']), uploadTiming: other });
  assert.deepEqual(measured, { blobMs: 12, stalls: 1, stallMs: 54 });
  assert.deepEqual(other, { blobMs: 0, stalls: 0, stallMs: 0 });
  assert.equal('uploadTiming' in channel.requests.get(2).head, false);
});

test('aborting a reviewed fragment while its Blob is being read sends no later frames', async () => {
  const { transport, opened } = transportTo(() => ({ status: 204 }));
  const controller = new AbortController();
  let release, reading;
  const started = new Promise(resolve => { reading = resolve; });
  class HeldBlob extends Blob {
    slice() {
      return { arrayBuffer: () => new Promise(resolve => { release = resolve; reading(); }) };
    }
  }
  const saving = transport.fetch('_video_part?op=append', {
    method: 'POST', body: new HeldBlob(['film']), signal: controller.signal,
  });
  await started;
  controller.abort();
  release(new ArrayBuffer(4));
  await assert.rejects(saving, { name: 'AbortError' });
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(opened[0].got.map(frame => frame.kind), [KIND.hello, KIND.request, KIND.reset]);
});

test('the viewer signs in and fetches the archive on one authenticated channel', async t => {
  const { signIn, ADMIN_HEADER, forgetSession } = await import('../../app/multivista/js/computer-session.js');
  const key = 'K'.repeat(43);
  const requests = [];
  let fixture;
  const { session, transport } = await signIn({ ...HOME, credential: 'C'.repeat(43) }, (home, options) => {
    assert.deepEqual(home, HOME);
    fixture = transportTo(request => {
      requests.push(request);
      return { status: 200, headers: [['content-type', 'application/json']], body: [JSON.stringify({ key, id:'session' })] };
    }, options);
    return fixture.transport;
  });
  t.after(() => { fixture.transport.close(); forgetSession(session); });
  assert.equal(session.key, key);
  assert.equal(transport, fixture.transport);
  await Promise.all([transport.prepare(), transport.fetch('_visits', { headers: { [ADMIN_HEADER]: 'unused' } })]);
  assert.equal(fixture.opened.length, 1);
  assert.deepEqual(requests.map(item => item.target), ['/_computer/sign-in', '/_visits']);
  assert.equal(new Headers(requests[0].headers).has(ADMIN_HEADER), false);
  assert.equal(new Headers(requests[1].headers).get(ADMIN_HEADER), key);
  assert.equal(fixture.opened[0].closed, false);
});

test('a rejected viewer link closes its channel and never sets an admin header', async () => {
  const { signIn, ADMIN_HEADER } = await import('../../app/multivista/js/computer-session.js');
  let fixture, headers;
  const answer = await signIn({ ...HOME, credential: 'C'.repeat(43) }, (home, options) => {
    headers = options.headers;
    fixture = transportTo(() => ({status:403}), options);
    return fixture.transport;
  });
  assert.deepEqual(answer, { reason:'codeSpent' });
  assert.equal(fixture.opened.length, 1);
  assert.equal(fixture.opened[0].closed, true);
  assert.equal(new Headers(headers).has(ADMIN_HEADER), false);
});
