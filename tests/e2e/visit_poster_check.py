"""A paired phone finishes a synthetic visit with the default settings, then loses its first video request.

Use the real recording finalizer, IndexedDB, HTTPS engine and viewer. No camera or detector is needed.
The video cannot reach the engine until Home has painted the reviewed poster and the retry has run.
"""
import argparse
import base64
import pathlib
import sys
import urllib.parse

from playwright.sync_api import sync_playwright

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1] / "lib"))
from direct_site import serve_app
from direct_upload_recovery_check import media_fixture, records
from guarded_browser import browser
from resilience_engine import DesktopEngine


PAIR = """async invitation => {
  document.documentElement.dataset.started = '1';
  const env = await import('/js/core/env.js');
  env.initPrivateHost();
  env.initMultivistaMode();
  const device = await import('/js/core/device.js');
  device.initDevicePlatform();
  device.initMobilePlatform();
  (await import('/js/core/timing.js')).initPageYield();
  (await import('/js/i18n/i18n.js')).initLanguage();
  const protocol = await import('/js/protocol/multivista.js');
  protocol.initDeviceName();
  const request = await fetch('_pairing/request', {
    method: 'POST', headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({invitation, name: protocol.deviceName})
  });
  return (await request.json()).request;
}"""

PREPARE = """async ({request, media}) => {
  const protocol = await import('/js/protocol/multivista.js');
  const approval = await fetch('_pairing/request?id=' + encodeURIComponent(request));
  const {token} = await approval.json();
  if (!token) throw Error('Phone was not paired');
  protocol.storePairingToken(token);
  const db = await import('/js/storage/database.js');
  const store = await import('/js/storage/visit-store.js');
  store.initVisitsLoadPromise();
  await db.openDatabase();
  store.resolveVisitsLoad();
  const uploads = await import('/js/multivista/uploads.js');
  await uploads.loadUploadedIds();
  const {readEngineReply} = await import('/js/protocol/engine-wire.js');
  window.inventory = async () => readEngineReply(await protocol.multivistaFetch(
    '_inventory?deviceName=' + encodeURIComponent(protocol.deviceName), {cache:'no-store'}));
  window.acknowledged = async id => (await db.kvGet(db.UPLOADED_IDS_KEY))?.ids.includes(id) || false;
  window.reconcile = uploads.uploadMissingVisits;
  const {storeRecording} = await import('/js/recording/finish-recording.js');
  const {beginPrivacyLook} = await import('/js/recording/privacy-review.js');
  const {thumbnailOf} = await import('/js/photos/visit-photos.js');
  const canvas = document.createElement('canvas');
  canvas.width = 640;
  canvas.height = 360;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#d19738';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  const photo = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg'));
  const thumb = thumbnailOf(canvas);
  const movie = new Blob([Uint8Array.from(atob(media), ch => ch.charCodeAt(0))], {type:'video/mp4'});
  window.stopVisit = async () => {
    const ended = Date.now();
    const clip = {started:ended-1000, ended, bytes:movie.size, audioTracks:0, chunks:[movie],
      photo, thumb, fps:5, extras:[], closed:true};
    const look = beginPrivacyLook([clip]);
    const stored = storeRecording({clip, mimeType:movie.type});
    look.finish({verified:true, fullFrame:true});
    const result = await stored;
    if (result !== 'stored') throw Error('Visit storage failed: ' + result);
    return {ended, id:String(clip.started)};
  };
}"""

# Report the first frame with a decoded full image. A cached thumbnail or skeleton does not count.
VISIBLE = """early => {
  const hero = document.querySelector('#heroPhoto');
  const img = hero?.querySelector('img:not(.photo-preview)');
  const cards = document.querySelectorAll('#todaysBest .best-visit');
  if (!img?.complete || !img.naturalWidth || hero.classList.contains('is-loading') ||
      cards.length !== 1 || cards[0].dataset.visit !== hero.dataset.visit ||
      !hero.dataset.photo || hero.dataset.photo.endsWith('.arrival.jpg') !== early ||
      !img.currentSrc.endsWith('/' + encodeURIComponent(hero.dataset.photo))) return false;
  const box = img.getBoundingClientRect();
  if (box.width <= 0 || box.height <= 0 || box.bottom <= 0 || box.top >= innerHeight ||
      getComputedStyle(img).visibility !== 'visible' || +getComputedStyle(img).opacity === 0) return false;
  return {at:Date.now(), name:hero.dataset.visit, photo:hero.dataset.photo};
}"""


