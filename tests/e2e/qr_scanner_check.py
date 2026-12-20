"""Dedicated QR camera: fast decoding, independent bird stream, cancel and fit.

Chromium reads a real looping Y4M through its fake-camera device. Linux WebKit
cannot render a captured canvas stream; its adapter exposes the predecoded QR-video
frames to drawImage while retaining separate MediaStreamTrack lifecycles. This
checks WebKit's decoder and app lifecycle, not an iPhone's hardware arbitration.

Run on the Linux PC under /tmp/pajaritos-e2e.lock. The explicit run_checks.sh
qr-scanner part takes that lock and includes the --fit screenshot matrix.
"""
import argparse
import base64
import functools
import http.server
import json
import os
import pathlib
import sys
import tempfile
import threading
import traceback
from contextlib import contextmanager

from playwright.sync_api import sync_playwright

HERE = pathlib.Path(__file__).resolve().parent
LIB = HERE.parent / "lib"
sys.path.insert(0, str(LIB))
sys.path.insert(0, str(HERE))
from guarded_browser import browser as guarded_browser
from memory_guard import wait_for_memory
from qr_scanner_fixture import make_fixture, scanner_page

FIT_PROBE = (LIB / "fit_probe.js").read_text()
SIZES = [(320, 568), (390, 844), (568, 320), (844, 390), (1369, 900), (1920, 1080)]

# A test camera stream is owned by each getUserMedia call. Only Linux WebKit's
# video transport is adapted; QR pixels come from predecoded MP4 frames, as in canvas_camera.py.
# Native VP8 playback works, but copying its frames into canvas crashes this build.
CAMERA = r"""(() => {
  const test = window.qrTest = { calls: [], streams: [], tracks: [], hold: false,
    releases: [], foundAt: 0, frameAt: 0, vibrations: [], paints: 0, mode: '', changedSettings: false };
  const webkit = __WEBKIT__;
  const media = navigator.mediaDevices;
  window.__heldMediaDevices = media;
  const nativeGet = media.getUserMedia.bind(media);
  const captures = new WeakMap();
  let fixture = null;
  async function fixtureVideo() {
    if (fixture) return fixture;
    fixture = new Image(); fixture.src = '/__qrfixture__/qr-frame.png';
    await fixture.decode();
    return fixture;
  }
  navigator.vibrate = (pattern) => { test.vibrations.push(pattern); return true; };
  // Exercise the offline decoder on both engines, including browsers that have
  // a platform BarcodeDetector in addition to the app's fallback.
  Object.defineProperty(window, 'BarcodeDetector', { configurable: true, value: undefined });
  media.getUserMedia = async (constraints) => {
    test.calls.push(JSON.parse(JSON.stringify(constraints)));
    let stream;
    if (webkit) {
      const video = await fixtureVideo();
      const canvas = document.createElement('canvas'); canvas.width = 1920; canvas.height = 1080;
      const context = canvas.getContext('2d'); context.drawImage(video, 0, 0);
      stream = canvas.captureStream(30);
    } else stream = await nativeGet(constraints);
    test.streams.push(stream);
    for (const track of stream.getTracks()) {
      const state = { track, stops: 0, applied: [] }; test.tracks.push(state);
      const nativeStop = track.stop.bind(track), nativeApply = track.applyConstraints.bind(track);
      const nativeSettings = track.getSettings.bind(track);
      if (test.tracks.length === 1) track.getSettings = () => ({ ...nativeSettings(), ...(test.changedSettings ? { width: 640 } : {}) });
      if (test.calls.length === 2 && ['controls', 'stalled-constraints'].includes(test.mode))
        track.getCapabilities = () => ({ focusMode: ['manual', 'continuous'], zoom: { min: 1, max: 5 } });
      track.stop = () => { state.stops++; return nativeStop(); };
      track.applyConstraints = (value) => {
        state.applied.push(JSON.parse(JSON.stringify(value)));
        if (track === test.tracks[0].track) test.changedSettings = false;
        if (test.calls.length === 2 && test.mode === 'stalled-constraints') return new Promise(() => {});
        if (test.calls.length === 2 && test.mode === 'controls') return Promise.resolve();
        return nativeApply(value);
      };
    }
    if (test.calls.length === 2 && test.mode === 'mutated-settings') test.changedSettings = true;
    if (test.calls.length === 2 && test.mode === 'ended-bird') test.tracks[0].track.stop();
    if (test.hold) await new Promise(resolve => test.releases.push(resolve));
    return stream;
  };
  const source = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'srcObject');
  Object.defineProperty(HTMLMediaElement.prototype, 'srcObject', {
    configurable: true,
    get() { return webkit ? captures.get(this) || null : source.get.call(this); },
    set(stream) {
      if (webkit) captures.set(this, stream);
      else source.set.call(this, stream);
      if (stream && this.id === 'qr-scanner-video') {
        test.frameAt = 0;
        if (webkit) test.frameAt = performance.now();
        else this.addEventListener('loadeddata', () => { test.frameAt ||= performance.now(); }, { once: true });
      }
    }
  });
  if (webkit) {
    for (const [key, value] of [['videoWidth', 1920], ['videoHeight', 1080], ['readyState', 4]]) {
      const owner = key === 'readyState' ? HTMLMediaElement.prototype : HTMLVideoElement.prototype;
      const native = Object.getOwnPropertyDescriptor(owner, key);
      Object.defineProperty(owner, key, { configurable: true, get() { return captures.get(this) ? value : native.get.call(this); } });
    }
    const nativePlay = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function() {
      return captures.get(this) ? fixtureVideo().then(() => {}) : nativePlay.call(this);
    };
    const nativePause = HTMLMediaElement.prototype.pause;
    HTMLMediaElement.prototype.pause = function() { if (!captures.get(this)) nativePause.call(this); };
    const nativeDraw = CanvasRenderingContext2D.prototype.drawImage;
    CanvasRenderingContext2D.prototype.drawImage = function(input, ...rest) {
      if (input instanceof HTMLVideoElement && captures.get(input)) {
        input = fixture; test.paints++;
      }
      return nativeDraw.call(this, input, ...rest);
    };
    const style = () => {
      const sheet = document.createElement('style');
      sheet.textContent = '#qr-scanner-video,#camera-video{visibility:hidden!important}'
        + '#qr-scanner{background-image:url(/__qrfixture__/qr.png);background-size:cover;background-position:center}';
      document.head.append(sheet);
    };
    if (document.head) style(); else addEventListener('DOMContentLoaded', style, { once: true });
  }
})();"""

