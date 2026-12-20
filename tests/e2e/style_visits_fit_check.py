"""Check visit screens with offline app files, credited examples and a silent test video."""
import argparse
import base64
from pathlib import Path
import subprocess
import sys

from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "tests/lib"))
from guarded_browser import BROWSERS, browser
from local_public_app import ORIGIN, local_copy

SIZES = [(320, 568), (390, 844), (820, 1180), (1024, 768), (1376, 950), (844, 390)]
FIT = (ROOT / "tests/lib/fit_probe.js").read_text()
HOME = "http://localhost/app/"
PICTURE = "img/examples/rufous-hornero-573966082.webp"
SEED = """async ({clip, picture}) => {
    const {visits, visitsLoadPromise} = await import("./js/storage/visit-store.js");
    const {renderVisitsNow} = await import("./js/screens/visits-list.js");
    await visitsLoadPromise;
    if (visits.length) throw Error("A new profile must start empty");
    const blob = new Blob([Uint8Array.from(atob(clip), c => c.charCodeAt(0))], {type: "video/mp4"});
    const birds = [
        ["Hornero", "Rufous Hornero", "Furnarius rufus", picture],
        ["Benteveo", "Great Kiskadee", "Pitangus sulphuratus", "img/examples/great-kiskadee-188781851.webp"],
        ["Cardenal copete rojo", "Red-crested Cardinal", "Paroaria coronata",
          "img/examples/red-crested-cardinal-445222630.webp"]
    ];
    // The silent clip preserves the 1200 × 900 example's aspect ratio and the bird stays still.
    const box = {x: 528.29/1200, y: 326.07/900, w: 386.06/1200, h: 398.96/900};
    for (const [id, index, minute] of [0,0,0,1,2,1,2,0].map((index,i) => [i+1,index,40-i*5])) {
        const [es, en, sci, thumb] = birds[index];
        const when = new Date();
        when.setHours(8, minute, 0, 0);
        visits.push({id, recordedAt: +when, thumb, blob, durationSeconds: 1, audioTracks: 0,
          species: id === 7 ? {es: "Pájaros", en: "Birds", sure: true} : {es, en, sci, sure: id < 7},
          saved: id === 4 ? "photos" : false, unconfirmed: id === 8,
          photos: [], extras: [], metadataStripped: true,
          looks: [0, 0.5, 0.9].map(t => ({t, kind: "sure", box}))});
    }
    renderVisitsNow();
}"""


def clip_from_still(app):
    data = subprocess.check_output([
        "ffmpeg", "-nostdin", "-loglevel", "error", "-loop", "1", "-i", str(app / PICTURE),
        "-an", "-map_metadata", "-1", "-t", "1", "-vf", "scale=480:360", "-r", "12",
        "-c:v", "libx264", "-pix_fmt", "yuv420p", "-threads", "1", "-movflags", "frag_keyframe+empty_moov",
        "-f", "mp4", "pipe:1",
    ])
    return base64.b64encode(data).decode()


def inspect_sizes(page, name, shots, prefix):
    for width, height in SIZES:
        page.set_viewport_size({"width": width, "height": height})
        page.evaluate("() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)))")
        problems = page.evaluate(FIT)
        assert not problems, (prefix, name, width, problems[:6])
        small = page.evaluate("""() => [...document.querySelectorAll(
            '#panel-visits button, #panel-species button, .dialog.is-on button, dialog[open] button'
          )].filter(el => !el.closest('[inert], [hidden]') && el.getClientRects().length)
            .filter(el => { const r = el.getBoundingClientRect(); return r.width < 43.9 || r.height < 43.9; })
            .map(el => el.id || el.className || el.textContent.trim())""")
        assert not small, (prefix, name, width, small[:8])
        # Linux WebKit closes the renderer when snapshotting a visible MP4. Keep all geometry checks above.
        if shots and name == "detail" and prefix.startswith("webkit-"):
            if width == SIZES[0][0]:
                print(f"{prefix}: WebKit video snapshots unavailable, checking the live player layout", flush=True)
        elif shots:
            page.screenshot(path=shots / f"{prefix}-{name}-{width}.png", animations="disabled")
    page.set_viewport_size({"width": 390, "height": 844})


