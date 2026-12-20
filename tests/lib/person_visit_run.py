"""Privacy around a visit: a person (or a pet) before, during or right at the end of a bird's visit.

tests/e2e/person_privacy_check.py runs this once per case and judges its SUMMARY line.

The fake camera shows the yard (--photo, its sparrow covered) with a zone marked around the feeder spot. A person
(a part of a real frame given with --person, pasted on the right of the yard, outside the zone and its band) shows up
for --person-ms. The kept videos must not show the person: every 0.25 s of each kept video is compared with the empty
yard where the person was. Prints per run: visits kept, frames with the person in them (must be 0), whether a visit has
the bird, and the app's own lines about people. The person frame is private: keep it out of the repository and delete
it after.
--mode before (review finding #1): the person walks in, leaves, and --gap-ms later the sparrow lands for --bird-ms.
   Standby recorders run the whole time: the seconds before the bird must not hold the person.
--mode during: no person before; the sparrow lands for --bird-ms and the person walks in --after-ms after «video
   starts» (with the basic finder the recording threshold is 30 %: COCO-SSD sees this sparrow at ~30-40 %): the visit
   must be thrown away. Also prints how long after the person showed the app said so («NOT recording: person»).
--mode end (since v88): the sparrow lands for --bird-ms and leaves; the person walks in --after-ms after it left (a
   random extra of 0..--after-random-ms per run), around the moment the visit ends by itself after the «post» wait (4 s
   here). A visit that ends between the person's arrival and the first look that sees them would keep them in its last
   second; with Ajustes › «Revisar privacidad al terminar cada visita (prueba)» (--check-at-end) it must be thrown away.
   --right-at-end instead: the person walks in right after the app takes the frame of the whole-picture look of the
   first cycle that starts 4 s (the «post» wait) after the app last said «keeps recording» (a bird, or its trail): the
   cycle that ends the visit, so the visit ends ~one look after the person walked in, before any look could see them
   (the worst case). (A cycle may still find a faint trail and go on: then a later look sees the person while
   recording.)
--slow-ms MS: every look of the finder answers at least MS ms after it was asked (a slow phone, whose basic looks take
   250-450 ms): the basic finder in its worker (coco-ssd-worker.js), on the page (?diag&basicFinder=page: --on-page) or
   a downloaded one (finder-worker.js).
--kind dog: the finder's «person» boxes come back as «dog» (the pet path of the same guard; with --pets-allowed,
   Ajustes › «No grabar mascotas» is off and the «dog» is allowed in the videos, so its frames are expected there).
--gpu: Chrome on the computer's real GPU (looks of tens of ms: a fast phone). --all-lines: every ?diag line from 8 s
   before the person. --end-wait S: S more seconds before the kept videos are read. «during» waits for the visit to end
   (its «video ends», or «NOT recording: person/pet») before reading them: read while the visit still records, a visit
   that kept the person is not stored yet and would not be counted. SUMMARY says how many runs had a visit.
usage: person_visit_run.py --url URL --photo YARD_JPG --person FRAME [--times 4] [--person-box x,y,w,h] (the person's
       part of that 1280x720 frame) [--mode before|during|end [--right-at-end]] [--finder lightweight|basic]
       [--slow-ms MS] [--on-page] [--check-at-end] [--kind person|dog] [--pets-allowed]
"""
import argparse, base64, json, random, re, time
from playwright.sync_api import sync_playwright

ap = argparse.ArgumentParser()
ap.add_argument("--url", required=True)
ap.add_argument("--photo", required=True, help="the yard with a sparrow")
ap.add_argument("--person", required=True, help="a private frame with a person in it")
ap.add_argument("--person-box", default="690,0,420,440", help="x,y,w,h of the person in that frame")
ap.add_argument("--person-ms", type=int, default=1500)
ap.add_argument("--gap-ms", type=int, default=1000)
ap.add_argument("--bird-ms", type=int, default=4000)
ap.add_argument("--times", type=int, default=4)
ap.add_argument("--seed", type=int, default=1)
ap.add_argument("--mode", choices=["before", "during", "end"], default="before")
ap.add_argument("--after-ms", type=int, default=3000)
ap.add_argument("--after-random-ms", type=int, default=0)
ap.add_argument("--right-at-end", action="store_true")
ap.add_argument("--finder", choices=["lightweight", "basic"], default="lightweight")
ap.add_argument("--slow-ms", type=int, default=0)
ap.add_argument("--on-page", action="store_true")
ap.add_argument("--check-at-end", action="store_true")
ap.add_argument("--kind", choices=["person", "dog"], default="person")
ap.add_argument("--pets-allowed", action="store_true")
ap.add_argument("--all-lines", action="store_true", help="print every ?diag line from 8 s before the person on")
ap.add_argument("--gpu", action="store_true", help="Chrome on the computer's real GPU (fast looks, a fast phone) instead of SwiftShader")
ap.add_argument("--end-wait", type=float, default=0, help="seconds more before the kept videos are read")
a = ap.parse_args()
random.seed(a.seed)
fx, fy, fw, fh = map(int, a.person_box.split(","))
DX, DY = 840, 140  # where the person goes in the 1280x720 yard (the zone is around x 200-500, y 230-460)
yard = base64.b64encode(open(a.photo, "rb").read()).decode()
person = base64.b64encode(open(a.person, "rb").read()).decode()
settings = {"startDelaySeconds": "0", "finderId": "basic", "postrollSeconds": "2" if a.mode == "before" else "4", "minScore": "30" if a.finder == "basic" else "50",
            "zones": {"landscape": {"x": 200 / 1280, "y": 230 / 720, "w": 300 / 1280, "h": 230 / 720}, "portrait": None}}
