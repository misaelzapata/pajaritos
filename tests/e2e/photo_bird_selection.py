"""Replay the two demo detections in the real Photo tab, without running a model or opening a camera."""
import argparse
from functools import partial
from pathlib import Path
import sys

from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "tests/lib"))
from guarded_browser import BROWSERS, browser
from local_public_app import ORIGIN, local_copy

# Only this in-memory test page can seed the photo and its two predictions.
EXPORTS = {
    "js/screens/identify.js": "show, shown, renderCards, redraw",
    "js/species/species-model.js": "installSpeciesModel",
}
REPLAY = """async () => {
    const tab = await import("./js/screens/identify.js");
    const {installSpeciesModel} = await import("./js/species/species-model.js");
    const labels = [
        ["Furnarius rufus", "Rufous Hornero", "Hornero"],
        ["Paroaria coronata", "Red-crested Cardinal", "Cardenal copete rojo"]
    ];
    installSpeciesModel({labels, size: 224, release() {}});
    const pictures = ["rufous-hornero-573966082", "red-crested-cardinal-445222630"];
    const images = await Promise.all(pictures.map(async id => {
        const image = new Image();
        image.src = "img/examples/" + id + ".webp";
        await image.decode();
        return image;
    }));
    const work = document.createElement("canvas");
    work.width = 1500;
    work.height = 836;
    const context = work.getContext("2d");
    const canvas = document.getElementById("identify-canvas");
    const paint = canvas.getContext("2d");
    const fillText = paint.fillText;
    // Record text baselines in photo pixels. A tight frame may leave the label to the results card.
    paint.fillText = function(text, x, y, ...args) {
        if (text.startsWith("Cardenal")) canvas.cardinalBaseline = y;
        return fillText.call(this, text, x, y, ...args);
    };
    tab.show({work, release() {}});
    // The same source rectangles and detector output as the side-by-side Recuadros reference.
    const marks = [[528, 326, 386, 399], [511, 136, 552, 615]];
    tab.shown.birds = marks.map(([x, y, w, h], i) => {
        const left = Math.min(images[i].naturalWidth - 750, Math.max(0, Math.round(x + (w - 750) / 2)));
        context.drawImage(images[i], left, 32, 750, 836, i * 750, 0, 750, 836);
        return {x: x - left + i * 750, y: y - 32, w, h, predictions: [[i, .91]]};
    });
    tab.renderCards();
    tab.redraw();
    return tab.shown.birds.map(b => [b.x + b.w / 2, b.y + b.h / 2]);
}"""


def local_module(source, route):
    route.fulfill(body=source, content_type="text/javascript")


def check(started, app, shots):
    blocked, errors = [], []
    context = started.new_context(locale="es-AR", service_workers="block", has_touch=True, reduced_motion="reduce")
    context.add_init_script("localStorage.setItem('pajaritos-tour','1')")
    context.route("**/*", local_copy(app, blocked))
    for name, exports in EXPORTS.items():
        source = (app / name).read_text() + "\nexport {" + exports + "};\n"
        context.route(ORIGIN + name, partial(local_module, source))
    page = context.new_page()
    page.set_default_timeout(8000)
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.goto(ORIGIN)
    page.locator("#tab-identify").click()
    expect(page.locator("#photo-example-image")).to_be_visible()
    centers = page.evaluate(REPLAY)
    canvas = page.locator("#identify-canvas")
    name = page.locator(".identify-result:visible .result-name")
    expect(name).to_have_text("Hornero")
    for width, height in [(320, 568), (390, 844), (844, 390), (820, 1180), (1024, 768), (1376, 950)]:
        page.set_viewport_size({"width": width, "height": height})
        canvas.evaluate("el => el.scrollIntoView({block:'center',behavior:'instant'})")
        bounds = canvas.bounding_box()
        scale = min(bounds["width"] / 1500, bounds["height"] / 836)
        for i in (1, 0):
            x = bounds["x"] + bounds["width"] / 2 + (centers[i][0] - 750) * scale
            y = bounds["y"] + bounds["height"] / 2 + (centers[i][1] - 418) * scale
            canvas.evaluate("el => el.cardinalBaseline = null")
            page.touchscreen.tap(x, y)
            expect(name).to_have_text(["Hornero", "Cardenal copete rojo"][i])
            # The cardinal's crest and head occupy the first quarter of its 615px box.
            baseline = canvas.evaluate("el => el.cardinalBaseline")
            assert baseline is None or baseline < 104 or baseline > 258, (width, "cardinal head", baseline)
            if shots and i == 1:
                page.screenshot(path=shots / f"photo-birds-{width}.png", animations="disabled")
        canvas.press("ArrowRight")
        expect(name).to_have_text("Cardenal copete rojo")
        canvas.press("ArrowLeft")
        expect(name).to_have_text("Hornero")
        print(f"{width}px, both birds by tap and keyboard", flush=True)
    assert not blocked and not errors, (blocked, errors[:3])
    context.close()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--app", type=Path, default=ROOT / "app")
    parser.add_argument("--browser", choices=BROWSERS, default="chrome")
    parser.add_argument("--shots", type=Path)
    args = parser.parse_args()
    if args.shots:
        args.shots.mkdir(exist_ok=True, parents=True)
    with sync_playwright() as runtime, browser(runtime, args.browser, ["--disable-gpu"]) as started:
        check(started, args.app, args.shots)


if __name__ == "__main__":
    main()
