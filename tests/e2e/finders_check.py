"""Ajustes › «Buscador de pajaritos» end to end: download each finder, analyze a real yard photo in «Foto», run the
device test, reload and check the finders are still there.
usage: finders_check.py chromium|webkit --url <the app> --photo <the yard with a sparrow>

The app copy served at --url must include the finders' files (models/buscador/). Each run is a fresh browser profile
(a new context)."""
import argparse, base64, time
from playwright.sync_api import sync_playwright
ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
ap.add_argument("browser", choices=["chromium", "webkit"])
ap.add_argument("--url", required=True)
ap.add_argument("--photo", required=True)
A = ap.parse_args()
kind = A.browser
b64 = base64.b64encode(open(A.photo, "rb").read()).decode()
CAMERA = """
// WebKit may drop navigator.mediaDevices, and the stand-in with it, while nothing holds it
window.__heldMediaDevices = navigator.mediaDevices;
navigator.mediaDevices.getUserMedia = async () => {
  const im = new Image(); im.src = 'data:image/jpeg;base64,%s'; await im.decode();
  const c = document.createElement('canvas'); c.width = im.width; c.height = im.height; const g = c.getContext('2d');
  (function d() { g.drawImage(im, 0, 0); requestAnimationFrame(d); })();
  return c.captureStream(15);
};
localStorage.setItem('pajaritos-tour', '1');
// Preserve an existing choice; this scenario tests manual downloads from the built-in finder.
if (!localStorage.getItem('pajaritos-settings')) localStorage.setItem('pajaritos-settings', JSON.stringify({finderId: 'basic'}));
""" % b64
def appears(pg, selector, t=300000): pg.wait_for_selector(selector, timeout=t)
with sync_playwright() as p:
    b = getattr(p, kind).launch(headless=True, **({"channel": "chrome"} if kind == "chromium" else {}))
    ctx = b.new_context(viewport={"width": 393, "height": 852}, locale="es-AR", **({"permissions": ["camera"]} if kind == "chromium" else {}))
    ctx.add_init_script(CAMERA)
    pg = ctx.new_page(); errors = []
    pg.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)
    pg.on("pageerror", lambda e: errors.append("pageerror: " + str(e)))
    pg.goto(A.url, wait_until="load"); pg.wait_for_timeout(1500)
    def identify(name):
        pg.click("#tab-identify")
        pg.evaluate("() => { document.getElementById('identify-results').innerHTML = ''; document.getElementById('identify-status').textContent = ''; }")
        t0 = time.time(); pg.set_input_files("#identify-file", A.photo)
        # done: «no bird» (a «Probar igual» button) or one result card per bird found
        pg.wait_for_function("""() => { const e = document.getElementById('identify-status').textContent, r = document.getElementById('identify-results');
          if (/No encontré/.test(e)) return true; const m = e.match(/Encontré (\\d+|un)/); if (!m) return false;
          return r.children.length >= (m[1] === 'un' ? 1 : +m[1]); }""", timeout=300000)
        pg.wait_for_timeout(300)
        txt = pg.evaluate("() => document.getElementById('identify-status').textContent + ' | ' + document.getElementById('identify-results').innerText.replace(/\\s+/g,' ').slice(0,200)")
        print(f"  Foto [{name}] {time.time()-t0:.1f}s: {txt}", flush=True)
    def device_test(name):
        pg.click("#tab-settings"); pg.click("#settings-tab-camera"); pg.click("#device-test-start")
        pg.wait_for_function("() => [...document.querySelectorAll('#device-test-results li')].some(li => /Buscador de pajaritos/.test(li.textContent) && !/preparando/.test(li.textContent))", timeout=300000)
        li = pg.evaluate("() => [...document.querySelectorAll('#device-test-results li')].map(l => l.textContent).filter(t => /Buscador/.test(t))[0]")
        print(f"  device test [{name}]: {li}", flush=True)
        pg.wait_for_function("() => !document.getElementById('device-test-verdict').hidden", timeout=300000)
    pg.click("#tab-settings"); pg.click("#settings-tab-species"); appears(pg, '.finder-option[data-id="lightweight"]', 20000)
    print("options:", pg.evaluate("() => [...document.querySelectorAll('.finder-option')].map(o => o.innerText.replace(/\\s+/g,' ').slice(0,95))"), flush=True)
    identify("basic")
    for bid in ("lightweight", "medium", "precise"):
        pg.click("#tab-settings"); pg.click("#settings-tab-species"); t0 = time.time()
        pg.click(f'.finder-option[data-id="{bid}"] [data-action=download]')
        appears(pg, f'.finder-option[data-id="{bid}"] [data-action=delete]')
        chosen = pg.evaluate("() => document.querySelector('input[name=finder-option]:checked').value")
        print(f"{bid}: downloaded in {time.time()-t0:.1f}s, chosen now: {chosen}", flush=True)
        identify(bid); device_test(bid)
    print("caches:", pg.evaluate("async () => (await caches.keys()).join(', ')"))
    print("stored:", pg.evaluate("async () => (await (await caches.open('pajaritos-finders')).keys()).map(q => new URL(q.url).pathname.split('/').pop())"))
    pg.reload(wait_until="load"); pg.wait_for_timeout(2000); pg.click("#tab-settings"); pg.click("#settings-tab-species"); pg.wait_for_timeout(1500)
    print("after reload:", pg.evaluate("() => ({chosen: (document.querySelector('input[name=finder-option]:checked')||{}).value, delete_buttons: [...document.querySelectorAll('[data-action=delete]')].length, speeds: [...document.querySelectorAll('.finder-option .notice')].map(n => (n.textContent.match(/tarda [^.]*/)||[''])[0]).filter(Boolean)})"))
    pg.click('.finder-option[data-id="basic"] input'); pg.wait_for_timeout(500)
    print("back to basic:", pg.evaluate("() => JSON.parse(localStorage.getItem('pajaritos-settings')).finderId"))
    print("console errors:", [e[:160] for e in errors][:8])
    b.close()
