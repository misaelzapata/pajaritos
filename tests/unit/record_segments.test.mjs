// Drive the actual recorder handoff with a synthetic camera, clock and privacy decisions.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import './app_modules.mjs';
import { installBrowserFixture } from './browser_fixture.mjs';

const { document } = installBrowserFixture();
document.getElementById('camera-badge').classList = { add() {}, remove() {} };
document.getElementById('setting-check-at-end').checked = true;
const privacy = await import('../../app/js/recording/privacy-review.js');
const track = await import('../../app/js/detection/bird-track.js');
const activity = await import('../../app/js/state/activity.js');
const folder = new URL('../../app/js/recording/', import.meta.url);
const source = name => readFileSync(new URL(name, folder), 'utf8');
const moduleURL = code => 'data:text/javascript,' + encodeURIComponent(code);
const substitutes = {
  '../camera/camera.js': 'const track={getSettings:()=>({})}; export const cameraStream = {getVideoTracks:()=>[track],getAudioTracks:()=>[]}, isCameraRunning = ()=>true;',
  '../photos/visit-photos.js': 'export const MAX_CANDIDATE_PHOTOS=4, takePhoto=()=>false;',
  './end-check.js': 'export const checkPrivacyAtEnd=clip=>globalThis.checkEnd(clip);',
  './finish-recording.js': 'export const storeRecording=()=>{};',
};
const recorder = source('recorder.js').replace(/from "([^"]+)"/g, (_, path) =>
  'from "' + (substitutes[path] ? moduleURL(substitutes[path]) : new URL(path, folder).href) + '"');
const policy = source('segment-policy.js').replace(/import [^;]+ from "\.\/recorder.js";/, '')
  .replace('../state/settings.js', new URL('../state/settings.js', folder).href);
const app = await import(moduleURL(recorder + '\n' + policy));

function scene(t, seconds) {
  const zero = 1800000000000, clips = [], checked = [];
  let now = zero;
  t.mock.method(Date, 'now', () => now);
  document.getElementById('setting-max-visit-seconds').value = String(seconds);
  globalThis.MediaRecorder = window.MediaRecorder = class {
    constructor(stream) { this.stream = stream; }
    start() { this.state = 'recording'; }
    stop() {
      this.state = 'inactive';
      if (this.isVisit) {
        clips.push(this.clip);
        if (this.clip.counted) activity.endStore();
        this.onstop();
      }
    }
  };
  globalThis.checkEnd = async clip => {
    const look = privacy.beginPrivacyLook([clip]);
    checked.push(clip);
    look.finish({ verified: true });
  };
  const bird = { x: 300, y: 200, w: 70, h: 40, score: .95 };
  track.keepBox(bird);
  app.startVisit(bird);
  t.after(() => { if (activity.recording) app.finishVisit(); });
  return { zero, clips, checked, tick(ms, present = true) {
    now = zero + ms;
    bird.x += 1;
    app.continueRecording((now - app.visitStartedAt) / 1000, present);
  }};
}

for (const limit of [30, 60, 120, 300, 0]) {
  test('continuous bird for 3.5 intervals with setting ' + limit, async t => {
    const { zero, tick, clips, checked } = scene(t, limit);
    const interval = (limit || 60) * 1000;
    for (let ms = 0; ms <= 3.5 * interval; ms += 250) tick(ms);
    tick(3.5 * interval + 2000, false);
    app.finishVisit();
    assert.equal(clips.length, limit ? 4 : 1);
    assert.deepEqual(checked, clips);
    assert.equal(new Set(clips).size, clips.length);
    for (const [index, clip] of clips.entries()) {
      assert.equal(await privacy.waitForPrivacyLooks(clip), true);
      assert.equal(clip.previousClipId, clips[index - 1]?.started);
      if (index) assert.ok(clip.started <= clips[index - 1].ended - 1500);
      if (index < clips.length - 1) assert.equal(clip.ended, zero + (index + 1) * interval);
    }
    assert.equal(clips.at(-1).ended, zero + 3.5 * interval + 2000);
  });
}

test('an overdue look warms the successor before the cut and retains a departing tail', t => {
  const { tick, clips } = scene(t, 30);
  tick(31250);
  tick(32000);
  assert.equal(clips.length, 0);
  tick(33250, false);
  assert.equal(clips.length, 0);
  app.finishVisit();
  assert.equal(clips.length, 1);
  assert.equal(app.nextPartRecorder, null);
});

test('a late person or pet result from a retry rejects both overlapping parts', async t => {
  const { tick } = scene(t, 30);
  tick(28000);
  const before = app.visitRecorder.clip, after = app.nextPartRecorder.clip;
  const retry = privacy.beginPrivacyLook([before]);
  tick(30000);
  assert.equal(app.visitRecorder.clip, after);
  const decisions = [before, after].map(clip => privacy.waitForPrivacyLooks(clip));
  retry.finish({ verified: true, blocked: true });
  assert.deepEqual(await Promise.all(decisions), [false, false]);
  assert.ok(before.discard && after.discard);
});
