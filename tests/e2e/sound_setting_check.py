"""Optional sound consent, run lifetime, recorded audio tracks and person-only muting.

usage: sound_setting_check.py --url <the app>
Chrome supplies fake camera and microphone devices. Finder answers get controlled bird, person and pet boxes;
the app owns the microphone, audio graph, privacy guard, recorders and stored files.
"""
import argparse
import hashlib
import subprocess
import sys
import time
from array import array
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit

from playwright.sync_api import sync_playwright

INITIALIZE = r"""
localStorage.setItem('pajaritos-tour', '1');
localStorage.setItem('pajaritos-install-dismissed', '1');
if (!localStorage.getItem('pajaritos-settings')) localStorage.setItem('pajaritos-settings', JSON.stringify({
  startDelaySeconds: '0', postrollSeconds: '2', finderId: 'basic', nameSpecies: false, autoSave: false,
  fullScreenWhileWatching: false, language: 'es'
}));
window.__bird = false;
window.__injectBox = null;
window.__denyAudio = false;
window.__mediaCalls = [];
window.__microphones = [];
window.__audioContexts = [];
window.__soundGains = [];
window.__gainAtFirstLook = new WeakMap();
window.__seenBoxes = [];
const getUserMedia = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
navigator.mediaDevices.getUserMedia = async constraints => {
  window.__mediaCalls.push(constraints);
  if (constraints.audio && window.__denyAudio) throw new DOMException('denied by test', 'NotAllowedError');
  const stream = await getUserMedia(constraints);
  if (constraints.audio) window.__microphones.push(stream);
  return stream;
};
const NativeAudioContext = window.AudioContext;
window.AudioContext = class extends NativeAudioContext {
  constructor(...parameters) { super(...parameters); window.__audioContexts.push(this); }
  createGain() {
    const gain = super.createGain();
    window.__soundGains.push(gain);
    return gain;
  }
};
const NativeWorker = window.Worker;
window.Worker = function(url, options) {
  const worker = new NativeWorker(url, options);
  if (!/finder-worker/.test(String(url))) return worker;
  const sizes = new Map(), sendMessage = worker.postMessage.bind(worker);
  worker.postMessage = (message, transferables) => {
    if (message.type === 'detect') sizes.set(message.id, [message.width, message.height]);
    return transferables ? sendMessage(message, transferables) : sendMessage(message);
  };
  worker.addEventListener('message', event => {
    const answer = event.data;
    if (!answer || !answer.boxes) return;
    const gain = window.__soundGains.at(-1);
    if (gain && !window.__gainAtFirstLook.has(gain)) window.__gainAtFirstLook.set(gain, gain.gain.value);
    const [width, height] = sizes.get(answer.id) || [640, 480];
    sizes.delete(answer.id);
    answer.boxes.length = 0;
    const jitter = Math.sin(performance.now() / 700) * 0.02;
    if (window.__bird) answer.boxes.push({class: 'bird', score: 0.98,
      bbox: [(0.2 + jitter) * width, 0.4 * height, 0.12 * width, 0.15 * height]});
    const blocker = window.__injectBox;
    if (blocker) {
      answer.boxes.push({class: blocker, score: 0.98,
        bbox: [(0.72 + jitter) * width, 0.1 * height, 0.2 * width, 0.7 * height]});
      window.__seenBoxes.push(blocker);
    }
  }, true);
  return worker;
};
window.Worker.prototype = NativeWorker.prototype;
"""

