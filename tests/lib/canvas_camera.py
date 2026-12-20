"""The canvas camera of the fixture-based checks: a real visit's frames (f0001.jpg,
… at 10 fps, 1280x720 in window.__camDir) drawn into a canvas in window.__camSeq's order (the last one stays), whose
stream stands in for the camera; window.__camPos says which step of the sequence shows now. With window.__webkit, also
the stand-ins for what Playwright's Linux WebKit can't do (a <video> showing a canvas's stream, drawing a <video>,
MediaRecorder: a real iPhone MP4 from <app>/test_media/iphone.mp4 is handed over instead), as in the other e2e checks.

CANVAS_CAMERA is the page's init script, STORED_VISITS a page function that lists the stored visits, and
make_frames() writes a video's frames where the camera reads them."""
import os, subprocess
from canvas_video import CANVAS_VIDEO
from fixture_recorder import FIXTURE_RECORDER

# the camera: a canvas (1280x720, or window.__camW x window.__camH) drawn from the frames in window.__camSeq's order
# at 10 fps (and, in Linux WebKit, the stand-ins for what it can't do: a <video> showing a canvas's stream, drawing a
# <video>, MediaRecorder)
CANVAS_CAMERA = r"""((videoReader, fixtureRecorder) => {
  const FPS = 10, W = window.__camW || 1280, H = window.__camH || 720; let cv = null, imgs = {}, t0 = 0;
  const img = k => imgs[k] || (imgs[k] = Object.assign(new Image(), {src: window.__camDir + 'f' + String(k).padStart(4, '0') + '.jpg'}));
  // The optional overlay uses its own sequence of frames from the same camera folder.
  const overlay = window.__camOverlay;
  // (window.__camRestart(): the sequence starts again from its first step, e.g. once observing really started)
  window.__camRestart = () => { t0 = performance.now(); };
  function prepare(){ if (cv) return; cv = document.createElement('canvas'); cv.width = W; cv.height = H; const g = cv.getContext('2d'); t0 = performance.now();
    [...new Set(window.__camSeq)].forEach(img);
    if (overlay) [...new Set(overlay.seq)].forEach(img);
    setInterval(() => { const S = window.__camSeq, q = Math.min(S.length - 1, Math.floor((performance.now() - t0) / 1000 * FPS)), im = img(S[q]);
      window.__camPos = q; if (im.complete && im.naturalWidth) {
        g.drawImage(im, 0, 0, W, H);
        if (overlay && q >= overlay.start && q < overlay.start + overlay.seq.length) {
          const extra = img(overlay.seq[q - overlay.start]);
          if (extra.complete && extra.naturalWidth) g.drawImage(extra, ...overlay.source, ...overlay.destination);
        }
      } }, 1000 / FPS / 2); }
  if (navigator.mediaDevices) {
    // WebKit may drop navigator.mediaDevices, and the stand-in with it, while nothing holds it
    window.__heldMediaDevices = navigator.mediaDevices;
    navigator.mediaDevices.getUserMedia = async () => { prepare(); await Promise.all([...new Set(window.__camSeq)].map(k => img(k).decode().catch(() => {})));
      if (overlay) await Promise.all([...new Set(overlay.seq)].map(k => img(k).decode().catch(() => {})));
      return cv.captureStream(2 * FPS); };
    navigator.mediaDevices.enumerateDevices = async () => [{kind: 'videoinput', deviceId: 'feeder', groupId: 'g', label: 'Feeder (test)', toJSON(){ return this; }}];
  }
  if (!window.__webkit) return;
  videoReader(() => cv);
  for (const k of ['videoWidth', 'videoHeight']) { const d = Object.getOwnPropertyDescriptor(HTMLVideoElement.prototype, k);
    Object.defineProperty(HTMLVideoElement.prototype, k, {configurable: true, get(){ const v = d.get.call(this);
      return !v && this.srcObject && cv ? cv[k === 'videoWidth' ? 'width' : 'height'] : v; }}); }
  { const d = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'readyState');
    Object.defineProperty(HTMLMediaElement.prototype, 'readyState', {configurable: true, get(){ const v = d.get.call(this); return this.srcObject && cv ? Math.max(v, 4) : v; }}); }
  const hideStreams = () => { const st = document.createElement('style'); st.textContent = '#camera-video, #identify-preview { visibility: hidden !important; }';
    (document.head || document.documentElement).appendChild(st); };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', hideStreams); else hideStreams();
  const play0 = HTMLMediaElement.prototype.play;
  HTMLMediaElement.prototype.play = function(){ const pr = play0.call(this);
    if (!(this.srcObject && cv)) return pr; pr.catch(() => {}); return Promise.race([pr, new Promise(ok => setTimeout(ok, 300))]); };
  fixtureRecorder("test_media/iphone.mp4");
})(""" + CANVAS_VIDEO + ", " + FIXTURE_RECORDER + ");"


def make_frames(app, name, video):
    """<app>/test_media/<name>/f0001.jpg, … (10 fps, 1280x720) made once from a video with ffmpeg; returns how many"""
    d = os.path.join(app, "test_media", name)
    if not os.path.isfile(os.path.join(d, "f0001.jpg")):
        os.makedirs(d, exist_ok=True)
        subprocess.run(["ffmpeg", "-nostdin", "-v", "error", "-y", "-i", video, "-vf", "fps=10,scale=1280:720", "-q:v", "2", os.path.join(d, "f%04d.jpg")], check=True)
    return len([f for f in os.listdir(d) if f.endswith(".jpg")])


# The stored visits, with recording evidence when requested.
STORED_VISITS = """includeRecording => new Promise(ok => { const r = indexedDB.open('pajaritos'); r.onerror = () => ok([]);
  r.onsuccess = () => { const d = r.result; try { const q = d.transaction('clips').objectStore('clips').getAll();
    q.onsuccess = () => { d.close(); ok(q.result.map(c => ({
      id: c.id, durationSeconds: c.durationSeconds, species: c.species && c.species.sure ? c.species.es : null,
      ...(includeRecording ? {videoBytes: c.blob?.size || 0, looks: c.looks || []} : {})
    }))); };
    q.onerror = () => { d.close(); ok([]); }; } catch(e){ d.close(); ok([]); } }; })"""