def exercise(page, origin, clip, shots, prefix, language):
    def inspect(name):
        inspect_sizes(page, name, shots, prefix)

    page.goto(origin)
    page.locator("#tab-visits").click()
    expect(page.locator("#visits-empty")).to_be_visible()
    expect(page.locator("#tab-more")).to_be_visible(visible=origin == ORIGIN)
    page.evaluate(SEED, {"clip": clip, "picture": PICTURE})
    cards = page.locator("#visit-list > .visit-grid > .visit-card")
    expect(cards).to_have_count(7)
    unknown = "Especie desconocida" if language == "es-AR" else "Unknown species"
    pending = "Posibles visitas" if language == "es-AR" else "Possible visits"
    expect(cards.last.locator(".species-name")).to_have_text(unknown)
    expect(page.locator("#visit-only-unconfirmed")).to_contain_text(pending)
    expect(page.locator("#panel-visits")).not_to_contain_text("Pájaros")
    inspect("history")
    page.locator("#visit-shortcuts .date-pick").click()
    expect(page.locator("#date-picker")).to_be_visible()
    page.keyboard.press("Escape")
    expect(page.locator("#visit-shortcuts .date-pick")).to_be_focused()
    page.locator("#visit-filters").click()
    expect(page.locator("#filter-unconfirmed")).to_contain_text(pending)
    page.locator("#filter-unconfirmed").click()
    expect(cards).to_have_count(1)
    expect(page.locator("#reel-open")).to_be_hidden()
    expect(page.locator("#panel-visits")).not_to_contain_text("Sin confirmar")
    inspect("possible")
    page.locator("#visit-clear").click()
    expect(cards).to_have_count(7)
    cards.first.locator(".actions button").first.click()
    expect(page.locator("#visit-title")).to_contain_text("Hornero")
    expect(page.locator("#visit-latin")).to_have_text("Furnarius rufus")
    expect(page.locator(".visit-run-heading")).to_contain_text("8:30–8:40")
    page.wait_for_function("document.getElementById('visit-video').readyState >= 2")
    page.locator("#video-track").click()
    expect(page.locator("#visit-track")).to_be_visible()
    inspect("detail")
    # A clip with a sound control has no silence notice. Exercise that layout with the same silent fixture.
    page.set_viewport_size({"width": 844, "height": 390})
    page.locator("#visit-silent").evaluate("el => el.hidden = true")
    page.locator("#visit-sound").evaluate("el => el.hidden = false")
    assert not page.evaluate(FIT), "Short landscape playback with sound controls"
    page.set_viewport_size({"width": 390, "height": 844})
    page.locator("#visit-close").click()
    page.locator("#show-photos").click()
    expect(page.locator(".photo-card")).to_have_count(7)
    inspect("photos")
    page.locator("#show-videos").click()
    page.locator("#tab-species").click()
    expect(page.locator("#guide-seen .guide-tile")).to_have_count(3)
    inspect("species")
    # The two kiskadees are ten minutes apart with a cardinal between them.
    page.locator("#guide-search").fill("pitangus")
    page.locator("#guide-seen .guide-tile").first.click()
    expect(cards).to_have_count(2)
    cards.first.locator(".actions button").first.click()
    expect(page.locator("#visit-title")).to_be_visible()
    expect(page.locator(".visit-run-heading")).to_have_count(0)
    page.locator("#visit-close").click()
    page.locator("#tab-species").click()
    page.locator("#guide-search").fill("furnarius")
    expect(page.locator("#guide-seen .guide-tile")).to_have_count(1)
    page.locator("#guide-seen .guide-tile").first.click()
    expect(cards).to_have_count(3)
    page.locator("#reel-open").click()
    expect(page.locator("#reel-info")).to_contain_text("3 ")
    expect(page.locator("#reel-species button")).to_have_count(2)
    inspect("summary")
    page.locator("#reel-close").click()
    expect(page.locator("#reel-open")).to_be_focused()


def main():
    args = argparse.ArgumentParser(description=__doc__)
    args.add_argument("--app", type=Path, default=ROOT / "app")
    args.add_argument("--browser", choices=BROWSERS, default="chrome")
    args.add_argument("--shots", type=Path)
    options = args.parse_args()
    clip = clip_from_still(options.app)
    if options.shots:
        options.shots.mkdir(exist_ok=True, parents=True)
    with sync_playwright() as runtime, browser(runtime, options.browser, ["--disable-gpu"]) as started:
        for origin, language, scheme, appearance in [
            (ORIGIN, "es-AR", "light", "calm"),
            (ORIGIN, "en-US", "dark", "glass"),
            (HOME, "es-AR", "light", "calm"),
            (HOME, "en-US", "dark", "glass"),
        ]:
            blocked, errors = [], []
            prefix = f"{options.browser}-{language}" + ("-home" if origin == HOME else "")
            context = started.new_context(locale=language, color_scheme=scheme, service_workers="block",
                                          viewport={"width": 390, "height": 844}, reduced_motion="reduce")
            context.route("**/*", local_copy(options.app, blocked, origin))
            context.add_init_script(f"""
                localStorage.setItem("pajaritos-tour", "1");
                localStorage.setItem("pajaritos-settings", JSON.stringify({{theme: "auto", appearance: "{appearance}"}}));
            """)
            try:
                page = context.new_page()
                page.set_default_timeout(8000)
                page.on("pageerror", lambda error: errors.append(str(error)))
                exercise(page, origin, clip, options.shots, prefix, language)
                assert not blocked and not errors, (blocked, errors[:3])
                print(f"{prefix}: {len(SIZES)} sizes, six screens, no external requests", flush=True)
            finally:
                context.close()

    print("RESULT: PASS", flush=True)


if __name__ == "__main__":
    main()