def check(started, engine, media):
    phone = started.new_page(ignore_https_errors=True, service_workers="block")
    viewer = started.new_page(ignore_https_errors=True, service_workers="block")
    viewer.add_init_script("localStorage.setItem('viewer-welcome-seen', '1')")
    errors, transfers, held = [], [], []
    for page in (viewer, phone):
        page.on("pageerror", lambda error: errors.append(str(error)))

    def hold_first_video(route):
        if not held:
            held.append(route)
        else:
            route.continue_()

    def track(request):
        path = urllib.parse.urlsplit(request.url).path
        if path in ("/_poster", "/_photo", "/_video", "/_video_part"):
            transfers.append(path)

    # Keep the complete app DOM but supply an approved synthetic recording instead of starting the camera.
    phone.route("**/js/main.js*", lambda route: route.fulfill(content_type="text/javascript", body=""))
    phone.route("**/_video?*", hold_first_video)
    phone.on("request", track)
    phone.goto(engine.phone_url + "index.html?diag", wait_until="domcontentloaded")
    invitation = engine.local("POST", "/_app/invitation")
    request = phone.evaluate(PAIR, invitation["invitation"])
    engine.local("POST", "/_app/join-requests/approve?id=" + urllib.parse.quote(request))
    phone.evaluate(PREPARE, {"request": request, "media": base64.b64encode(media).decode()})
    viewer.bring_to_front()
    viewer.goto(engine.viewer_url, wait_until="domcontentloaded")
    viewer.locator("#homeHead:not(.is-loading)").wait_for()
    assert not viewer.locator("#heroPhoto img").count()
    # Either local storage or the viewer can finish first. Measure Home independently of the video request.
    viewer.evaluate("""() => {
      const visible = """ + VISIBLE + """;
      function checkFrame() {
        window.firstPoster = visible(true);
        if (!window.firstPoster) requestAnimationFrame(checkFrame);
      }
      requestAnimationFrame(checkFrame);
    }""")
    with phone.expect_request("**/_video?*"):
        visit = phone.evaluate("stopVisit()")
    visit_id = visit["id"]
    early = viewer.wait_for_function("window.firstPoster", timeout=20000).json_value()
    assert held and transfers == ["/_poster", "/_photo", "/_video"], transfers
    assert not phone.evaluate("id => acknowledged(id)", visit_id)
    inventory = phone.evaluate("inventory()")
    assert not inventory["ids"] and inventory["requestedIds"] == [visit_id], inventory
    pending = records(engine.data, visit_id)
    assert len(pending) == 1, pending
    path, record = pending[0]
    assert record["awaitingVideo"] and not record.get("orig") and record["ave"]
    assert early["photo"] == record["poster"] and early["name"] == record["f"], early
    elapsed = early["at"] - visit["ended"]
    assert elapsed >= 0
    print(f"Visit end to visible poster {elapsed} ms with the video held", flush=True)

    # The production retry must use inventory. There is no manual resend or viewer refresh.
    phone.bring_to_front()
    held[0].abort()
    phone.wait_for_function("id => acknowledged(id)", arg=visit_id, timeout=30000)
    viewer.bring_to_front()
    ready = viewer.wait_for_function(VISIBLE, arg=False, timeout=45000).json_value()
    assert ready["name"] == early["name"] and ready["photo"] != early["photo"], ready
    completed = phone.evaluate("inventory()")
    assert completed["ids"] == [visit_id] and not completed["requestedIds"], completed
    phone.evaluate("reconcile()")
    assert transfers.count("/_video") == 2 and transfers.count("/_poster") == 1, transfers
    assert "/_video_part" not in transfers
    final = records(engine.data, visit_id)
    assert len(final) == 1 and final[0][0] == path, final
    record = final[0][1]
    assert record["estado"] == "listo" and not record.get("awaitingVideo"), record
    assert (path.parent / record["f"]).stat().st_size > 0
    assert not list(path.parent.glob("*.part")) and not errors, errors
    print("One retained visit, one retry, one completed video and a decoded replacement poster", flush=True)


def run(args):
    args.work.mkdir(parents=True, exist_ok=True)
    media = media_fixture(args.work)
    files, site = serve_app(args.app)
    engine = None
    try:
        engine = DesktopEngine(args.engine, args.app, args.work / "engine", site)
        with sync_playwright() as playwright, browser(playwright, args.browser) as started:
            check(started, engine, media)
    finally:
        if engine:
            engine.stop()
        files.shutdown()
    print("RESULT: PASS")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--browser", required=True, choices=("chrome", "webkit"))
    parser.add_argument("--engine", required=True)
    parser.add_argument("--app", required=True, type=pathlib.Path)
    parser.add_argument("--work", required=True, type=pathlib.Path)
    run(parser.parse_args())
