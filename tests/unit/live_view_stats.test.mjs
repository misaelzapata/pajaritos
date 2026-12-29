// Drive a live offer through connection, sampling and teardown without a browser or a real camera.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import vm from 'node:vm';

const source = readFileSync(new URL('../../app/js/multivista/live-view.js', import.meta.url), 'utf8');
// The real encoding limits, with the debug tuning each test sets in globalThis.liveTuning.
const encodingUrl = new URL('../../app/js/multivista/live-encoding.js', import.meta.url);
const tuningStub = 'export const tunedNumber = key => globalThis.liveTuning?.[key] ?? null;';
const { liveEncoding } = await import('data:text/javascript,' + encodeURIComponent(readFileSync(encodingUrl, 'utf8')
  .replace('"../state/tuning.js"', '"data:text/javascript,' + encodeURIComponent(tuningStub) + '"')));

async function fixture(t, id = 'viewer') {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.parse('2026-12-21T20:00:00Z') });
  const messages = [], peers = [], limits = [];
  let samples = 0;
  class Peer {
    iceGatheringState = 'complete';
    connectionState = 'new';
    constructor() { peers.push(this); }
    async setRemoteDescription() {}
    addTrack(track) {
      this.sender = {track, getParameters: () => ({}), async replaceTrack(next) { this.track = next; },
        setParameters(parameters) { limits.push({...parameters.encodings[0]}); }};
      return this.sender;
    }
    getSenders() { return [this.sender]; }
    async createAnswer() { return { sdp: 'answer' }; }
    async setLocalDescription(answer) { this.localDescription = answer; }
    connect() { this.connectionState = 'connected'; this.onconnectionstatechange(); }
    close() { this.connectionState = 'closed'; }
    async getStats() {
      samples++;
      return new Map([
        ['video', { type: 'outbound-rtp', kind: 'video', codecId: 'codec', transportId: 'ice',
          frameWidth: 452, frameHeight: 254, framesPerSecond: 14.8, encoderImplementation: 'OpenH264',
          qualityLimitationReason: 'bandwidth', qualityLimitationDurations: { bandwidth: samples, cpu: 0 } }],
        ['codec', { type: 'codec', mimeType: 'video/H264' }],
        ['ice', { type: 'transport', selectedCandidatePairId: 'chosen' }],
        ['chosen', { type: 'candidate-pair', availableOutgoingBitrate: samples === 1 ? 0 : 1250000 }],
        ['other', { type: 'candidate-pair', availableOutgoingBitrate: 999 }],
      ]);
    }
  }
  const scope = vm.createContext({
    IS_MULTIVISTA: true, window: { RTCPeerConnection: Peer }, RTCPeerConnection: Peer, deviceName: 'Test',
    document: { visibilityState: 'visible' }, $: () => null, cameraIssue: false, cameraTrack: () => ({}),
    cameraStream: {}, frameWidth: () => 1280, frameHeight: () => 720, AbortController, setTimeout, clearTimeout, Date,
    multivistaFetch: async () => ({ status: 200 }), readEngineReply: async () => ({ id, sdp: '' }),
    prerollRecorders: [{ state: 'recording' }, { state: 'inactive' }], visitRecorder: null, nextPartRecorder: null,
    log: line => messages.push(line), liveEncoding,
  });
  vm.runInContext(source.replace(/^import [^;]+;/gm, '').replace(/^export /gm, ''), scope);
  await scope.pollLiveOffer();
  peers[0].connect();
  return { scope, messages, peers, limits, samples: () => samples, tick: async ms => {
    t.mock.timers.tick(ms);
    await Promise.resolve();
    await Promise.resolve();
  } };
}

test('finder snapshots count active standbys, visits and connected peers without polling stats', async t => {
  const f = await fixture(t);
  assert.equal(f.scope.cameraLoadForLook(), 'standby 1, visit 0, live 1');
  f.scope.visitRecorder = f.scope.prerollRecorders[0];
  f.scope.nextPartRecorder = f.scope.visitRecorder;
  assert.equal(f.scope.cameraLoadForLook(), 'standby 0, visit 1, live 1');
  f.scope.nextPartRecorder = { state: 'recording' };
  f.scope.closeLiveViews();
  assert.equal(f.scope.cameraLoadForLook(), 'standby 0, visit 2, live 0');
  assert.equal(f.samples(), 0);
});

