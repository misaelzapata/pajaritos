// Exercise the actual watch button with independently timed media and model boundaries.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import vm from 'node:vm';
import { VERSION_NAME } from '../../app/js/core/version-name.js';

const watch = readFileSync(new URL('../../app/js/watch/watch-session.js', import.meta.url), 'utf8');
const disconnect = readFileSync(new URL('../../app/js/multivista/disconnect.js', import.meta.url), 'utf8');
const main = readFileSync(new URL('../../app/js/main.js', import.meta.url), 'utf8');
const settle = async () => { for (let i = 0; i < 12; i++) await Promise.resolve(); };

function fixture(t, { microphone = 400, camera = 1600, model = 4500, locked = false, denied = false,
  busy = false, failed = false, paired = true, countdown = 0, loaded = false, replaceFinder = false } = {}) {
  const timers = t.mock.timers;
  timers.enable({ apis: ['setTimeout', 'Date'], now: 0 });
  const events = [], statuses = [], actions = [], labels = [], countdowns = [], timings = [];
  let start, starts = 0, releases = 0;
  const button = { disabled: false, addEventListener(type, callback) { start = callback; }, classList: { add() { this.on = true; }, remove() { this.on = false; }, contains() { return this.on; } } };
  const noop = () => {};
  const wait = (name, ms) => {
    events.push([name, Date.now()]);
    return new Promise(resolve => setTimeout(resolve, ms));
  };
  const scope = vm.createContext({
    Date, navigator: { locks: { request: async (key, options, handler) => {
      await handler(locked ? null : {});
      releases++;
    } } },
    document: { visibilityState: 'visible' }, window: {}, IS_MULTIVISTA: paired,
    clockMs: () => Date.now(), startupTiming: line => timings.push(line),
    timePageAction(id, run) { actions.push(id); return run(); }, pageLife: { forgetPageTrace: noop },
    leaveMultivista: () => { scope.IS_MULTIVISTA = false; }, closeTransport: noop, closeLiveViews: noop,
    setGuardOffUntil: noop, renderLiveNotice: noop, hideMultivistaNotice: noop, showHomeConnection: noop,
    initMoreScreen: noop, showJoiningScreen: noop, msg: noop, closeCamera: () => events.push(['close camera', Date.now()]),
    $: () => button, setTimeout, clearTimeout, setInterval: noop, RUNTIME_DOM_NAMES: {watchToggle: 'watch-toggle'},
    watching: false, recording: false, cameraReopenPending: false, finder: loaded ? { name: 'ready' } : null,
    requestMotionSensor: noop, applySoundPreferenceForWatch: () => microphone !== null, showSoundPermissionDenied: noop,
    startRecordingSound: enabled => enabled ? wait('microphone', microphone) : Promise.resolve(),
    resetVisitTrack: noop, stopCameraMonitor: noop, resetWatchSpecies: noop, finishVisit: noop,
    releasePrerolls: noop, resetLookRegion: noop, showBadge: noop, drawOverlay: noop, storingCount: 0,
    requestWakeLock: noop, releaseWakeLock: noop,
    stopRecordingSound: () => events.push(['stop sound', Date.now()]),
    isCameraRunning: () => camera === null, clearCameraReopenRequest: noop,
    openCamera: async () => {
      await wait('camera', camera);
      if (busy || denied) throw Error('camera');
      if (replaceFinder) scope.finder = null;
    },
    cameraBusy: () => busy, cameraErrorMessage: () => 'camera failure',
    loadFinder: async (progress = () => true) => {
      if (scope.finder) return true;
      await wait('model', model);
      if (progress()) statuses.push('model finished');
      if (!failed) scope.finder = { name: 'test' };
      return !failed;
    },
    updateIfIdle: noop, setWatching: value => { scope.watching = value; starts++; },
    showStatus: message => statuses.push(message), showText: (id, value) => { if (id === 'watch-toggle') labels.push(value); }, showEyesAwake: noop,
    startCameraMonitor: value => events.push(['monitor', Date.now(), value]), dropResumeFlag: noop,
    resetMotionBackground: noop, resetWeakHits: noop, resetFixedObjects: noop, resetFixedCandidates: noop,
    resetStillSpots: noop, armAt: (source) => {
      events.push(['armed',Date.now(),source]);
      if (countdown) statuses.push('status.startsInS');
      return Date.now() + countdown;
    }, armWatchSpecies: noop, frameWidth: noop, frameHeight: noop,
    currentFrameRate: noop, maxFrameRate: 30, maxCameraDimension: 1080, zone: null, speciesModel: null,
    lookMs: 0, log: (line,reason,ms) => {
      if (line.startsWith('STARTS watching')) events.push(['watch', Date.now()]);
      if (ms !== undefined) countdowns.push(ms);
    },
    noteBuiltInStartedAt: noop, noteBuiltInReportedAt: noop, resetBuiltInPageSamples: noop,
    resetBuiltInWorkerSamples: noop, resetBuiltInRoundTripSamples: noop, resetBuiltInLookCount: noop,
    cameraFrameStats: noop, cameraVideo: {}, isThrottled: noop, clearInterval: noop, tick: noop,
  });
  vm.runInContext(watch.replace(/^import [^;]+;/gm, '').replace(/^export /gm, ''), scope);
  vm.runInContext(disconnect.replace(/^import [^;]+;/gm, '').replace(/^export /gm, ''), scope);
  const automatic = scope.initWatchButton();
  // A browser sends no click to a disabled button. A click carries the time of the tap.
  return { automatic, countdowns, timings, watchStarts: () => vm.runInContext('watchStartCount', scope),
    start: () => button.disabled ? undefined : start({ timeStamp: Date.now() }), stop: scope.stopWatching, leave: scope.leaveComputer, events, statuses, actions, labels, button, starts: () => starts, releases: () => releases,
    tick: async ms => { timers.tick(ms); await settle(); } };
}