PREPARE = r"""async (language) => {
  document.documentElement.dataset.started = '';
  const { initStaticText } = await import('/js/i18n/text-bindings.js'); initStaticText();
  const { setLanguage } = await import('/js/i18n/i18n.js'); setLanguage(language);
  const { initDialogs } = await import('/js/ui/dialogs.js'); initDialogs();
  window.scannerSession = await import('/js/multivista/qr-scan-session.js');
  window.birdCamera = await import('/js/camera/camera.js');
  window.feederZone = await import('/js/camera/zone.js');
  window.activity = await import('/js/state/activity.js');
  await birdCamera.openCamera();
  feederZone.setZone({ x: .18, y: .23, w: .37, h: .29 });
  feederZone.restoreZones({ portrait: null, landscape: feederZone.zone });
  birdCamera.cameraVideo.style.transform = 'scale(1.35)';
  activity.setWatching(true); document.getElementById('watch-toggle').classList.add('is-on');
  window.birdBefore = {
    stream: birdCamera.cameraStream, video: birdCamera.cameraVideo.srcObject,
    track: birdCamera.cameraTrack(), settings: JSON.stringify(birdCamera.cameraTrack().getSettings()),
    constraints: JSON.stringify(birdCamera.cameraTrack().getConstraints()),
    zone: JSON.stringify(feederZone.zone), zones: JSON.stringify(feederZone.zones),
    transform: birdCamera.cameraVideo.style.transform,
    stops: qrTest.tracks[0].stops, applied: JSON.stringify(qrTest.tracks[0].applied)
  };
}"""

