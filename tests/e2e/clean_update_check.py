"""Ajustes › «Actualizar limpio»: with the site unreachable nothing is erased; when it answers, the app updates clean
and keeps the downloaded finder and the stored visits.
usage: clean_update_check.py --url <the app>
"""
import argparse
from playwright.sync_api import expect, sync_playwright

ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
ap.add_argument("--url", required=True)
A = ap.parse_args()


def check_finders(pg):
    pg.click("#tab-settings")
    pg.click("#settings-tab-species")
    if not pg.locator("#finder-advanced").evaluate("node => node.open"):
        pg.click("#finder-advanced > summary")
    pg.wait_for_selector('.finder-option[data-id="tuned"] [data-action=delete]', timeout=120000)
    expect(pg.locator('#finder-list [data-id="basic"] input')).to_be_checked()
    expect(pg.locator("#setting-finder-id")).to_have_value("basic")


with sync_playwright() as p:
    b = p.chromium.launch(headless=True, channel="chrome"); ctx = b.new_context(viewport={"width": 390, "height": 844}, locale="es-AR"); pg = ctx.new_page()
    # This is a clean update of the current app, so its preferences and seeded visit use the current schema.
    pg.add_init_script("localStorage.setItem('pajaritos-tour','1')")
    pg.goto(A.url, wait_until="load"); pg.wait_for_timeout(2500)
    # The automatic review download must leave Fast selected for watching.
    check_finders(pg)
    attempted = []
    def block_download(route):
        attempted.append(route.request.url)
        route.abort()
    pg.route("**/models/buscador/**", block_download)
    pg.evaluate("""async () => { const d = await new Promise(ok => { const r = indexedDB.open('pajaritos', 2); r.onsuccess = () => ok(r.result); });
      await new Promise(ok => { const tx = d.transaction('clips', 'readwrite'); tx.objectStore('clips').put({id: 1, recordedAt: Date.now() - 1e5, durationSeconds: 3, blob: new Blob([new Uint8Array(10)]), photos: [], extras: [], otherSpecies: [], saved: false}); tx.oncomplete = ok; }); }""")
    state = lambda: pg.evaluate("""async () => ({caches: (await caches.keys()).join(', '), sw: (await navigator.serviceWorker.getRegistrations()).length,
      visits: await new Promise(ok => { const r = indexedDB.open('pajaritos', 2); r.onsuccess = () => { const q = r.result.transaction('clips').objectStore('clips').count(); q.onsuccess = () => ok(q.result); }; }),
      finderId: JSON.parse(localStorage.getItem('pajaritos-settings') || '{}').finderId, url: location.search})""")
    before = state()
    assert before["visits"] == 1, before
    print("before:", before)
    pg.click("#settings-tab-advanced")
    # 1. the site doesn't answer: nothing is erased
    pg.route("**/sw.js?check=*", lambda r: r.abort())
    pg.click("#clean-update")
    expect(pg.locator("#clean-update-notice")).to_contain_text("no borré nada")
    offline = state()
    assert offline["visits"] == 1 and offline.get("finderId") == before.get("finderId"), offline
    assert "pajaritos-finders" in offline["caches"] and not attempted, attempted
    print("offline →", pg.locator("#clean-update-notice").text_content(), "|", offline)
    pg.unroute("**/sw.js?check=*")
    # 2. it answers: clean update
    with pg.expect_navigation(timeout=30000): pg.click("#clean-update")
    check_finders(pg)
    after = state()
    assert after["visits"] == 1 and after.get("finderId") == before.get("finderId"), after
    assert "pajaritos-finders" in after["caches"] and not attempted, attempted
    print("after:", after)
    downloaded = pg.locator('.finder-option[data-id="tuned"] [data-action=delete]').is_visible()
    print("finder still downloaded:", downloaded, "· version:", pg.locator("#app-version").text_content())
    b.close()