test('automatic watch times parallel finder and media independently', async t => {
  const f = fixture(t, { model: 1200, countdown: 10000 });
  const done = f.automatic('join');
  await settle();
  await f.tick(400);
  await f.tick(800);
  assert.deepEqual(f.timings, []);
  await f.tick(800);
  await done;
  assert.deepEqual(f.timings, [
    'watch start: automatic yes · sound 400 ms · camera 1600 ms · finder 1200 ms (already loaded no) · countdown 10 s',
  ]);
  assert.equal(f.watchStarts(), 1);
  assert.deepEqual(f.countdowns, [10000]);
});

test('a resumed watch can reuse its camera and finder without requesting sound', async t => {
  const f = fixture(t, { loaded: true, microphone: null, camera: null });
  await f.automatic('resume');
  assert.deepEqual(f.timings, [
    'watch start: automatic yes · sound 0 ms · camera 0 ms · finder 0 ms (already loaded yes) · countdown 0 s',
  ]);
});

test('a finder replaced during camera permission adds only its actual reload time', async t => {
  const f = fixture(t, { loaded: true, replaceFinder: true, model: 500 });
  const done = f.start();
  await settle();
  await f.tick(400);
  await f.tick(1600);
  await f.tick(500);
  await done;
  assert.deepEqual(f.timings, [
    'watch start: automatic no · sound 400 ms · camera 1600 ms · finder 500 ms (already loaded yes) · countdown 0 s',
  ]);
});

test('a Stop tap while QR capture is restoring is timed as Stop even with detection suspended', async t => {
  const f = fixture(t);
  f.button.classList.add('is-on');
  await f.start();
  assert.equal(f.button.classList.contains('is-on'), false);
  assert.equal(f.statuses.at(-1), 'status.paused');
  assert.deepEqual(f.actions, ['watch-stop']);
});

for (const [name, model, elapsed] of [['model', 4500, 4500], ['media', 1200, 2000]]) {
  test('watch starts as soon as ' + name + ' finishes last, after both prerequisites', async t => {
    const f = fixture(t, { model });
    const done = f.start();
    await settle();
    await f.start();
    assert.deepEqual(f.events, [['microphone', 0], ['model', 0]]);
    await f.tick(400);
    assert.deepEqual(f.events.at(-1), ['camera', 400]);
    await f.tick(elapsed - 401);
    assert.equal(f.starts(), 0);
    await f.tick(1);
    await done;
    assert.deepEqual(f.events.at(-1), ['watch', elapsed]);
    assert.equal(f.starts(), 1);
    assert.equal(f.button.disabled, false);
    await f.start();
    assert.deepEqual(f.actions, ['watch-start', 'watch-stop']);
  });
}

