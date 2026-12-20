"""The built-in finder is listed as «Rápido» (English: «Fast») with its capability and description.
usage: fast_finder_name_check.py --url <the app>"""
import argparse, sys
from playwright.sync_api import sync_playwright
ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
ap.add_argument("--url", required=True)
URL = ap.parse_args().url; failures = []
def ok(c, q, e=""):
    print(("  ok   " if c else "  FAIL ") + q + (f"  [{e}]" if e != "" else ""), flush=True)
    if not c: failures.append(q)
START = "localStorage.setItem('pajaritos-tour', '1'); localStorage.setItem('pajaritos-install-dismissed', '1');"
FINDERS = """[...document.querySelectorAll('#finder-list .finder-option')].map(option => {
  const facts = option.querySelector('.finder-detail p');
  const description = option.querySelector('.finder-option-title .notice');
  return {id: option.dataset.id, name: option.querySelector('b').textContent,
    note: facts.textContent, description: description.textContent};
})"""
with sync_playwright() as p:
    for browser in ("chrome", "firefox"):
        print("==", browser, flush=True)
        b = p.chromium.launch(headless=True, channel="chrome") if browser == "chrome" else p.firefox.launch(headless=True)
        ctx = b.new_context(viewport={"width": 393, "height": 852}, locale="es-AR"); ctx.add_init_script(START)
        pg = ctx.new_page(); errors = []; pg.on("pageerror", lambda e: errors.append(str(e)[:200]))
        pg.goto(URL, wait_until="load")
        pg.locator("html[data-started]").wait_for(state="attached")
        pg.click("#tab-settings")
        pg.click("#settings-tab-species")
        pg.wait_for_selector("#finder-list .finder-option", state="attached", timeout=60000)
        pg.wait_for_function("document.querySelectorAll('#finder-list .finder-option').length >= 5", timeout=60000)
        es = pg.evaluate(FINDERS); print("  es:", [(x["id"], x["name"]) for x in es])
        entries = {entry["id"]: entry for entry in es}
        basic = entries["basic"]
        ok(basic["name"] == "Rápido", "the built-in finder is called «Rápido»", basic["name"])
        ok(basic["note"] == "COCO-SSD · Incluido", "the included model is identified", basic["note"])
        ok(len(entries) == 5 and all(x["note"] and x["description"] for x in es),
           "each detector has details and a description")
        ok("Para pajaritos chiquitos" in entries["lightweight"]["description"], "the lightweight option is explained")
        sw = pg.evaluate("fetch('sw.js', {cache: 'no-store'}).then(r => r.text()).then(t => t.match(/'(pajaritos-v\\d+)'/)[1])")
        v = pg.evaluate("caches.keys().then(k => k.join(','))"); ok(sw in v or v == "", "the offline copy is the version of sw.js", f"{sw}: {v}")
        page = pg.evaluate("document.documentElement.innerHTML")
        # “Clásico” names the logo. Only the old detector name is obsolete.
        ok("básico" not in page.casefold(), "no «Básico» left anywhere in the page (Spanish)")
        pg.click("#settings-tab-appearance")
        pg.click("#language-card [data-language=en]")
        pg.click("#settings-tab-species")
        pg.wait_for_function("""document.querySelector('#finder-list [data-id="basic"] b').textContent === 'Fast'""")
        en = {entry["id"]: entry for entry in pg.evaluate(FINDERS)}
        ok(en["basic"]["name"] == "Fast", "in English it is «Fast»", en["basic"]["name"])
        ok(en["basic"]["note"] == "COCO-SSD · Built in", "the model details are translated")
        ok("For a slower phone" in en["basic"]["description"] and "For small birds" in en["lightweight"]["description"],
           "the descriptions are translated")
        screen = pg.evaluate("document.body.innerText")
        ok("básico" not in screen.casefold() and "basic" not in screen.casefold(), "no «Básico» / «Basic» left on screen (English)")
        ok(not errors, "no page errors", str(errors))
        b.close()
print("RESULT:", "FAIL " + " | ".join(failures) if failures else "PASS"); sys.exit(1 if failures else 0)
