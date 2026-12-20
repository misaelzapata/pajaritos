"""v79: no people/pets switch in Ajustes; «Borrar los ya guardados» warns about downloaded visits and deletes them only
on the second tap; an unsaved visit stays.
usage: delete_saved_check.py --url <the app>"""
import argparse
from playwright.sync_api import sync_playwright
ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
ap.add_argument("--url", required=True)
A = ap.parse_args()
SEED = """async () => { const d = await new Promise(ok => { const r = indexedDB.open('pajaritos', 2); r.onsuccess = () => ok(r.result); });
  const v = new Blob([new Uint8Array(64)], {type: 'video/mp4'}), t = Date.now();
  await new Promise(ok => { const tx = d.transaction('clips', 'readwrite'), st = tx.objectStore('clips');
    [['folder', 1], ['download', 2], [false, 3]].forEach(([g, k]) => st.put({id: t - k * 60000, recordedAt: t - k * 60000, durationSeconds: 5, blob: v, saved: g,
      species: {i: 0, sci: 'Passer domesticus', en: 'House Sparrow', es: 'Gorrión común', confidence: 0.9, sure: true}, otherSpecies: [], extras: [], photos: []}));
    tx.oncomplete = ok; }); }"""
with sync_playwright() as p:
    b = p.chromium.launch(headless=True, channel="chrome"); ctx = b.new_context(viewport={"width": 393, "height": 852})
    ctx.add_init_script("localStorage.setItem('pajaritos-tour','1')"); pg = ctx.new_page(); errors = []
    pg.on("pageerror", lambda e: errors.append(str(e)))
    pg.goto(A.url, wait_until="load"); pg.wait_for_timeout(800); pg.evaluate(SEED); pg.reload(wait_until="load"); pg.wait_for_timeout(1500)
    print("version:", pg.evaluate("document.body.innerHTML.match(/v79/) ? 'v79' : '?'"), "· switch in Ajustes:", pg.evaluate("!!document.getElementById('privado')"),
          "· text «personas ni mascotas»:", pg.evaluate("document.body.innerText.includes('personas ni mascotas')"))
    pg.click("#tab-visits"); pg.wait_for_timeout(600)
    print("visit labels:", pg.evaluate("[...document.querySelectorAll('small')].map(s => s.textContent).filter(t => / s/.test(t)).map(t => t.split(' · ').slice(-1)[0])"))
    pg.click("#tab-settings"); pg.click("#settings-tab-advanced")
    print("button:", pg.inner_text("#delete-saved"))
    pg.click("#delete-saved"); pg.wait_for_timeout(300); print("1st tap:", pg.inner_text("#delete-saved"), "|", pg.inner_text("#space-used"))
    pg.click("#delete-saved"); pg.wait_for_timeout(800)
    left = pg.evaluate("""async () => { const d = await new Promise(ok => { const r = indexedDB.open('pajaritos', 2); r.onsuccess = () => ok(r.result); });
      return await new Promise(ok => { const q = d.transaction('clips').objectStore('clips').getAll(); q.onsuccess = () => ok(q.result.map(c => String(c.saved))); }); }""")
    print("after the 2nd tap, left in the app:", left, "· errors:", errors); b.close()