for (const stage of ['lock', 'microphone', 'camera', 'model']) {
  test(`disconnect while waiting for the ${stage} cancels the pending watch`, async t => {
    const f = fixture(t);
    const done = f.start();
    if (stage !== 'lock') await settle();
    if (stage === 'camera' || stage === 'model') await f.tick(400);
    if (stage === 'model') await f.tick(1600);
    f.leave();
    await settle();
    const releasedOnLeave = f.releases();
    const soundStoppedOnLeave = f.events.some(([event]) => event === 'stop sound');
    await f.tick(400);
    await f.tick(1600);
    await f.tick(4500);
    await done;
    assert.equal(f.starts(), 0);
    assert.equal(releasedOnLeave, 1);
    assert.deepEqual(f.timings, []);
    assert.equal(f.watchStarts(), 0);
    assert.ok(soundStoppedOnLeave);
    assert.equal(f.button.disabled, false);
    assert.ok(!f.events.some(([event]) => event === 'watch' || event === 'monitor'));
    if (stage === 'lock' || stage === 'microphone') assert.ok(!f.events.some(([event]) => event === 'camera'));
  });
}

test('a second tab cannot start media or load a model', async t => {
  const f = fixture(t, { locked: true });
  await f.start();
  assert.equal(f.starts(), 0);
  assert.deepEqual(f.events, [['stop sound', 0]]);
});

test('denied camera releases the lock and sound immediately and keeps its error after model completion', async t => {
  const f = fixture(t, { denied: true });
  const done = f.start();
  await settle();
  await f.tick(400);
  await f.tick(1600);
  await done;
  assert.equal(f.releases(), 1);
  assert.deepEqual(f.events.at(-1), ['stop sound', 2000]);
  await f.tick(2500);
  assert.equal(f.statuses.at(-1), 'camera failure');
  assert.equal(f.starts(), 0);
  assert.deepEqual(f.timings, []);
});

test('a busy camera still starts recovery after model readiness', async t => {
  const f = fixture(t, { busy: true });
  const done = f.start();
  await settle();
  await f.tick(400);
  await f.tick(1600);
  await f.tick(2500);
  await done;
  assert.deepEqual(f.events.find(e => e[0] === 'monitor'), ['monitor', 4500, true]);
});

test('a failed model releases the lock and sound', async t => {
  const f = fixture(t, { failed: true });
  const done = f.start();
  await settle();
  await f.tick(400);
  await f.tick(1600);
  await f.tick(2500);
  await done;
  assert.equal(f.starts(), 0);
  assert.equal(f.releases(), 1);
  assert.equal(f.events.at(-1)[0], 'stop sound');
});

test('resume starts at guard agreement and rechecks the token, visibility, activity and interruptions', async () => {
  const resume = main.slice(main.indexOf('async function startAfterGuard'),main.indexOf('async function startApplication'));
  assert.ok(resume);
  for (const state of ['ready', 'cancelled', 'watching', 'starting', 'disconnected', 'replaced', 'touched', 'hidden']) {
    let agree, pending = true, visible;
    const clicks = [], statuses = [];
    const document = { hidden:state === 'hidden', addEventListener(name, listener) { visible = listener; }, removeEventListener() {} };
    const scope = vm.createContext({ IS_MULTIVISTA: true, document, resumePending: () => pending, watching: false,
      clockMs: () => 0, startupTiming() {}, showStatus: id => statuses.push(id),
      watchStartRunning: false, guardAgreed: new Promise(resolve => { agree = resolve; }) });
    vm.runInContext(resume, scope);
    const done = scope.startAfterGuard('resume',() => state !== 'replaced',() => state === 'touched',value => clicks.push(value));
    assert.deepEqual(clicks,[]);
    pending = state !== 'cancelled';
    scope.watching = state === 'watching';
    scope.watchStartRunning = state === 'starting';
    scope.IS_MULTIVISTA = state !== 'disconnected';
    agree();
    await settle();
    if (state === 'hidden') {
      assert.deepEqual(clicks,[]);
      visible();
      assert.deepEqual(clicks,[]);
      document.hidden = false;
      visible();
    }
    await done;
    assert.deepEqual(clicks, ['ready','hidden'].includes(state) ? ['resume'] : []);
    // A start dropped on an idle paired phone says so. One that is already under way, or a phone that left, stays quiet.
    assert.deepEqual(statuses, ['cancelled','replaced','touched'].includes(state) ? ['status.automaticStartDropped'] : [], state);
  }
});