BIRD_UNTOUCHED = r"""() => {
  const before = birdBefore, track = birdCamera.cameraTrack();
  return birdCamera.cameraStream === before.stream && birdCamera.cameraVideo.srcObject === before.video
    && track === before.track && track.readyState === 'live'
    && JSON.stringify(track.getSettings()) === before.settings && JSON.stringify(feederZone.zone) === before.zone
    && JSON.stringify(feederZone.zones) === before.zones && birdCamera.cameraVideo.style.transform === before.transform
    && qrTest.tracks[0].stops === before.stops && JSON.stringify(qrTest.tracks[0].applied) === before.applied
    && activity.watching;
}"""

GEOMETRY = r"""() => {
  const rect = id => { const r = document.getElementById(id).getBoundingClientRect();
    return { x: r.x, y: r.y, width: r.width, height: r.height, right: r.right, bottom: r.bottom }; };
  const [view, target, text, cancel] = ['qr-scanner', 'qr-scanner-target', 'qr-scanner-instruction', 'qr-scanner-cancel'].map(rect);
  const overlap = (a, b) => a.x < b.right && b.x < a.right && a.y < b.bottom && b.y < a.bottom;
  const problems = [];
  if (Math.abs(view.width - innerWidth) > 1 || Math.abs(view.height - innerHeight) > 1) problems.push('view not fullscreen');
  if (Math.abs(target.width - target.height) > 1) problems.push('target not square');
  if (Math.abs(target.x + target.width / 2 - innerWidth / 2) > 2
    || Math.abs(target.y + target.height / 2 - innerHeight / 2) > 2) problems.push('target not centred');
  if (overlap(text, target) || overlap(cancel, target) || overlap(text, cancel)) problems.push('scanner elements overlap');
  if (cancel.width < 44 || cancel.height < 44) problems.push('cancel touch target below 44px');
  for (const item of [target, text, cancel]) if (item.x < -1 || item.y < -1 || item.right > innerWidth + 1 || item.bottom > innerHeight + 1) problems.push('scanner element outside viewport');
  const instruction = document.getElementById('qr-scanner-instruction');
  if (instruction.scrollWidth > instruction.clientWidth + 1 || instruction.scrollHeight > instruction.clientHeight + 1) problems.push('instruction clipped');
  return { problems, target, text, cancel };
}"""


PAINT_PROBE = r"""async ({image, geometry}) => {
  const bitmap = new Image(); bitmap.src = image; await bitmap.decode();
  const canvas = document.createElement('canvas'); canvas.width = bitmap.width; canvas.height = bitmap.height;
  const context = canvas.getContext('2d'); context.drawImage(bitmap, 0, 0);
  const white = (x, y) => {
    const pixel = context.getImageData(Math.round(x), Math.round(y), 1, 1).data;
    return pixel[0] > 210 && pixel[1] > 210 && pixel[2] > 210;
  };
  const target = geometry.target, text = geometry.text;
  const border = [-1, 0, 1, 2].some(offset => white(target.x + 1 + offset, target.y + target.height / 2))
    && [-1, 0, 1, 2].some(offset => white(target.x + target.width / 2, target.y + 1 + offset));
  let textPixels = 0;
  const pixels = context.getImageData(Math.max(0, Math.floor(text.x)), Math.max(0, Math.floor(text.y)),
    Math.floor(text.width), Math.floor(text.height)).data;
  for (let index = 0; index < pixels.length; index += 4)
    if (pixels[index] > 210 && pixels[index + 1] > 210 && pixels[index + 2] > 210) textPixels++;
  return { border, textPixels };
}"""


