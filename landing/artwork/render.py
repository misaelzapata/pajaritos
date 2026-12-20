"""Render the sharing cards from local artwork and the same words as the Visits panel."""

import argparse
import json
import subprocess
from pathlib import Path

from playwright.sync_api import sync_playwright

ARTWORK = Path(__file__).resolve().parent
LANDING = ARTWORK.parent
IMAGES = LANDING / "site/img"


def captions():
    # Regional and app-only captions do not create landing pages or sitemap entries.
    locales = {}
    for folder in [LANDING / "locales", ARTWORK / "locales"]:
        for path in sorted(folder.glob("*.json")):
            if path.stem in locales:
                continue
            base = locales.get(path.stem.split("-")[0], {})
            locales[path.stem] = {**base, **json.loads(path.read_text(encoding="utf-8"))}
    flags = subprocess.check_output(["node", ARTWORK / "flags.mjs", *(words["locale"] for words in locales.values())])
    for (code, words), artwork in zip(locales.items(), json.loads(flags), strict=True):
        yield code, words, artwork


def visits_screen(code, country):
    screen = ARTWORK / "screens" / f"{country}.webp"
    credits = json.loads((IMAGES / "share/credits.json").read_text(encoding="utf-8"))
    if code in credits["screens"]:
        if not screen.is_file():
            raise FileNotFoundError(screen)
        photos = json.loads((LANDING.parent / "app/img/species/credits.json").read_text(encoding="utf-8"))["photos"]
        for taxon in credits["screens"][code]:
            if credits["photos"][str(taxon)] != photos[str(taxon)]:
                raise ValueError(f"Check the photo credit for {taxon}")
        return screen
    language = code.split("-")[0]
    original = IMAGES / f"screens/visits.{language}.webp"
    return original if original.is_file() else IMAGES / "screens/visits.en.webp"


def render(page, code, words, artwork, output):
    screen = visits_screen(code, artwork["country"])
    page.evaluate("""async ({language, question, line, country, flag, screen}) => {
        document.documentElement.lang = language;
        document.querySelector(".question").textContent = question;
        document.querySelector(".line").textContent = line;
        const emblem = document.querySelector(".flag");
        emblem.dataset.country = country;
        emblem.innerHTML = flag;
        emblem.querySelector("svg")?.setAttribute("preserveAspectRatio", "none");
        document.querySelector(".phone-screen").src = screen;
        await Promise.all(Array.from(document.images, image => image.decode()));
        await document.fonts.ready;
    }""", {"language": words["locale"], "question": words["visitsTitle"], "line": words["shareLine"],
           **artwork, "screen": screen.as_uri()})
    for name, height in [("visits", 630), ("square", 1200)]:
        page.set_viewport_size({"width": 1200, "height": height})
        # Keep both captions on single lines, with the question more prominent.
        page.evaluate("""() => {
            const fit = (selector, minimum) => {
                const line = document.querySelector(selector);
                line.style.fontSize = "";
                let size = parseFloat(getComputedStyle(line).fontSize);
                while (line.scrollWidth > line.clientWidth && size > minimum) line.style.fontSize = --size + "px";
                if (line.scrollWidth > line.clientWidth) throw Error("Shorten the sharing caption: " + selector);
                return size;
            };
            const square = innerWidth === innerHeight;
            const title = fit(".question", square ? 48 : 28);
            if (fit(".line", square ? 32 : 20) >= title) throw Error("Shorten the sharing question");
        }""")
        path = output / f"{name}.{code}.png"
        page.screenshot(path=path, animations="disabled")
        print(f"{artwork['country']} {path.name} 1200x{height} · {path.stat().st_size} bytes")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", type=Path, default=IMAGES / "share")
    parser.add_argument("--unreleased-out", type=Path, help="Separate preview folder for Australia")
    args = parser.parse_args()
    if args.unreleased_out:
        preview = args.unreleased_out.resolve()
        public = (args.out, LANDING / "site", LANDING / "dist", LANDING.parent / "app")
        if any(preview.is_relative_to(root.resolve()) for root in public):
            parser.error("Keep unreleased artwork outside the public output folders")
        preview.mkdir(exist_ok=True, parents=True)
    args.out.mkdir(exist_ok=True, parents=True)
    with sync_playwright() as playwright:
        with playwright.chromium.launch(channel="chrome", args=["--enable-gpu", "--force-color-profile=srgb"]) as browser:
            page = browser.new_page(color_scheme="light", device_scale_factor=1)
            page.route("**/*", lambda route: route.continue_() if route.request.url.startswith("file:") else route.abort())
            renderer = page.evaluate("""() => {
                const gl = document.createElement("canvas").getContext("webgl");
                const debug = gl?.getExtension("WEBGL_debug_renderer_info");
                return debug ? gl.getParameter(debug.UNMASKED_RENDERER_WEBGL) : "";
            }""")
            print("Renderer", renderer)
            if not renderer or any(key in renderer.lower() for key in ("swiftshader", "llvmpipe", "software")):
                raise RuntimeError("A hardware GPU is required")
            page.goto((ARTWORK / "share.html").as_uri())
            for code, words, artwork in captions():
                output = args.unreleased_out if artwork["country"] == "AU" else args.out
                if output:
                    render(page, code, words, artwork, output)


if __name__ == "__main__":
    main()
