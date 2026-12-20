// Canvas clip lifecycle under frame callbacks, visibility changes and cancellation.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import './app_modules.mjs';

const { clipOfStretch } = await import('../../app/js/video-scan/stretch-clip.js');
const tick = () => new Promise(resolve => setImmediate(resolve));

function browser({ frameCallback = true, hidden = false, playError = false } = {}) {
  const saved = new Map(), callbacks = new Map(), draws = [], revoked = [];
  let sequence = 0, recorder;
  const track = { stopped: false, stop() { this.stopped = true; } };
  function schedule(callback) { const id = ++sequence; callbacks.set(id, callback); return id; }
  const video = Object.assign(new EventTarget(), {
    readyState: 0, duration: 10, videoWidth: 3840, videoHeight: 2160, seeking: false, ended: false,
    playing: false, removed: false, time: 0,
    setAttribute() {}, removeAttribute() { delete this.src; },
    load() { if (this.src) { this.readyState = 2; this.dispatchEvent(new Event('loadedmetadata')); } },
    pause() { this.playing = false; },
    play() { this.playing = true; return playError ? Promise.reject(new Error('Playback failed')) : Promise.resolve(); },
    remove() { this.removed = true; }, style: {},
  });
  Object.defineProperty(video, 'currentTime', {
    get() { return this.time; },
    set(value) { this.time = value; this.dispatchEvent(new Event('seeked')); },
  });
  if (frameCallback) {
    video.requestVideoFrameCallback = schedule;
    video.cancelVideoFrameCallback = id => callbacks.delete(id);
  }
  const canvas = {
    width: 0, height: 0,
    getContext: () => ({ drawImage: (...args) => draws.push(args.slice(1)) }),
    captureStream(fps) { assert.equal(fps, 30); return { getTracks: () => [track] }; },
  };
  const document = Object.assign(new EventTarget(), {
    hidden, body: { append() {} }, createElement: name => name === 'video' ? video : canvas,
  });
  class Recorder {
    static isTypeSupported(type) { return type === 'video/webm;codecs=vp8'; }
    constructor(stream, options) {
      recorder = this; this.options = options; this.mimeType = options.mimeType; this.state = 'inactive'; this.stops = 0;
    }
    start() { this.state = 'recording'; }
    pause() { this.state = 'paused'; }
    resume() { this.state = 'recording'; }
    stop() {
      this.state = 'inactive'; this.stops++;
      queueMicrotask(() => {
        this.ondataavailable({ data: new Blob(['clip'], { type: this.mimeType }) });
        this.onstop();
      });
    }
  }
  const replacements = {
    document, window: { MediaRecorder: Recorder }, MediaRecorder: Recorder,
    requestAnimationFrame: schedule, cancelAnimationFrame: id => callbacks.delete(id),
    URL: { createObjectURL: () => 'blob:clip', revokeObjectURL: url => revoked.push(url) },
  };
  for (const [key, value] of Object.entries(replacements)) {
    saved.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
  }
  return {
    video, canvas, draws, track, callbacks, revoked,
    recorder: () => recorder,
    present(time) {
      video.time = time;
      const pending = [...callbacks.values()]; callbacks.clear();
      for (const callback of pending) callback();
    },
    visibility(value) { document.hidden = value; document.dispatchEvent(new Event('visibilitychange')); },
    released() {
      assert.equal(video.removed, true);
      assert.equal(video.playing, false);
      assert.equal(video.src, undefined);
      assert.equal(track.stopped, true);
      assert.equal(callbacks.size, 0);
      assert.deepEqual(revoked, ['blob:clip']);
      assert.equal(canvas.width, 0);
    },
    restore() {
      for (const [key, descriptor] of saved) {
        if (descriptor) Object.defineProperty(globalThis, key, descriptor);
        else delete globalThis[key];
      }
    },
  };
}

for (const frameCallback of [true, false]) {
  test(`a silent full-HD clip releases resources with ${frameCallback ? 'video frame' : 'animation'} callbacks`, async () => {
    const page = browser({ frameCallback });
    try {
      const pending = clipOfStretch(new Blob(), 2, 5);
      await tick();
      assert.equal(page.video.muted, true);
      assert.equal(page.video.playsInline, true);
      assert.equal(page.canvas.width, 1920);
      assert.equal(page.canvas.height, 1080);
      assert.deepEqual(page.recorder().options, { mimeType: 'video/webm;codecs=vp8', videoBitsPerSecond: 8e6 });
      page.present(3);
      page.present(5);
      const result = await pending;
      assert.equal(result.mimeType, 'video/webm;codecs=vp8');
      assert.equal(await result.blob.text(), 'clip');
      assert.equal(page.recorder().stops, 1);
      page.released();
    } finally { page.restore(); }
  });
}

test('hiding the page pauses both clocks until it becomes visible', async () => {
  const page = browser();
  try {
    const pending = clipOfStretch(new Blob(), 2, 5);
    await tick();
    page.visibility(true);
    assert.equal(page.video.playing, false);
    assert.equal(page.recorder().state, 'paused');
    const drawn = page.draws.length;
    page.present(3);
    assert.equal(page.draws.length, drawn);
    page.visibility(false);
    assert.equal(page.video.playing, true);
    assert.equal(page.recorder().state, 'recording');
    page.present(5);
    await pending;
    page.released();
  } finally { page.restore(); }
});

test('cancelling a hidden clip releases its recorder, callbacks and track', async () => {
  const page = browser(), controller = new AbortController();
  try {
    const pending = clipOfStretch(new Blob(), 2, 5, { signal: controller.signal });
    const rejected = assert.rejects(pending, { name: 'AbortError' });
    await tick();
    page.visibility(true);
    controller.abort();
    await rejected;
    assert.equal(page.recorder().stops, 1);
    page.released();
  } finally { page.restore(); }
});

test('a clip opened while hidden waits before starting either clock', async () => {
  const page = browser({ hidden: true });
  try {
    const pending = clipOfStretch(new Blob(), 2, 5);
    await tick();
    assert.equal(page.video.playing, false);
    assert.equal(page.recorder().state, 'inactive');
    page.visibility(false);
    page.present(5);
    await pending;
    page.released();
  } finally { page.restore(); }
});

test('playback failure rejects and releases resources', async () => {
  const page = browser({ playError: true });
  try {
    await assert.rejects(clipOfStretch(new Blob(), 2, 5), /Playback failed/);
    page.released();
  } finally { page.restore(); }
});

test('source ending finishes the clip even without another presented frame', async () => {
  const page = browser();
  try {
    const pending = clipOfStretch(new Blob(), 2, 10);
    await tick();
    page.video.dispatchEvent(new Event('ended'));
    await pending;
    page.released();
  } finally { page.restore(); }
});