@contextmanager
def site(app, fixtures):
    class Handler(http.server.SimpleHTTPRequestHandler):
        def end_headers(self):
            self.send_header("Cross-Origin-Opener-Policy", "same-origin")
            self.send_header("Cross-Origin-Embedder-Policy", "require-corp")
            super().end_headers()

        def log_message(self, *_):
            pass

        def translate_path(self, path):
            if path.startswith('/__qrfixture__/'):
                return str(fixtures / pathlib.Path(path.split('?', 1)[0]).name)
            return super().translate_path(path)

        def do_GET(self):
            if self.path.split('?', 1)[0] in ('/', '/index.html'):
                encoded = scanner_page((app / 'index.html').read_text()).encode()
                self.send_response(200)
                self.send_header('Content-Type', 'text/html; charset=utf-8')
                self.send_header('Content-Length', str(len(encoded)))
                self.end_headers()
                self.wfile.write(encoded)
            else:
                super().do_GET()

    class FixtureServer(http.server.ThreadingHTTPServer):
        # Module and font requests arrive together when WebKit starts a fresh page.
        request_queue_size = 128

    server = FixtureServer(('127.0.0.1', 0), functools.partial(Handler, directory=str(app)))
    threading.Thread(target=server.serve_forever, daemon=True).start()
    try:
        yield f'http://127.0.0.1:{server.server_port}/'
    finally:
        server.shutdown()
        server.server_close()


def context_page(started, arguments, address, width=390, height=844, language='es'):
    options = dict(viewport={'width': width, 'height': height}, locale='es-AR' if language == 'es' else 'en-US',
                   service_workers='block')
    if arguments.browser == 'chrome':
        options['permissions'] = ['camera']
    context = started.new_context(**options)
    context.add_init_script(CAMERA.replace('__WEBKIT__', json.dumps(arguments.browser == 'webkit')))
    page = context.new_page()
    page.on('console', lambda event: print(event.text, flush=True) if event.text.startswith('QRTEST') else None)
    page.on('pageerror', lambda error: print('QRTEST page error: ' + str(error), flush=True))
    page.on('crash', lambda: print('QRTEST WebKit page process crashed', flush=True))
    page.goto(address, wait_until='domcontentloaded')
    assert page.evaluate("crossOriginIsolated"), "QR fixture must use the app's isolation policy"
    # The aiming square gets its size from the scanner stylesheet, which can load after the DOM.
    page.wait_for_function("""() => {
      const link = document.querySelector('link[rel="stylesheet"][href="css/qr-scanner.css"]');
      return link?.sheet && !link.sheet.disabled && matchMedia(link.media || 'all').matches;
    }""", timeout=10000)
    page.evaluate(PREPARE, language)
    return context, page


def begin(page, accept=True):
    page.evaluate("""accept => {
      qrTest.foundAt = 0; qrTest.frameAt = 0; window.scanResult = undefined;
      window.scanPromise = scannerSession.scanCameraCode(text => {
        qrTest.foundAt = performance.now(); qrTest.pausedDuringRead = !activity.watching; return accept ? { text } : null;
      }).then(result => { window.scanResult = result; }).catch(error => { window.scanError = String(error.stack || error); console.log('QRTEST scan error: ' + window.scanError); });
    }""", accept)
    page.wait_for_function("() => document.querySelector('#qr-scanner.is-on') || window.scanResult !== undefined || window.scanError")
    assert not page.evaluate('window.scanError'), page.evaluate('window.scanError')
    if not accept:
        page.wait_for_selector('#qr-scanner.is-on')


def assert_cleanup(page):
    assert page.evaluate(BIRD_UNTOUCHED), 'bird stream, track, crop or configuration changed'
    assert page.evaluate("qrTest.tracks.slice(1).every(item => item.track.readyState === 'ended' && item.stops > 0)"), 'scanner track leaked'
    assert page.evaluate("document.getElementById('qr-scanner-video').srcObject === null"), 'scanner video retained capture'
    assert page.locator('#qr-scanner.is-on').count() == 0, 'scanner view stayed open'