test('a bare touch during start-up does not cancel an automatic start, typing or leaving does', () => {
  const update = readFileSync(new URL('../../app/js/shell/update.js', import.meta.url), 'utf8')
    .replace(/^import [^;]+;/gm, '').replace(/^export /gm, '');
  for (const [event, interrupts] of [['pointerdown', false], ['keydown', true], ['pagehide', true]]) {
    const listeners = {};
    const scope = vm.createContext({ VERSION_NAME, addEventListener: (name, listener) => { listeners[name] = listener; } });
    vm.runInContext(update, scope);
    const touched = scope.initUpdateTouch();
    assert.equal(scope.automaticStartInterrupted(), false);
    listeners[event]({});
    assert.equal(touched(), true, event);
    assert.equal(scope.automaticStartInterrupted(), interrupts, event);
  }
  assert.match(main, /startAfterGuard\(source, stillPaired, automaticStartInterrupted, startWatch, report\)/);
  assert.match(main, /if \(!IS_MULTIVISTA \|\| automaticStartInterrupted\(\)\) return;/);
});

test('a resume the computer never answered starts with its own source and still needs the resume order', async t => {
  const resume = main.slice(main.indexOf('async function startAfterGuard'),main.indexOf('async function startApplication'));
  for (const pending of [true, false]) {
    const clicks = [];
    const scope = vm.createContext({ IS_MULTIVISTA: true, document: { hidden: false }, resumePending: () => pending,
      watching: false, watchStartRunning: false, clockMs: () => 0, showStatus() {},
      guardAgreed: Promise.resolve() });
    vm.runInContext(resume, scope);
    await scope.startAfterGuard('unverified-resume', () => true, () => false, value => clicks.push(value));
    assert.deepEqual(clicks, pending ? ['unverified-resume'] : []);
  }
  const f = fixture(t, {countdown:10000});
  const done = f.automatic('unverified-resume');
  await settle();
  await f.tick(400);
  await f.tick(1600);
  await f.tick(2500);
  await done;
  assert.deepEqual(f.events.find(e => e[0] === 'armed'),['armed',4500,'unverified-resume']);
  assert.equal(f.starts(),1);
});

test('uploads and repairs wait for the automatic start for 30 s at most', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const helper = main.slice(main.indexOf('const AUTOMATIC_START_WAIT_MS'), main.indexOf('// A tab can be put to sleep'));
  const scope = vm.createContext({ setTimeout, clearTimeout });
  vm.runInContext(helper, scope);
  let released = false;
  scope.startOrDeadline(new Promise(() => {})).then(() => { released = true; });
  t.mock.timers.tick(29999);
  await settle();
  assert.equal(released, false);
  t.mock.timers.tick(1);
  await settle();
  assert.equal(released, true);
  let started;
  const prompt = scope.startOrDeadline(new Promise(resolve => { started = resolve; }));
  started();
  await prompt;
  assert.equal(await scope.startOrDeadline(undefined), undefined);
  assert.doesNotMatch(main, /await automaticStart;/);
  assert.equal(main.split('await startOrDeadline(automaticStart);').length, 3);
});

for (const source of ['join','resume','tap']) test('arm on ' + source + ' keeps the source and never overwrites a countdown', async t => {
  const f = fixture(t, {countdown:source === 'resume' ? 0 : 10000});
  const done = source === 'tap' ? f.start() : f.automatic(source);
  await settle();
  await f.tick(400);
  await f.tick(1600);
  await f.tick(2500);
  await done;
  assert.deepEqual(f.events.find(e => e[0] === 'armed'),['armed',4500,source]);
  assert.equal(f.statuses.at(-1),source === 'resume' ? 'status.watchingWaitingForBirds' : 'status.startsInS');
  assert.equal(f.starts(),1);
  await f.automatic('join');
  assert.equal(f.starts(),1);
  assert.deepEqual(f.actions,['watch-start']);
});

test('a late approval never toggles a suspended, disabled or unrelated control', async t => {
  const f = fixture(t);
  f.button.classList.add('is-on');
  await f.automatic('join');
  f.button.classList.remove('is-on');
  f.button.disabled = true;
  await f.automatic('resume');
  f.button.disabled = false;
  await f.automatic('tap');
  assert.deepEqual(f.actions,[]);
});