SOUND_GAIN = "() => window.__soundGains.at(-1).gain.value"
AUDIO_COUNT = "() => window.__mediaCalls.filter(call => call.audio).length"
VISIT_COUNT = "() => window.__videos.clips().length"
PROBE_LAST_FILE = r"""async () => {
  const database = await new Promise((resolve, reject) => {
    const request = indexedDB.open('pajaritos');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  const visits = await new Promise(resolve => {
    const request = database.transaction('clips').objectStore('clips').getAll();
    request.onsuccess = () => resolve(request.result);
  });
  database.close();
  const visit = visits.sort((left, right) => left.id - right.id).at(-1);
  if (!visit?.blob) throw new Error('no stored video');
  const video = document.createElement('video');
  const address = URL.createObjectURL(visit.blob);
  video.muted = true;
  video.playsInline = true;
  video.src = address;
  document.body.append(video);
  try {
    await video.play();
    const stream = video.captureStream();
    await new Promise(resolve => setTimeout(resolve, 300));
    const count = stream.getAudioTracks().length;
    stream.getTracks().forEach(track => track.stop());
    const digest = await crypto.subtle.digest('SHA-256', await visit.blob.arrayBuffer());
    const checksum = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
    return {id: visit.id, count, recorded: visit.audioTracks, bytes: visit.blob.size, checksum};
  } finally {
    video.pause(); video.remove(); URL.revokeObjectURL(address);
  }
}"""


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--url', required=True)
    arguments = parser.parse_args()
    address = urlsplit(arguments.url)
    query = dict(parse_qsl(address.query))
    query['diag'] = '1'
    url = urlunsplit(address._replace(query=urlencode(query)))
    failures = []

    def check(label, passed, details=''):
        print(f"{'PASS' if passed else 'FAIL'} {label} {details}", flush=True)
        if not passed:
            failures.append(label)

    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(headless=True, channel='chrome', args=[
            '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream',
            '--autoplay-policy=no-user-gesture-required',
        ])
        context = browser.new_context(viewport={'width': 393, 'height': 852},
                                      permissions=['camera', 'microphone'], service_workers='block')
        context.add_init_script(INITIALIZE)
        page = context.new_page()
        errors, lines, uploaded_videos = [], [], {}
        page.on('pageerror', lambda error: errors.append(str(error)))

        def answer(route):
            if '/_diag' in route.request.url and route.request.post_data:
                lines.append(route.request.post_data)
            if urlsplit(route.request.url).path.endswith('/_video') and route.request.post_data_buffer:
                data = route.request.post_data_buffer
                uploaded_videos[hashlib.sha256(data).hexdigest()] = data
            route.fulfill(status=200, content_type='application/json', body='{}')

        page.route('**/_*', answer)

        def wait_line(text, since=0, timeout=60):
            deadline = time.monotonic() + timeout
            while time.monotonic() < deadline:
                if any(text in line for line in lines[since:]):
                    return True
                page.wait_for_timeout(100)
            return False

        def settings():
            page.click('#tab-settings')
            page.click('#settings-tab-camera')

        def start():
            before = len(lines)
            page.click('#tab-watch')
            page.click('#watch-toggle')
            assert wait_line('STARTS watching', before), 'watching did not start'
            return before

        def stop():
            page.click('#tab-watch')
            page.click('#watch-toggle')
            page.wait_for_function("() => !document.getElementById('watch-toggle').classList.contains('is-on')")

        def record_visit():
            count, before = page.evaluate(VISIT_COUNT), len(lines)
            page.evaluate('window.__bird = true')
            assert wait_line('video starts', before), 'visit did not start'
            page.wait_for_timeout(3500)
            stop()
            page.evaluate('window.__bird = false')
            page.wait_for_function('(count) => window.__videos.clips().length > count', arg=count, timeout=30000)
            # The in-memory visit appears just before its IndexedDB transaction completes.
            page.wait_for_timeout(500)
            return page.evaluate(PROBE_LAST_FILE)

        try:
            page.goto(url, wait_until='load')
            page.wait_for_function('() => !!window.__videos')
            settings()
            check('sound defaults off without a microphone request',
                  not page.is_checked('#setting-record-sound') and page.evaluate(AUDIO_COUNT) == 0)
            page.wait_for_selector('.finder-option[data-id="lightweight"]')
            download = page.locator('.finder-option[data-id="lightweight"] [data-action=download]')
            if download.count():
                download.click()
            page.wait_for_selector('.finder-option[data-id="lightweight"] [data-action=delete]', timeout=300000)
            page.click('.finder-option[data-id="lightweight"] input')
            start()
            silent = record_visit()
            check('off records a stored video with no audio and never opens the microphone',
                  silent['count'] == 0 and silent['recorded'] == 0 and page.evaluate(AUDIO_COUNT) == 0, silent)

            page.click('#watch-sound-toggle')
            page.wait_for_selector('#sound-dialog.is-on')
            warning_matches = page.evaluate("""async () => {
              const messages = (await import('./locales/es.js')).default;
              return document.getElementById('sound-warning').textContent === messages['settings.soundWarning'];
            }""")
            check('enabling first shows the warning without requesting audio', warning_matches and page.evaluate(AUDIO_COUNT) == 0)
            page.click('#sound-cancel')
            check('cancel keeps sound off', not page.is_checked('#setting-record-sound') and page.evaluate(AUDIO_COUNT) == 0)
            page.evaluate('window.__denyAudio = true')
            page.click('#watch-sound-toggle')
            page.click('#sound-enable')
            page.wait_for_selector('#sound-dialog.is-on', state='hidden')
            page.wait_for_function("() => !document.getElementById('setting-record-sound').disabled")
            check('denied permission keeps sound off and explains where to allow it',
                  not page.is_checked('#setting-record-sound') and
                  page.get_attribute('#watch-sound-toggle', 'aria-pressed') == 'false' and
                  page.get_attribute('#watch-sound-toggle', 'aria-describedby') == 'watch-sound-notice' and
                  page.evaluate("""async () => {
                    const messages = (await import('./locales/es.js')).default;
                    return ['record-sound-notice', 'watch-sound-notice'].every(id =>
                      document.getElementById(id).textContent === messages['settings.soundPermissionDenied']);
                  }"""))
            page.evaluate('window.__denyAudio = false')
            calls = page.evaluate(AUDIO_COUNT)
            settings()
            page.click('#setting-record-sound')
            page.click('#sound-enable')
            page.wait_for_function("() => document.getElementById('setting-record-sound').checked")
            check('confirmation asks once and stops the permission probe tracks',
                  page.evaluate(AUDIO_COUNT) == calls + 1 and page.evaluate("() => window.__microphones.every(stream => stream.getTracks().every(track => track.readyState === 'ended'))"))
            check('the saved Settings choice turns on the watch button',
                  page.evaluate("JSON.parse(localStorage.getItem('pajaritos-settings')).recordSound === true") and
                  page.get_attribute('#watch-sound-toggle', 'aria-pressed') == 'true')

            calls = page.evaluate(AUDIO_COUNT)
            before = start()
            check('a run opens the microphone once and starts muted',
                  page.evaluate(AUDIO_COUNT) == calls + 1 and wait_line('sound: muted (a person may be near)', before))
            check('a clear whole-frame look turns sound on',
                  wait_line('sound: on', before) and page.evaluate(SOUND_GAIN) == 1 and
                  page.evaluate('() => window.__gainAtFirstLook.get(window.__soundGains.at(-1))') == 0)
            audible = record_visit()
            check('on records one real audio track in the stored file', audible['count'] == 1 and audible['recorded'] == 1, audible)
            uploaded_video = uploaded_videos.get(audible['checksum'])
            check('Multivista receives the stored file with sound', uploaded_video is not None)
            if uploaded_video:
                codec = subprocess.run(['ffprobe', '-v', 'error', '-select_streams', 'a',
                                        '-show_entries', 'stream=codec_name', '-of', 'csv=p=0', '-i', 'pipe:0'],
                                       input=uploaded_video, capture_output=True, check=True).stdout.strip()
                samples = subprocess.run(['ffmpeg', '-v', 'error', '-i', 'pipe:0', '-map', '0:a:0',
                                          '-ac', '1', '-f', 's16le', 'pipe:1'],
                                         input=uploaded_video, capture_output=True, check=True).stdout
                check('the uploaded file contains an audible signal',
                      max(map(abs, array('h', samples)), default=0) > 100, codec.decode())
                if page.evaluate("MediaRecorder.isTypeSupported('video/mp4;codecs=avc1.420034,mp4a.40.2')"):
                    check('Chrome records AAC when supported', codec == b'aac', codec.decode())
            check('stopping closes microphone tracks and audio contexts', page.evaluate("""() =>
              window.__microphones.every(stream => stream.getTracks().every(track => track.readyState === 'ended')) &&
              window.__audioContexts.every(context => context.state === 'closed')"""))
            check('stored visit log includes audio track count', any('audio tracks 1' in line for line in lines))

            # Controls use the stored video's audio track and begin with sound enabled.
            page.evaluate("""async id => {
              const { openVisitDialog } = await import('./js/screens/visit-dialog.js');
              openVisitDialog(window.__videos.clips().find(visit => visit.id === id));
            }""", audible['id'])
            page.set_viewport_size({'width': 320, 'height': 568})
            page.wait_for_selector('#visit-sound', state='visible')
            check('the speaker button fits at 320 pixels and has a 44 pixel touch target',
                  page.locator('#visit-sound').evaluate('''button => {
                    const box = button.getBoundingClientRect();
                    return box.left >= 0 && box.right <= innerWidth && box.width >= 44 && box.height >= 44;
                  }'''))
            page.set_viewport_size({'width': 393, 'height': 852})
            check('the player opens with sound on', page.get_attribute('#visit-sound', 'aria-pressed') == 'true')
            page.click('#visit-sound')
            check('speaker button mutes the video', page.get_attribute('#visit-sound', 'aria-pressed') == 'false' and page.evaluate("document.getElementById('visit-video').muted"))
            page.click('#visit-close')

            before = start()
            assert wait_line('sound: on', before)
            before = len(lines)
            page.evaluate("window.__injectBox = 'dog'")
            page.wait_for_function("() => window.__seenBoxes.includes('dog')", timeout=30000)
            page.wait_for_timeout(3000)
            check('a detected pet does not mute', page.evaluate(SOUND_GAIN) == 1 and
                  not any('sound: muted' in line for line in lines[before:]))
            page.evaluate('window.__injectBox = null')
            page.wait_for_timeout(4000)
            before = len(lines)
            page.evaluate("window.__injectBox = 'person'")
            check('a detected person sets gain to zero',
                  wait_line('sound: muted (a person may be near)', before) and page.evaluate(SOUND_GAIN) == 0)
            page.wait_for_timeout(4000)
            check('a person still in view keeps gain at zero',
                  page.evaluate(SOUND_GAIN) == 0 and not any('sound: on' in line for line in lines[before:]))
            page.evaluate('window.__injectBox = null')
            check('sound resumes after the person hold', wait_line('sound: on', before) and page.evaluate(SOUND_GAIN) == 1)

            # A mid-run change is saved for the next Start, without replacing its audio graph.
            page.click('#watch-sound-toggle')
            calls = page.evaluate(AUDIO_COUNT)
            check('turning sound off during a run keeps its microphone alive',
                  not page.is_checked('#setting-record-sound') and
                  page.evaluate("() => window.__microphones.at(-1).getAudioTracks()[0].readyState === 'live'"))
            page.click('#watch-sound-toggle')
            check('turning sound back on reuses the active microphone permission',
                  page.is_checked('#setting-record-sound') and page.evaluate(AUDIO_COUNT) == calls)
            page.click('#watch-sound-toggle')
            stop()
            start()
            check('the next run with sound off never opens the microphone', page.evaluate(AUDIO_COUNT) == calls)
            stop()
            check('the live camera stream contains no audio', page.evaluate("document.getElementById('camera-video').srcObject.getAudioTracks().length === 0"))
            check('all camera requests are video-only', page.evaluate("() => window.__mediaCalls.filter(call => call.video).every(call => call.audio === false)"))
            page.click('#watch-sound-toggle')
            page.wait_for_function("() => document.getElementById('setting-record-sound').checked")
            check('enabling sound again requests permission without repeating the warning',
                  page.evaluate(AUDIO_COUNT) == calls + 1 and not page.is_visible('#sound-dialog'))
            page.evaluate('window.__denyAudio = true')
            before = start()
            fallback = record_visit()
            check('a revoked microphone permission records without sound',
                  fallback['count'] == 0 and wait_line('sound: the microphone is not allowed; recording without sound', before) and
                  not page.is_checked('#setting-record-sound') and
                  page.get_attribute('#watch-sound-toggle', 'aria-describedby') == 'watch-sound-notice', fallback)
            check('no page errors', not errors, errors[:3])
        except Exception as error:
            check('sound scenario completed', False, str(error))
        finally:
            browser.close()
    print(f"RESULT: {'FAIL' if failures else 'PASS'}", flush=True)
    return 1 if failures else 0


if __name__ == '__main__':
    sys.exit(main())