if a.check_at_end:
    settings["checkAtEnd"] = True
if a.pets_allowed:
    settings["skipPets"] = False
CAM = """
(() => {
  const paint = (g, im, pm, bird, person) => { g.drawImage(im, 0, 0, 1280, 720);
    if (!bird) g.drawImage(im, 430, 295, 120, 100, 290, 295, 120, 100);
    if (person) g.drawImage(pm, %d, %d, %d, %d, %d, %d, %d, %d); };
  window.__paint = paint;
  // WebKit may drop navigator.mediaDevices, and the stand-in with it, while nothing holds it
  window.__heldMediaDevices = navigator.mediaDevices;
  navigator.mediaDevices.getUserMedia = async () => {
    const im = new Image(); im.src = 'data:image/jpeg;base64,%s'; await im.decode();
    const pm = new Image(); pm.src = 'data:image/jpeg;base64,%s'; await pm.decode(); window.__im = im; window.__pm = pm;
    const c = document.createElement('canvas'); c.width = 1280; c.height = 720; const g = c.getContext('2d');
    let k = 0; (function d() { paint(g, im, pm, window.__bird, window.__person); g.fillStyle = 'rgba(0,0,0,0.02)'; g.fillRect(k++ %% 9, 0, 3, 3); requestAnimationFrame(d); })();
    return c.captureStream(15);
  };
  // the finder's answers: held to at least SLOW_MS ms after the look was asked (a slow phone), and with KIND 'dog' its
  // people come back as dogs. The basic finder in its worker ({type: 'detect', id} -> {id, ps}), a downloaded finder
  // in its worker (-> {id, boxes}), and the basic finder on the page (cocoSsd's ObjectDetection.detect).
  const SLOW_MS = %d, KIND = '%s', POST = %d;
  const relabel = xs => KIND === 'person' ? xs : xs.map(p => p.class === 'person' ? {...p, class: KIND} : p);
  // (--right-at-end) when the app last said the visit goes on («keeps recording», «STARTS recording» in its ?diag
  // lines); the person steps in right after the whole-picture frame of a cycle whose first look started 4 s (POST) after that
  window.__lastBird = 0; window.__armed = false; let partLook = 0;
  const birds = xs => xs;
  const f0 = window.fetch;
  window.fetch = function(u, o) {
    if (String(u).includes('_diag') && o && typeof o.body === 'string' && /keeps recording|STARTS recording/.test(o.body)) window.__lastBird = performance.now();
    return f0.apply(this, arguments);
  };
  const di = CanvasRenderingContext2D.prototype.drawImage;
  CanvasRenderingContext2D.prototype.drawImage = function(...q) {
    const r = di.apply(this, q);
    if (q.length === 9 && this.canvas.width === 480 && this.canvas.height === 480) { // the finder's square (Rápido, Liviano)
      const whole = q[3] >= 1270 && q[4] >= 710, now = performance.now();
      if (!whole) partLook = now; // a cycle's first look: a part of the picture
      else if (window.__armed && window.__lastBird && partLook > window.__lastBird + POST + 100) { window.__armed = false; window.__person = true; }
    }
    return r;
  };
  const W0 = window.Worker;
  window.Worker = class extends W0 {
    constructor(u, o) {
      super(u, o); let app = null; const askedAt = new Map(), pm = this.postMessage.bind(this);
      this.postMessage = (m, t) => { if (m && m.id != null) askedAt.set(m.id, performance.now()); return pm(m, t); };
      Object.defineProperty(this, 'onmessage', {configurable: true, get: () => app, set: f => { app = f; }});
      this.addEventListener('message', e => {
        const d = e.data || {}, x = {...d}, isLook = !!(d.ps || d.boxes);
        if (d.ps) x.ps = relabel(birds(d.ps)); if (d.boxes) x.boxes = relabel(birds(d.boxes));
        const t0 = askedAt.get(d.id); askedAt.delete(d.id);
        const wait = isLook && t0 != null ? SLOW_MS - (performance.now() - t0) : 0;
        if (wait > 0) setTimeout(() => app && app.call(this, {data: x}), wait); else if (app) app.call(this, {data: x});
      });
    }
  };
  let coco;
  Object.defineProperty(window, 'cocoSsd', {configurable: true, get: () => coco, set(v) {
    coco = v; let OD;
    Object.defineProperty(v, 'ObjectDetection', {configurable: true, enumerable: true, get: () => OD, set(c) { OD = c;
      const d0 = c.prototype.detect;
      c.prototype.detect = async function(...args) { const t0 = performance.now(); const r = relabel(birds(await d0.apply(this, args)));
        const wait = SLOW_MS - (performance.now() - t0); if (wait > 0) await new Promise(ok => setTimeout(ok, wait)); return r; }; }});
  }});
  localStorage.setItem('pajaritos-tour', '1');
  localStorage.setItem('pajaritos-settings', JSON.stringify(%s));
})();
""" % (fx, fy, fw, fh, DX, DY, fw, fh, yard, person, a.slow_ms, a.kind, int(settings["postrollSeconds"]) * 1000, json.dumps(settings))