def check_lifecycle(started, arguments, address, fixture, report):
    context, page = context_page(started, arguments, address, 390, 844)
    try:
        # The WebKit adapter has a readable frame as soon as srcObject is set.
        # Grant capture after the first modal paint so page startup cannot block that frame.
        if arguments.browser == 'webkit':
            page.wait_for_load_state('load')
            page.evaluate('qrTest.hold = true')
        begin(page)
        if arguments.browser == 'webkit':
            page.wait_for_function('qrTest.releases.length === 1', timeout=10000)
            page.evaluate("""async () => {
              const image = new Image(); image.src = '/__qrfixture__/qr.png'; await image.decode();
              await document.fonts.ready;
              await new Promise(requestAnimationFrame);
              await new Promise(requestAnimationFrame);
              qrTest.hold = false;
              qrTest.releases.shift()();
            }""")
        try:
            page.wait_for_function('window.scanResult !== undefined', timeout=10000)
        except Exception:
            diagnostics = page.evaluate("""async () => {
              const video = document.getElementById('qr-scanner-video'), target = document.getElementById('qr-scanner-target');
              const { qrScanRegion } = await import('/js/multivista/qr-scan-reader.js');
              const region = qrScanRegion(video, target);
              if (!region) return { region, video: [video.videoWidth, video.videoHeight, video.readyState],
                view: video.getBoundingClientRect().toJSON(), aim: target.getBoundingClientRect().toJSON() };
              const canvas = document.createElement('canvas'); canvas.width = canvas.height = region.size;
              const context = canvas.getContext('2d'); context.drawImage(video, region.x, region.y, region.size, region.size, 0, 0, region.size, region.size);
              const { readQrCode } = await import('/js/ui/qr-reader.js');
              return { calls: qrTest.calls, paints: qrTest.paints, frameAt: qrTest.frameAt, foundAt: qrTest.foundAt,
                video: [video.videoWidth, video.videoHeight, video.readyState], region, image: canvas.toDataURL(),
                decoded: readQrCode(context.getImageData(0, 0, region.size, region.size)) };
            }""")
            image = diagnostics.pop('image', None)
            if image:
                (arguments.out / 'decoded-region.png').write_bytes(base64.b64decode(image.split(',', 1)[1]))
            print('scanner debug:', diagnostics, flush=True)
            page.screenshot(path=str(arguments.out / 'failure.png'))
            raise
        result = page.evaluate('scanResult')
        assert result and result['text'] == fixture['text'], 'camera decoded a different payload'
        timing = page.evaluate('({decodeMs: qrTest.foundAt - qrTest.frameAt, frameAt: qrTest.frameAt, foundAt: qrTest.foundAt})')
        assert timing['frameAt'] > 0 and 0 <= timing['decodeMs'] <= 1000, timing
        assert page.evaluate('qrTest.calls.length') == 2, 'scanner did not request its own capture'
        constraints = page.evaluate('qrTest.calls[1]')
        assert constraints['audio'] is False and constraints['video']['width']['ideal'] >= 1920, constraints
        assert constraints['video']['height']['ideal'] >= 1080 and constraints['video']['facingMode']['ideal'] == 'environment', constraints
        assert 'deviceId' not in constraints['video'], 'scanner reused selected bird camera'
        assert page.evaluate('qrTest.vibrations.length') == 1, 'no found feedback'
        assert page.evaluate('qrTest.pausedDuringRead && activity.watching'), 'watching did not pause/resume around scan'
        assert_cleanup(page)
        report['decode'] = timing
        print(f"ok camera decode {timing['decodeMs']:.1f} ms; independent bird stream unchanged", flush=True)
    finally:
        context.close()

    for cancel in ('button', 'escape', 'pagehide', 'hidden', 'pending-permission', 'stalled-constraints'):
        context, page = context_page(started, arguments, address)
        try:
            if cancel == 'pending-permission':
                page.evaluate('qrTest.hold = true')
            if cancel == 'stalled-constraints':
                page.evaluate("qrTest.mode = 'stalled-constraints'")
            begin(page, accept=False)
            page.wait_for_function('qrTest.streams.length === 2')
            if cancel in ('button', 'pending-permission', 'stalled-constraints'):
                page.click('#qr-scanner-cancel')
            elif cancel == 'escape':
                page.keyboard.press('Escape')
            elif cancel == 'pagehide':
                page.evaluate("dispatchEvent(new Event('pagehide'))")
            else:
                page.evaluate("Object.defineProperty(document, 'hidden', { configurable: true, value: true }); document.dispatchEvent(new Event('visibilitychange'))")
            page.wait_for_function('window.scanResult !== undefined', timeout=5000)
            assert page.evaluate('scanResult === null'), 'cancel accepted a code'
            if cancel == 'pending-permission':
                page.evaluate('qrTest.hold = false; qrTest.releases.splice(0).forEach(release => release())')
                page.wait_for_function("() => qrTest.tracks[1].track.readyState === 'ended'")
            assert_cleanup(page)
            report['cancel'].append(cancel)
            print('ok cancel ' + cancel + '; scanner stopped and bird stream unchanged', flush=True)
        finally:
            context.close()


