"""Open Visitas while the stored visits are still being read: it says they are loading, moving between screens never
starts or cancels the read, the list ends complete, and a read that fails offers a retry that completes it."""
import argparse
from pathlib import Path
import sys

from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "tests/lib"))
from guarded_browser import BROWSERS, browser
from local_public_app import ORIGIN, local_copy

VISITS = 300

# Holds the completion of the start-up read of the stored visits until the check releases it, or makes the next read
# fail, and counts the reads. Only a read of the visit store in a read-only snapshot is touched.
READ_CONTROL = """
(() => {
  const hold = sessionStorage.getItem("check-hold-read") === "1";
  let fail = sessionStorage.getItem("check-fail-read") === "1";
  sessionStorage.removeItem("check-fail-read");
  let release;
  const held = hold ? new Promise((resolve) => { release = resolve; }) : Promise.resolve();
  window.checkReads = 0;
  window.releaseRead = () => release?.();
  const open = IDBDatabase.prototype.transaction;
  IDBDatabase.prototype.transaction = function (stores, mode) {
    const transaction = open.call(this, stores, mode);
    if (![].concat(stores).includes("clips") || (mode || "readonly") !== "readonly") return transaction;
    window.checkReads++;
    if (fail) {
      fail = false;
      transaction.abort();
      return transaction;
    }
    let completed = null;
    Object.defineProperty(transaction, "oncomplete", {
      configurable: true, get: () => completed, set: (handler) => { completed = handler; },
    });
    transaction.addEventListener("complete", (event) => held.then(() => completed?.call(transaction, event)));
    return transaction;
  };
})();
"""

SEED = """async (count) => {
    const database = await new Promise((resolve, reject) => {
        const request = indexedDB.open("pajaritos", 2);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
    });
    await new Promise((resolve, reject) => {
        const transaction = database.transaction(["clips", "kv"], "readwrite");
        const now = Date.now();
        for (let i = 0; i < count; i++)
            transaction.objectStore("clips").put({
                id: "seed-" + i, recordedAt: now - i * 60000, durationSeconds: 6, storageSchemaVersion: 1,
                thumb: "img/examples/rufous-hornero-573966082.webp", otherSpecies: [], extras: [], photos: [],
                species: {es: "Hornero", en: "Rufous Hornero", sci: "Furnarius rufus", sure: true}, saved: false,
            });
        transaction.objectStore("kv").put(1, "storage-schema-version");
        transaction.oncomplete = resolve;
        transaction.onerror = () => reject(transaction.error);
    });
    database.close();
}"""

LIST_SIZE = """async () => {
    const entry = document.querySelector('script[type="module"][src$="js/main.js"]');
    const {visits} = await import(new URL("./storage/visit-store.js", entry.src).href);
    return visits.length;
}"""


def reopen(page, **flags):
    page.evaluate("""(flags) => {
        sessionStorage.setItem("check-hold-read", flags.hold ? "1" : "0");
        sessionStorage.setItem("check-fail-read", flags.fail ? "1" : "0");
    }""", flags)
    page.reload()
    page.locator("#tab-visits").click()


def complete_list(page):
    expect(page.locator("#visit-list .visit-card").first).to_be_visible(timeout=15000)
    expect(page.locator("#visits-reading")).to_be_hidden()
    expect(page.locator("#visits-read-failed")).to_be_hidden()
    expect(page.locator("#visits-empty")).to_be_hidden()
    assert page.evaluate(LIST_SIZE) == VISITS


def exercise(page, shots):
    page.goto(ORIGIN)
    expect(page.locator("html[data-started]")).to_have_count(1)
    page.evaluate(SEED, VISITS)

    reopen(page, hold=True)
    expect(page.locator("#visits-reading")).to_be_visible()
    expect(page.locator("#visits-reading")).to_have_text("Cargando tus visitas…")
    if shots:
        page.screenshot(path=str(shots / "visits-loading.png"))
    expect(page.locator("#visits-empty")).to_be_hidden()
    assert page.locator("#visit-list .visit-card").count() == 0
    # Leaving and coming back while the read is held neither starts another read nor cancels this one.
    page.locator("#tab-watch").click()
    page.locator("#tab-visits").click()
    expect(page.locator("#visits-reading")).to_be_visible()
    page.evaluate("window.releaseRead()")
    complete_list(page)
    assert page.evaluate("window.checkReads") == 1

    reopen(page, fail=True)
    expect(page.locator("#visits-read-failed")).to_be_visible()
    expect(page.locator("#visits-empty")).to_be_hidden()
    if shots:
        page.screenshot(path=str(shots / "visits-read-failed.png"))
    page.locator("#visits-read-retry").click()
    complete_list(page)
    assert page.evaluate("window.checkReads") == 2


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--app", type=Path, default=ROOT / "app")
    parser.add_argument("--browser", choices=BROWSERS, default="chrome")
    parser.add_argument("--shots", type=Path)
    args = parser.parse_args()
    if args.shots:
        args.shots.mkdir(exist_ok=True, parents=True)
    with sync_playwright() as runtime, browser(runtime, args.browser) as started:
        errors, requests = [], []
        context = started.new_context(locale="es-AR", service_workers="block", reduced_motion="reduce",
                                      viewport={"width": 390, "height": 844})
        context.route("**/*", local_copy(args.app, requests))
        context.add_init_script("""
            localStorage.setItem("pajaritos-tour", "1");
            Object.defineProperty(navigator.mediaDevices, 'getUserMedia', {value: async () => {
                throw Error("Unexpected camera request");
            }});
        """)
        context.add_init_script(READ_CONTROL)
        try:
            page = context.new_page()
            page.on("pageerror", lambda error: errors.append(str(error)))
            exercise(page, args.shots)
            assert not requests and not errors, (requests, errors[:3])
            print(f"{args.browser} · {VISITS} visits · loading, screen changes, failed read and retry", flush=True)
        finally:
            context.close()
    print("RESULT: PASS", flush=True)


if __name__ == "__main__":
    main()
