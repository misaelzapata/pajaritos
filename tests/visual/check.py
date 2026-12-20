"""Capture all public surfaces and compare lossless WebP references with pixelmatch."""
import argparse
import io
import itertools
from pathlib import Path

from PIL import Image, ImageChops
from pixelmatch.contrib.PIL import pixelmatch
from playwright.sync_api import sync_playwright

from screens import SCREENS, phone, video, viewer
from memory_guard import wait_for_memory

SIZES = {390: 844, 820: 1180, 1376: 950}
MATRIX = list(itertools.product(("calma", "vidrio"), ("es", "en"), SIZES))
BASE = Path(__file__).parent / "baselines"
CLOCK = "2026-12-16T12:00:00Z"


def compare(reference, actual, out):
    if not reference.exists():
        actual.save(out / f"{reference.stem}-missing.png")
        return "missing baseline"
    with Image.open(reference) as source:
        expected = source.convert("RGB")
    if expected.size != actual.size:
        actual.save(out / f"{reference.stem}-size.png")
        return f"size {actual.size} != {expected.size}"
    if not ImageChops.difference(expected, actual).getbbox():
        return None
    diff = Image.new("RGBA", actual.size)
    changed = pixelmatch(expected, actual, diff, threshold=0.10, includeAA=False)
    if changed > actual.width * actual.height * 0.0003:
        diff.save(out / f"{reference.stem}-diff.png")
        actual.save(out / f"{reference.stem}-actual.png")
        expected.save(out / f"{reference.stem}-expected.png")
        return f"{changed} changed pixels"


def capture(browser, case, walk, clip, args, seen, failed):
    theme, language, width = case
    prefix = f"{theme}-{language}-{width}"
    context = browser.new_context(locale="es-AR" if language == "es" else "en-US",
                                  viewport={"width": width, "height": SIZES[width]},
                                  timezone_id="UTC", color_scheme="light", service_workers="block",
                                  device_scale_factor=1, reduced_motion="reduce")
    page = context.new_page()
    page.set_default_timeout(9000)
    page.clock.set_fixed_time(CLOCK)
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))

    def shot(screen):
        name = f"{prefix}-{screen}.webp"
        print(name,flush=True)
        assert name not in seen and screen in SCREENS, name
        page.mouse.move(0, 0)
        page.evaluate("""async () => {
            await document.fonts.ready;
            await Promise.all([...document.images].filter(img => img.src && img.getClientRects().length)
                .map(img => img.decode()));
            await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        }""")
        assert page.evaluate("document.documentElement.lang").startswith(language), name
        assert not errors, errors
        raw = page.screenshot(animations="disabled", caret="hide", scale="css")
        actual = Image.open(io.BytesIO(raw)).convert("RGB")
        if args.write:
            actual.save(args.write / name, lossless=True, method=4)
        else:
            reason = compare(args.baselines / name, actual, args.out)
            if reason:
                failed.append((name, reason))
                print(name, reason, flush=True)
        seen.add(name)

    try:
        walk(page, theme, language, clip, shot)
        assert not errors, errors
    except Exception as exc:
        print(prefix, walk.__name__, errors, exc, flush=True)
        if "crash" in str(exc).lower():
            raise
        page.screenshot(path=args.out / f"{prefix}-{walk.__name__}-error.png")
        print(prefix, walk.__name__, errors, page.locator("body").inner_text()[:320], flush=True)
        raise
    finally:
        context.close()


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--baselines", type=Path, default=BASE)
    parser.add_argument("--write", type=Path, help="write new references in an empty review directory")
    args = parser.parse_args()
    args.out.mkdir(parents=True, exist_ok=True)
    if args.write:
        args.write.mkdir(parents=True, exist_ok=False)
    clip, seen, failed = video(), set(), []
    with sync_playwright() as pw:
        wait_for_memory()
        browser = pw.chromium.launch(args=["--disable-gpu", "--font-render-hinting=none"])
        try:
            for case in MATRIX:
                for walk in (phone, viewer):
                    capture(browser, case, walk, clip, args, seen, failed)
                print(case, len(seen), flush=True)
        finally:
            browser.close()
    expected = {f"{t}-{l}-{w}-{s}.webp" for t, l, w in MATRIX for s in SCREENS}
    present = {f.name for f in (args.write or args.baselines).glob("*.webp")}
    if failed or seen != expected or present != expected:
        raise SystemExit(f"Visual failures {failed}, reference mismatch {present ^ expected}, missing {expected - seen}")
    print(f"PASS {len(seen)} visual cases")


if __name__ == "__main__":
    main()
