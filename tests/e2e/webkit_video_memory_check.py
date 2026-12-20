"""Where WebKit keeps a visit's video while the page holds it (the iPhone path): Blobs made in the page, as the
recorder's pieces are, against the same bytes read back from IndexedDB. Every check prints PASS or FAIL, and the run
ends with a RESULT line. WebKit reads GST_PLUGIN_FEATURE_RANK from the environment, as in the other checks.

usage: webkit_video_memory_check.py --url URL [--count 30] [--profile DIR]
"""
import argparse
import os
import subprocess
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "lib"))
from check_verdicts import check, finish  # noqa: E402


UA_IPHONE = ("Mozilla/5.0 (iPhone; CPU iPhone OS 17_7_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.8 "
             "Mobile/15E148 Safari/604.1")


def measure(a):
    """Where WebKit keeps a visit's video while the page holds it (the iPhone path): 5 MB Blobs made in the page, as the
    recorder's pieces are, against the same bytes read back from IndexedDB. The app's visit list keeps the first kind
    for every visit recorded since the page loaded (addVisit in app/js/storage/visit-store.js, with the Blob of
    videoForStorage)."""
    import psutil
    from playwright.sync_api import sync_playwright
    mark = f"webkit_video_memory{os.getpid()}"
    env = {**os.environ, "WEBKIT_VIDEO_MEMORY_MARK": mark}

    def mem():
        out = {}
        for p in psutil.process_iter(["name"]):
            try:
                if p.environ().get("WEBKIT_VIDEO_MEMORY_MARK") == mark:
                    out[p.info["name"]] = out.get(p.info["name"], 0) + p.memory_full_info().pss
            except Exception:
                pass
        return {k: round(v / 1e6, 1) for k, v in out.items() if v > 5e6}

    n, mb = a.count, 5
    with sync_playwright() as pw:
        profile = Path(a.profile)
        subprocess.run(["rm", "-rf", str(profile)])
        # a persistent profile: WebKit's ephemeral sessions don't store Blobs in IndexedDB
        ctx = pw.webkit.launch_persistent_context(str(profile), env=env, user_agent=UA_IPHONE, locale="es-AR")
        pg = ctx.pages[0] if ctx.pages else ctx.new_page()
        pg.goto(a.url, wait_until="load")
        pg.wait_for_timeout(1500)
        m0 = mem()
        print("start", m0, flush=True)
        pg.evaluate("""async ([n, mb]) => { window.__blobs = [];
          for (let k = 0; k < n; k++) { const x = new Uint8Array(mb * 1e6); for (let j = 0; j < x.length; j += 997) x[j] = (j * 31 + k) & 255;
            window.__blobs.push(new Blob([x.subarray(0, 1e6), x.subarray(1e6)], {type: 'video/mp4'})); } }""", [n, mb])
        pg.wait_for_timeout(3000)
        m1 = mem()
        print(f"{n} x {mb} MB Blobs made in the page and held", m1, flush=True)
        pg.evaluate("""async () => { const d = await new Promise((ok, fail) => { const r = indexedDB.open('webkit-video-memory-check', 1);
            r.onupgradeneeded = () => r.result.createObjectStore('v'); r.onsuccess = () => ok(r.result); r.onerror = fail; });
          for (let k = 0; k < window.__blobs.length; k++) await new Promise((ok, fail) => { const t = d.transaction('v', 'readwrite'); t.objectStore('v').put(window.__blobs[k], k);
            t.oncomplete = ok; t.onerror = t.onabort = () => fail(new Error('put ' + k + ': ' + (t.error && t.error.message))); });
          d.close(); }""")
        pg.reload(wait_until="load")  # the page's own Blobs go with it (as after the app is reloaded)
        pg.wait_for_timeout(5000)
        mr = mem()
        print("stored in IndexedDB, page reloaded (nothing held)", mr, flush=True)
        pg.evaluate("""async () => { const d = await new Promise((ok, fail) => { const r = indexedDB.open('webkit-video-memory-check', 1); r.onsuccess = () => ok(r.result); r.onerror = fail; });
          window.__readBack = await new Promise(ok => { const q = d.transaction('v').objectStore('v').getAll(); q.onsuccess = () => ok(q.result); });
          let n = 0; for (const b of window.__readBack) n += (await b.slice(0, 16).arrayBuffer()).byteLength; d.close(); return n; }""")
        pg.wait_for_timeout(3000)
        m2 = mem()
        print(f"the same {n} videos read back from IndexedDB and held", m2, flush=True)
        pg.evaluate("() => { window.__readBack = null; return new Promise(ok => { const r = indexedDB.deleteDatabase('webkit-video-memory-check'); r.onsuccess = r.onerror = ok; setTimeout(ok, 3000); }); }")
        ctx.close()
        subprocess.run(["rm", "-rf", str(profile)])
    total = lambda m: sum(m.values())
    growth = total(m1) - total(m0)
    check("webkit_video_memory.page_blobs_in_memory", True, f"WebKit PSS {total(m0):.0f} -> {total(m1):.0f} MB holding {n * mb} MB of page-made Blobs "
          f"(+{growth:.0f} MB; per process {m0} -> {m1}) (informational: what an iPhone's page holds per recorded visit)")
    check("webkit_video_memory.idb_blobs_not_in_memory", total(m2) - total(mr) < 0.3 * n * mb,
          f"after a reload {total(mr):.0f} MB ({mr}); holding the same {n * mb} MB read back from IndexedDB: {total(m2):.0f} MB ({m2})")
    return finish()


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--url", required=True, help="a page of the app (its licences page loads no camera)")
    ap.add_argument("--count", type=int, default=30, help="how many 5 MB videos")
    ap.add_argument("--profile", default=None, help="WebKit's persistent profile (default: a new temporary folder)")
    a = ap.parse_args()
    a.profile = a.profile or tempfile.mkdtemp(prefix="webkit_video_memory_")
    return measure(a)


if __name__ == "__main__":
    sys.exit(main())