async function pendingWatch(t, options = {}) {
  const f = fixture(t, { paired: false, ...options });
  const done = f.start();
  await settle();
  assert.equal(f.labels.at(-1), 'watch.cancelStart');
  await f.tick(400);
  await f.tick(1600);
  return { f, done };
}

for (const failed of [false, true]) test('cancel a late public model, late failure ' + failed, async t => {
  const { f, done } = await pendingWatch(t, { failed });
  assert.equal(f.button.disabled, false);
  assert.equal(f.labels.at(-1), 'watch.cancelStart');
  await f.start();
  await settle();
  assert.equal(f.statuses.at(-1), 'status.paused');
  assert.equal(f.button.disabled, false);
  assert.equal(f.labels.at(-1), 'watch.startWatching');
  assert.equal(f.starts(), 0);
  assert.deepEqual(f.actions, ['watch-start', 'watch-stop']);
  assert.ok(f.events.some(([name, at]) => name === 'stop sound' && at === 2000));
  await done;
  await f.tick(4000);
  assert.equal(f.starts(), 0);
  assert.equal(f.labels.at(-1), 'watch.startWatching');
  assert.equal(f.statuses.at(-1), 'status.paused');
});

test('cancel does not let the old progress callback interrupt the next public start', async t => {
  const { f, done } = await pendingWatch(t);
  await f.tick(350);
  assert.equal(f.button.disabled, false);
  await f.start();
  await done;
  const second = f.start();
  await settle();
  await f.tick(400);
  await f.tick(1600);
  await f.tick(150);
  assert.equal(f.statuses.at(-1), 'status.paused');
  assert.equal(f.starts(), 0);
  await f.tick(2350);
  await second;
  assert.equal(f.starts(), 1);
  assert.equal(f.labels.at(-1), 'watch.stopWatching');
  assert.equal(f.statuses.filter(id=>id==='model finished').length, 1);
});

// Cancel, then everything the cancelled start was waiting for arrives: nothing starts, and the next start works.
async function cancelledAt(t, options, cancelAtMs) {
  const f = fixture(t, options);
  const done = f.start();
  await settle();
  assert.equal(f.labels.at(-1), 'watch.cancelStart');
  await f.tick(cancelAtMs);
  assert.equal(f.button.disabled, false);
  await f.start();
  await done;
  assert.equal(f.starts(), 0);
  assert.equal(f.button.disabled, false);
  assert.equal(f.labels.at(-1), 'watch.startWatching');
  assert.equal(f.statuses.at(-1), 'status.paused');
  assert.equal(f.events.at(-1)[0], 'stop sound');
  await f.tick(10000);
  assert.equal(f.starts(), 0);
  assert.equal(f.statuses.at(-1), 'status.paused');
  const next = f.start();
  for (let step = 0; step < 100; step++) await f.tick(100);
  await next;
  assert.equal(f.starts(), 1);
  assert.equal(f.labels.at(-1), 'watch.stopWatching');
  return f;
}

test('Cancel ends a start at once while the microphone prompt is open', async t => {
  await cancelledAt(t, { paired: false, microphone: 6000 }, 500);
});

test('Cancel ends a start at once while the camera prompt is open', async t => {
  await cancelledAt(t, { paired: false, camera: 6000 }, 1000);
});

test('a paired start can be cancelled too, and lets go of the camera lock', async t => {
  const f = await cancelledAt(t, { paired: true, camera: 6000 }, 1000);
  assert.equal(f.releases(), 1);
});

test('the second tap of a double tap on Start does not cancel it', async t => {
  const f = fixture(t, { paired: false, microphone: null, camera: null, model: 1000 });
  const done = f.start();
  await settle();
  await f.tick(150);
  await f.start();
  assert.equal(f.labels.at(-1), 'watch.cancelStart');
  await f.tick(850);
  await done;
  assert.equal(f.starts(), 1);
  assert.deepEqual(f.actions, ['watch-start']);
  assert.equal(f.labels.at(-1), 'watch.stopWatching');
});

test('a model ready before the camera offers Cancel until the watch starts, and no late task replaces Stop', async t => {
  const { f, done } = await pendingWatch(t, { model: 1900 });
  await f.tick(300);
  await done;
  await f.tick(2000);
  assert.deepEqual(f.labels, ['watch.cancelStart', 'watch.stopWatching']);
  assert.equal(f.starts(), 1);
  assert.deepEqual(f.timings, []);
});