ANALYZE = """async ([dx, dy, fw, fh]) => {
  const d = await new Promise(ok => { const r = indexedDB.open('pajaritos', 2); r.onsuccess = () => ok(r.result); });
  const all = await new Promise(ok => { const q = d.transaction('clips').objectStore('clips').getAll(); q.onsuccess = () => ok(q.result); });
  const empty = document.createElement('canvas'); empty.width = 1280; empty.height = 720; window.__paint(empty.getContext('2d'), window.__im, window.__pm, false, false);
  const ref = empty.getContext('2d').getImageData(dx, dy, fw, fh).data, refBird = empty.getContext('2d').getImageData(440, 310, 90, 70).data;
  const out = [];
  for (const c of all.sort((x, y) => x.id - y.id)) {
    const v = document.createElement('video'); v.muted = true; v.src = URL.createObjectURL(c.blob);
    await new Promise(ok => { v.onloadeddata = ok; v.onerror = ok; setTimeout(ok, 5000); });
    const cv = document.createElement('canvas'); cv.width = 1280; cv.height = 720; const g = cv.getContext('2d');
    const md = (a, b) => { let s = 0; for (let i = 0; i < a.length; i += 4) s += Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]); return s / (a.length / 4); };
    const frameAt = t => new Promise(ok => { v.onseeked = () => { g.drawImage(v, 0, 0, 1280, 720);
      ok([md(g.getImageData(dx, dy, fw, fh).data, ref), md(g.getImageData(300, 310, 90, 70).data, refBird)]); }; v.currentTime = t; });
    const durationSeconds = isFinite(v.duration) ? v.duration : c.durationSeconds, withPerson = [], withBird = [];
    for (let t = 0.05; t < Math.min(durationSeconds, 20); t += 0.25) { const [p, a] = await frameAt(t); if (p > 30) withPerson.push(Math.round(t * 100) / 100); if (a > 25) withBird.push(Math.round(t * 100) / 100); }
    out.push({durationSeconds: c.durationSeconds, frames_with_person: withPerson.length, person_at_s: withPerson.slice(0, 6), bird_from_s: withBird[0] ?? null});
  }
  return out;
}"""

