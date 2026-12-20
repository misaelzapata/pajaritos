"""v82: an iPhone that v81 put in 4K goes back to Full HD once (a later choice is kept); losing the GPU twice in 4K
turns 4K off by itself.
usage: iphone_4k_fallback_check.py --url <the app> --photo <the yard with a sparrow>"""
import argparse, base64, time
from playwright.sync_api import sync_playwright
ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
ap.add_argument("--url", required=True)
ap.add_argument("--photo", required=True)
A = ap.parse_args()
UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1"
with sync_playwright() as p:
    b = p.chromium.launch(headless=True, channel="chrome")
    ctx = b.new_context(viewport={"width": 390, "height": 844}, locale="es-AR", user_agent=UA)
    ctx.add_init_script("if (!sessionStorage.getItem('s')) { localStorage.setItem('pajaritos-tour','1'); localStorage.setItem('pajaritos-settings', JSON.stringify({sharpPhotos: true})); localStorage.setItem('pajaritos-iphone-4k-enabled','1'); sessionStorage.setItem('s','1'); }")
    pg = ctx.new_page(); pg.goto(A.url, wait_until="load"); pg.wait_for_timeout(1200)
    first = pg.is_checked("#setting-sharp-photos"); pg.reload(wait_until="load"); pg.wait_for_timeout(900); reloaded = pg.is_checked("#setting-sharp-photos")
    pg.evaluate("document.getElementById('setting-sharp-photos').click()"); pg.wait_for_timeout(300); pg.reload(wait_until="load"); pg.wait_for_timeout(900)
    print(f"iPhone that v81 put in 4K: after v82 {first} · after reload {reloaded} · turned on by hand and reloaded {pg.is_checked('#setting-sharp-photos')}"); ctx.close()
    # GPU loss: a desktop with 4K on, observing with Rápido. Chrome runs that finder in coco-ssd-worker.js, so the WebGL
    # context to lose is the worker's; after each loss the app prepares the finder again.
    b64 = base64.b64encode(open(A.photo, "rb").read()).decode()
    ctx = b.new_context(viewport={"width": 393, "height": 852}, locale="es-AR", permissions=["camera"])
    # WebKit may drop navigator.mediaDevices, and the stand-in with it, while nothing holds it
    ctx.add_init_script("""window.__heldMediaDevices = navigator.mediaDevices; navigator.mediaDevices.getUserMedia = async () => { const im = new Image(); im.src = 'data:image/jpeg;base64,%s'; await im.decode();
      const c = document.createElement('canvas'); c.width = 1280; c.height = 720; const g = c.getContext('2d'); let k = 0;
      (function d(){ g.drawImage(im, 0, 0, 1280, 720); g.fillRect(k++ %% 7, 0, 2, 2); requestAnimationFrame(d); })(); return c.captureStream(15); };
      localStorage.setItem('pajaritos-tour','1'); localStorage.setItem('pajaritos-settings', JSON.stringify({startDelaySeconds: '0', sharpPhotos: true, finderId: 'basic'}));""" % b64)
    pg = ctx.new_page(); diag = []
    pg.route("**/_*", lambda r: (diag.append(r.request.post_data[9:]) if "/_diag" in r.request.url and r.request.post_data else None, r.fulfill(status=204, body=""))[1])
    pg.goto(A.url + "?diag", wait_until="load"); pg.wait_for_timeout(2500); pg.click("#watch-toggle")
    loss_lines = lambda: [d for d in diag if "placa" in d]  # the app's own line about losing the graphics card
    for _ in range(2):
        pg.wait_for_function("() => /Lista/.test(document.getElementById('finder-status').textContent)", timeout=60000); pg.wait_for_timeout(3000)
        seen = len(loss_lines()); deadline = time.time() + 30
        finder = [w for w in pg.workers if w.url.endswith("/coco-ssd-worker.js")][-1]
        finder.evaluate("tf.backend().gpgpu.gl.getExtension('WEBGL_lose_context').loseContext()")
        # until the app reports the loss
        while len(loss_lines()) == seen and time.time() < deadline: pg.wait_for_timeout(200)
    pg.wait_for_timeout(1000)
    print("lines:", [d[:90] for d in diag if "GPU" in d or "4K turned off" in d], "· 4K still on:", pg.is_checked("#setting-sharp-photos"))
    b.close()
