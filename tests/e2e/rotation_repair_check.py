"""A visit saved by v63-v70 with a turn (Safari's 90° replaced by 270: --video) is repaired once at startup: the
stored video comes back with no turn (identity), and converts to landscape.
usage: rotation_repair_check.py --url <the app> --video <a visit stored with its track turned 270°>"""
import argparse, base64, os, subprocess, tempfile
from playwright.sync_api import sync_playwright
ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
ap.add_argument("--url", required=True)
ap.add_argument("--video", required=True)
A = ap.parse_args()
turned = base64.b64encode(open(A.video, "rb").read()).decode()
repaired = os.path.join(tempfile.gettempdir(), "repaired.mp4")
converted = os.path.join(tempfile.gettempdir(), "repaired_converted.mp4")
lines = []
with sync_playwright() as p:
    b = p.chromium.launch(headless=True, channel="chrome"); pg = b.new_page()
    pg.route("**/_*", lambda r: (lines.append(r.request.post_data or "") if "/_diag" in r.request.url else None, r.fulfill(status=204, body=""))[1])
    pg.add_init_script("localStorage.setItem('pajaritos-tour','1')")
    pg.goto(A.url + "?diag", wait_until="load"); pg.wait_for_timeout(1200)
    pg.evaluate("""async v => { const blob = await (await fetch('data:video/mp4;base64,' + v)).blob();
      const d = await new Promise(ok => { const r = indexedDB.open('pajaritos', 2); r.onsuccess = () => ok(r.result); });
      const t = Date.now() - 600000;
      await new Promise(ok => { const tx = d.transaction('clips', 'readwrite'); tx.objectStore('clips').put({id: t, recordedAt: t, durationSeconds: 1, blob, rotationDegrees: 270, photos: [], extras: [], otherSpecies: [], saved: false}); tx.oncomplete = ok; }); }""", turned)
    pg.reload(wait_until="load"); pg.wait_for_timeout(4000)
    out = pg.evaluate("""async () => { const d = await new Promise(ok => { const r = indexedDB.open('pajaritos', 2); r.onsuccess = () => ok(r.result); });
      const c = (await new Promise(ok => { const q = d.transaction('clips').objectStore('clips').getAll(); q.onsuccess = () => ok(q.result); }))[0];
      const u8 = new Uint8Array(await c.blob.arrayBuffer()); let s = ''; for (let i = 0; i < u8.length; i += 8192) s += String.fromCharCode(...u8.subarray(i, i + 8192));
      return {rotationFixed: !!c.rotationFixed, b64: btoa(s)}; }""")
    open(repaired, "wb").write(base64.b64decode(out["b64"]))
    print("rotationFixed:", out["rotationFixed"], "· log:", [line[9:60] for line in lines if "turned" in line])
    b.close()
rot = subprocess.run(["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries", "stream_side_data=rotation", "-of", "csv=p=0", repaired], capture_output=True, text=True).stdout.strip()
subprocess.run(["ffmpeg", "-v", "error", "-y", "-protocol_whitelist", "file", "-f", "mov", "-i", repaired, "-vf", "scale=-2:min(720\\,ih)", "-c:v", "libx264", "-preset", "ultrafast", "-an", converted])
dims = subprocess.run(["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height", "-of", "csv=p=0", converted], capture_output=True, text=True).stdout.strip()
print("stored video after repair: rotation =", repr(rot), "· converted =", dims, "(want no rotation, 1280,720)")