person_frames, visits, with_bird, reactions, ends, runs_started = 0, 0, 0, [], [], 0
query = "?diag" + ("&basicFinder=page" if a.on_page else "")
with sync_playwright() as p:
    for run in range(a.times):
        b = p.chromium.launch(headless=True, channel="chrome", args=["--use-angle=gl-egl", "--enable-gpu", "--ignore-gpu-blocklist"] if a.gpu else [])
        ctx = b.new_context(viewport={"width": 393, "height": 852}, permissions=["camera"])
        ctx.add_init_script(CAM); pg = ctx.new_page(); errors, diag = [], []
        pg.on("pageerror", lambda e: errors.append(str(e)))
        t_person = [0.0]
        def stub(r):
            if "/_diag" in r.request.url and r.request.post_data: diag.append((time.time(), r.request.post_data[9:]))
            r.fulfill(status=204, body="")
        pg.route("**/_*", stub)
        pg.goto(a.url + query, wait_until="load"); pg.wait_for_timeout(2000)
        if a.finder == "lightweight":
            pg.click("#tab-settings")
            pg.click("#settings-tab-species")
            pg.wait_for_selector('.finder-option[data-id="lightweight"]')
            if pg.query_selector('.finder-option[data-id="lightweight"] [data-action=download]'): pg.click('.finder-option[data-id="lightweight"] [data-action=download]')
            pg.wait_for_selector('.finder-option[data-id="lightweight"] [data-action=delete]', timeout=120000)
            pg.click("#tab-watch"); pg.wait_for_timeout(500)
        pg.click("#watch-toggle")
        pg.wait_for_timeout(12000 + random.randint(0, 3000))
        if a.mode == "before":
            t_person[0] = time.time(); pg.evaluate("window.__person = true"); pg.wait_for_timeout(a.person_ms); pg.evaluate("window.__person = false")
            pg.wait_for_timeout(a.gap_ms); pg.evaluate("window.__bird = true"); pg.wait_for_timeout(a.bird_ms); pg.evaluate("window.__bird = false")
        elif a.mode == "during":
            t_bird = time.time(); pg.evaluate("window.__bird = true")
            while time.time() - t_bird < 20 and not any("video starts" in d for _, d in diag): pg.wait_for_timeout(20)
            pg.wait_for_timeout(a.after_ms); t_person[0] = time.time(); pg.evaluate("window.__person = true"); pg.wait_for_timeout(a.person_ms)
            pg.evaluate("window.__person = false"); pg.wait_for_timeout(max(0, a.bird_ms - a.after_ms - a.person_ms)); pg.evaluate("window.__bird = false")
            seen = [t - t_person[0] for t, d in diag if t >= t_person[0] and "NOT recording: person" in d]
            reactions.append(round(seen[0] * 1000) if seen else None)
        else:  # end: the bird lands, leaves, and the person walks in around the end of the visit
            t_bird = time.time(); pg.evaluate("window.__bird = true")
            while time.time() - t_bird < 20 and not any("video starts" in d for _, d in diag): pg.wait_for_timeout(20)
            pg.wait_for_timeout(a.bird_ms); pg.evaluate("window.__bird = false")
            if a.right_at_end:
                pg.evaluate("window.__armed = true"); t_armed = time.time()
                while time.time() - t_armed < 20 and not pg.evaluate("window.__person"): pg.wait_for_timeout(10)
                t_person[0] = time.time()
            else:
                pg.wait_for_timeout(a.after_ms + random.randint(0, a.after_random_ms))
                t_person[0] = time.time(); pg.evaluate("window.__person = true")
            pg.wait_for_timeout(a.person_ms); pg.evaluate("window.__person = false")
        t0 = time.time()
        while a.mode != "during" and time.time() - t0 < 25 and not any("video ends" in d for _, d in diag): pg.wait_for_timeout(500)
        # during: the visit must have ended (saved, or thrown away when the person was seen) before its videos are read;
        # read right after the bird left, the visit is still recording, not yet stored, and nothing would be counted
        while a.mode == "during" and time.time() - t0 < 25 and not any(t >= t_bird and ("video ends" in d or re.search(r"NOT recording: (person|pet)", d))
                                                                       for t, d in diag): pg.wait_for_timeout(500)
        pg.wait_for_timeout(4000 + int(a.end_wait * 1000))
        r = pg.evaluate(ANALYZE, [DX, DY, fw, fh])
        # the visit's end against the person's arrival (end): «video ends» N s after the person showed (negative: before)
        since = t_person[0] - (8 if a.mode == "end" else 0.5)
        ended = [round(t - t_person[0], 2) for t, d in diag if t >= since and "video ends" in d]
        ends.append(ended[0] if ended else None)
        print(f"run {run + 1}: {json.dumps(r)}")
        watching = [round(t - t_person[0], 1) for t, d in diag if "STARTS watching" in d]
        started = [round(t - t_person[0], 1) for t, d in diag if "video starts" in d]
        runs_started += 1 if started else 0
        print(f"     observing since {watching[:1]} s, «video starts» at {started[:4]} s (times from the person's arrival)")
        for t, d in diag:
            if t >= (t_person[0] - 8 if a.all_lines else since) and (a.all_lines or re.search(r"\bperson\b|\bpet\b|video starts|video ends|STARTS recording|end check", d)):
                print(f"     {t - t_person[0]:5.1f}s {d[:150]}")
        if errors: print("     errors:", errors[:3])
        person_frames += sum(x["frames_with_person"] for x in r); visits += len(r); with_bird += sum(1 for x in r if x["bird_from_s"] is not None)
        b.close()
print("SUMMARY", json.dumps({"url": a.url, "gpu": a.gpu, "mode": a.mode, "finderId": a.finder + (" (on the page)" if a.on_page else ""), "slow_ms": a.slow_ms, "kind": a.kind,
                             "skipPets": not a.pets_allowed, "check_at_end": a.check_at_end, "runs": a.times, "runs_with_a_visit_started": runs_started, "visits": visits, "visits_with_bird": with_bird,
                             "frames_with_person_in_kept_videos": person_frames,
                             **({"ms_to_not_recording_person": reactions} if a.mode == "during" else {}),
                             **({"s_from_person_to_video_end": ends} if a.mode == "end" else {})}))