test('one 5 s and one 30 s sample measure the active pair, limitation durations, encoder and live recorders', async t => {
  const f = await fixture(t);
  await f.tick(4999);
  assert.equal(f.samples(), 0);
  await f.tick(1);
  assert.match(f.messages[0], /live: H264 452x254 · 15 fps · limit bandwidth · OpenH264 · 5 s · recorders 1/);
  assert.match(f.messages[0], /availableOutgoingBitrate 0 · qualityLimitationDurations {"bandwidth":1,"cpu":0}/);
  f.peers[0].connect();
  f.scope.visitRecorder = f.scope.prerollRecorders[0];
  f.scope.nextPartRecorder = { state: 'recording' };
  await f.tick(24999);
  assert.equal(f.samples(), 1);
  await f.tick(1);
  assert.match(f.messages[1], /30 s · recorders 2 · availableOutgoingBitrate 1250000/);
  assert.match(f.messages[1], /"bandwidth":2/);
  await f.tick(60000);
  assert.equal(f.samples(), 2);
});

test('a closed connection is never sampled again, even if its id was reused', async t => {
  const f = await fixture(t);
  await f.tick(5000);
  f.scope.closeLiveViews();
  await f.scope.pollLiveOffer();
  f.peers[1].connect();
  await f.tick(25000);
  assert.equal(f.samples(), 2);
  const samples = f.messages.filter(message => !message.startsWith('live: ended'));
  assert.ok(samples.length === 2 && samples.every(message => message.includes(' · 5 s')));
});

test('a viewer that was shown the picture logs how long it watched; one that never connected logs nothing', async t => {
  const f = await fixture(t);
  await f.tick(12000);
  f.scope.closeLiveViews();
  assert.ok(f.messages.includes('live: ended after 12 s'));
  await f.scope.pollLiveOffer();
  const count = f.messages.length;
  f.scope.closeLiveViews();
  assert.equal(f.messages.length, count);
});

test('a tuning of the live numbers changes each open encoder at once and measures it again 10 s later', async t => {
  t.after(() => { globalThis.liveTuning = undefined; });
  const f = await fixture(t);
  await f.tick(30000);
  globalThis.liveTuning = { liveHeightPx: 480, liveFrameRate: 8 };
  f.scope.retuneLiveViews();
  assert.deepEqual(f.limits.at(-1), {maxBitrate:355556, maxFramerate:8, scaleResolutionDownBy:720 / 476});
  assert.equal(f.peers.length, 1, 'no new offer');
  const count = f.messages.length;
  await f.tick(10000);
  assert.equal(f.messages.length, count + 1);
  assert.match(f.messages.at(-1), /· 10 s after tuning · recorders/);
});

test('a failed early sample does not suppress the later sample on a browser with limited stats', async t => {
  const f = await fixture(t);
  f.peers[0].getStats = async () => { throw Error('unavailable'); };
  await f.tick(5000);
  f.peers[0].getStats = async () => new Map([['v', { type: 'outbound-rtp', mediaType: 'video' }]]);
  await f.tick(25000);
  assert.equal(f.messages.length, 1);
  assert.match(f.messages[0], /30 s .*availableOutgoingBitrate \? .*qualityLimitationDurations null/);
});

test('an enlarged tile changes only its live encoder, retaining its choice across track replacement', async t => {
  const f = await fixture(t, 'split-test'), peer = f.peers[0], channel = {};
  peer.ondatachannel({channel});
  for (const data of ['split', 'unknown', 'single', 'single']) channel.onmessage({data});
  assert.equal(f.limits.length, 3);
  assert.deepEqual(f.limits.at(-1), {maxBitrate:1500000, maxFramerate:15, scaleResolutionDownBy:1});
  f.scope.replaceLiveTrack();
  await f.tick(0);
  assert.equal(f.limits.at(-1).maxBitrate, 1500000);
  channel.onmessage({data:'split'});
  assert.deepEqual(f.limits.at(-1), {maxBitrate:500000, maxFramerate:10, scaleResolutionDownBy:2});
  channel.onclose();
  channel.onmessage({data:'single'});
  assert.equal(f.limits.length, 5);
  assert.equal(peer.connectionState, 'closed');
});

for (const [id, maxBitrate, maxFramerate, shortSide] of [['ordinary', 1500000, 15, 720], ['split-test', 500000, 10, 360]]) {
  test(id + ' sender limits apply before and after negotiation and follow a new camera', async t => {
    const f = await fixture(t, id);
    const expected = {maxBitrate, maxFramerate, scaleResolutionDownBy:720 / shortSide};
    assert.deepEqual(f.limits, [expected, expected]);
    const track = {getSettings: () => ({width:2160, height:3840})};
    f.scope.cameraTrack = () => track;
    f.scope.replaceLiveTrack();
    await f.tick(0);
    assert.equal(f.peers[0].sender.track, track);
    assert.deepEqual(f.limits.at(-1), {...expected, scaleResolutionDownBy:2160 / shortSide});
    await f.scope.limitLiveSender({track:{getSettings:()=>({width:320, height:180})}, getParameters:()=>({}),
      setParameters:params => f.limits.push({...params.encodings[0]})}, id);
    assert.equal(f.limits.at(-1).scaleResolutionDownBy, 1);
  });
}