test('a slow start can finish without cancellation', async t => {
  const { f, done } = await pendingWatch(t);
  await f.tick(400);
  assert.equal(f.labels.at(-1), 'watch.cancelStart');
  await f.tick(2100);
  await done;
  assert.equal(f.labels.at(-1), 'watch.stopWatching');
  assert.equal(f.starts(), 1);
  await f.start();
  assert.equal(f.labels.at(-1), 'watch.startWatching');
  assert.equal(f.statuses.at(-1), 'status.paused');
});

test('an external stop just after the camera opens also settles startup', async t => {
  const { f, done } = await pendingWatch(t);
  await f.tick(40);
  assert.equal(f.labels.at(-1), 'watch.cancelStart');
  f.stop();
  await done;
  assert.equal(f.button.disabled, false);
  assert.equal(f.labels.at(-1), 'watch.startWatching');
  assert.equal(f.starts(), 0);
  await f.tick(5000);
  assert.equal(f.starts(), 0);
});

function applicationData(overrides = {}) {
  const setup = main.slice(main.indexOf('  function initApplicationData()'), main.indexOf('  if (!navigator.mediaDevices)'));
  const events = [], reads = [], folders = [];
  let settleStart;
  const ctx = vm.createContext({
    IS_MULTIVISTA: true,
    automaticStart: new Promise(resolve => {settleStart = resolve;}),
    readStoredVisits: load => load(),
    loadStoredVisits: () => new Promise(resolve => {reads.push(resolve);}),
    kvGet: () => new Promise(resolve => {folders.push(resolve);}),
    setStoredVisitsRead: state => events.push(state),
    adoptSaveFolder: val => events.push(val), mergeLoadedVisits: val => events.push(...val),
    renderAutoSave(){}, renderVisits: () => events.push('render'), resolveVisitsLoad: () => events.push('loaded'),
    loadUploadedIds: () => events.push('ids'),flushPendingIfAllowed:() => events.push('save'),
    repairOldRotations() { events.push('rotations');return Promise.resolve(); },
    checkStoredVideos: () => events.push('check'),scheduleInventory:() => events.push('inventory'),
    startOrDeadline: pendingStart => pendingStart,
    setTimeout(handler, ms) { assert.equal(ms,2000);handler(); },
    ...overrides,
  });
  vm.runInContext(setup + 'initApplicationData();', ctx);
  return { events, reads, folders, settleStart: () => settleStart() };
}

test('history and folder load together, independent of watch, then maintenance waits for it', async () => {
  const { events, reads, folders, settleStart } = applicationData();
  assert.equal(reads.length, 1);
  assert.equal(folders.length, 1);
  reads[0]({ visits: ['history'], needsMigration: false, failed: false });
  folders[0]('folder');
  await settle();
  assert.deepEqual(events,['folder','history','read','render','loaded']);
  settleStart();
  await settle();
  assert.deepEqual(events.slice(5),['ids','save','rotations','inventory','check']);
});

test('values an earlier tab wrote are converted before the list takes any visit, then read again', async () => {
  const passes = [];
  const { events, reads, folders } = applicationData({
    passStorage: (readerChecksValues) => { passes.push(readerChecksValues); events.push('pass'); return Promise.resolve({ left: 0 }); },
  });
  reads[0]({ visits: ['old snapshot'], needsMigration: true, failed: false });
  folders[0]('old folder');
  await settle();
  assert.deepEqual(passes, [false]);
  assert.deepEqual(events, ['pass']);
  reads[1]({ visits: ['converted'], needsMigration: false, failed: false });
  folders[1]('folder');
  await settle();
  assert.deepEqual(events, ['pass', 'folder', 'converted', 'read', 'render', 'loaded']);
});

for (const elapsed of [0, 11000]) test('Multivista announces once, cancels only a live countdown ' + elapsed, async t => {
  const f = fixture(t,{countdown:10000});
  const ready = f.automatic('join');
  await settle();
  for (const ms of [400,1600,2500]) await f.tick(ms);
  await ready;
  await f.tick(elapsed);
  f.stop();
  f.stop();
  assert.deepEqual(f.countdowns,elapsed ? [10000] : [10000,0]);
});