def check_restoration(started, arguments, address, report):
    for mode in ('controls', 'mutated-settings', 'ended-bird'):
        context, page = context_page(started, arguments, address)
        try:
            page.evaluate('(mode) => { qrTest.mode = mode; }', mode)
            begin(page, accept=False)
            page.wait_for_function('qrTest.streams.length === 2')
            page.click('#qr-scanner-cancel')
            page.wait_for_function('window.scanResult !== undefined', timeout=5000)
            assert page.evaluate('scanResult === null && activity.watching'), 'watching failed to resume'
            assert page.evaluate("qrTest.tracks[1].track.readyState === 'ended'"), 'scanner leaked during restore'
            assert page.evaluate("JSON.stringify(feederZone.zone) === birdBefore.zone && JSON.stringify(feederZone.zones) === birdBefore.zones"), 'restore changed feeder crop'
            if mode == 'controls':
                applied = page.evaluate('qrTest.tracks[1].applied')
                assert applied == [{'advanced': [{'focusMode': 'continuous'}, {'zoom': 1}]}], applied
                assert_cleanup(page)
            elif mode == 'mutated-settings':
                assert page.evaluate('birdCamera.cameraStream === birdBefore.stream && birdCamera.cameraTrack() === birdBefore.track'), 'changed settings replaced live bird capture'
                assert page.evaluate('JSON.stringify(birdCamera.cameraTrack().getSettings()) === birdBefore.settings'), 'bird settings not restored'
                assert page.evaluate('qrTest.tracks[0].applied.length > 0 && qrTest.tracks[0].stops === 0'), 'bird restore did not apply without stopping'
                assert page.evaluate('JSON.stringify(birdCamera.cameraTrack().getConstraints()) === birdBefore.constraints'), 'bird constraints not restored'
            else:
                assert page.evaluate('qrTest.calls.length === 3 && birdCamera.cameraTrack() === qrTest.tracks[2].track'), 'OS-ended capture did not reopen'
                assert page.evaluate("birdCamera.cameraTrack().readyState === 'live'"), 'restored bird track not live'
                assert page.evaluate('JSON.stringify(qrTest.calls[2]) === JSON.stringify(qrTest.calls[0])'), 'reopen selected different camera constraints'
                assert page.evaluate('JSON.stringify(birdCamera.cameraTrack().getSettings()) === birdBefore.settings'), 'reopened bird settings differ'
            report['restore'].append(mode)
            print('ok restore ' + mode + '; watching and feeder crop preserved', flush=True)
        finally:
            context.close()


def check_fit(started, arguments, address, report):
    for language in ('es', 'en'):
        for theme in ('light', 'dark'):
            for width, height in SIZES:
                context, page = context_page(started, arguments, address, width, height, language)
                try:
                    page.evaluate('(theme) => { document.documentElement.dataset.theme = theme; qrTest.hold = true; }', theme)
                    begin(page, accept=False)
                    page.wait_for_function('qrTest.streams.length === 2')
                    page.evaluate("""async () => {
                      const image = new Image(); image.src = '/__qrfixture__/qr.png'; await image.decode();
                      document.getElementById('qr-scanner-video').poster = image.src;
                      await document.fonts.ready;
                      await new Promise(requestAnimationFrame); await new Promise(requestAnimationFrame);
                    }""")
                    page.wait_for_timeout(80)
                    geometry = page.evaluate(GEOMETRY)
                    fit = page.evaluate(FIT_PROBE)
                    # The underlying real page is inert behind the modal.
                    assert not geometry['problems'] and not fit, {'geometry': geometry, 'fit': fit}
                    shot = arguments.out / f'{arguments.browser}-{theme}-{language}-{width}x{height}.png'
                    screenshot = page.screenshot(path=str(shot))
                    paint = page.evaluate(PAINT_PROBE, {'image': 'data:image/png;base64,' + base64.b64encode(screenshot).decode(), 'geometry': geometry})
                    assert paint['border'] and paint['textPixels'] > 20, {'paint': paint, 'screenshot': str(shot)}
                    report['fit'].append({'language': language, 'theme': theme, 'size': [width, height],
                                          'screenshot': str(shot), 'geometry': geometry, 'paint': paint})
                    page.click('#qr-scanner-cancel')
                    page.wait_for_function('window.scanResult !== undefined')
                    page.evaluate('qrTest.hold = false; qrTest.releases.splice(0).forEach(release => release())')
                    assert_cleanup(page)
                    print(f'ok fit {language} {theme} {width}x{height}', flush=True)
                finally:
                    context.close()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--app', required=True, type=pathlib.Path)
    parser.add_argument('--browser', choices=('chrome', 'webkit'), required=True)
    parser.add_argument('--out', required=True, type=pathlib.Path)
    parser.add_argument('--fit', action='store_true')
    parser.add_argument('--fit-only', action='store_true')
    parser.add_argument('--webkit-executable', default=os.environ.get('PLAYWRIGHT_WEBKIT_EXECUTABLE'))
    arguments = parser.parse_args()
    arguments.app = arguments.app.resolve()
    arguments.out = arguments.out.resolve()
    arguments.out.mkdir(parents=True, exist_ok=True)
    report = {'browser': arguments.browser, 'cancel': [], 'restore': [], 'fit': [], 'errors': [],
              'transport': 'native Y4M fake camera' if arguments.browser == 'chrome' else 'predecoded QR-video frame/canvas adapter (Linux WebKit draw/capture limitation; native VP8 playback probed separately)',
              'themes': 'The phone app has light/dark themes. Named Calma/Vidrio themes belong to the computer viewer.'}
    try:
        with tempfile.TemporaryDirectory(prefix='qr_camera_') as temporary:
            fixture_folder = pathlib.Path(temporary)
            fixture = make_fixture(fixture_folder, side=260)
            with site(arguments.app, fixture_folder) as address, sync_playwright() as playwright:
                if arguments.browser == 'webkit' and arguments.webkit_executable:
                    wait_for_memory()
                    started = playwright.webkit.launch(headless=True, executable_path=arguments.webkit_executable)
                    try:
                        if not arguments.fit_only:
                            check_lifecycle(started, arguments, address, fixture, report)
                            check_restoration(started, arguments, address, report)
                        if arguments.fit or arguments.fit_only:
                            check_fit(started, arguments, address, report)
                    finally:
                        started.close()
                else:
                    camera_arguments = ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream',
                                        '--use-file-for-fake-video-capture=' + str(fixture['camera'])]
                    with guarded_browser(playwright, arguments.browser, camera_arguments) as started:
                        if not arguments.fit_only:
                            check_lifecycle(started, arguments, address, fixture, report)
                            check_restoration(started, arguments, address, report)
                        if arguments.fit or arguments.fit_only:
                            check_fit(started, arguments, address, report)
    except Exception as error:
        traceback.print_exc()
        report['errors'].append(repr(error))
        print('FAIL ' + repr(error), flush=True)
    (arguments.out / 'report.json').write_text(json.dumps(report, indent=2) + '\n')
    print('RESULT: ' + ('FAIL' if report['errors'] else 'PASS'), flush=True)
    return int(bool(report['errors']))


if __name__ == '__main__':
    sys.exit(main())
