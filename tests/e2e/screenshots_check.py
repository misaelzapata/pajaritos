"""Screenshots of every screen of the app at phone and computer sizes, for a visual check: the welcome, the tour's
six steps, watching with a bird in front of the camera, and each tab.

usage: screenshots_check.py --url <the app> --media <folder with bird.png> [--out DIR] [--dark] [--sizes phone,...]
Writes the screenshots in --out (a new temporary folder by default) and ends with «screens in <folder>».
"""
import argparse
import pathlib
import sys
import tempfile

from playwright.sync_api import sync_playwright

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1] / "lib"))
from app_selectors import TAB_BUTTONS  # noqa: E402
from photo_camera import PHOTO_CAMERA, data_url  # noqa: E402

SIZES = {"phone": dict(viewport={"width": 390, "height": 844}, device_scale_factor=2, is_mobile=True, has_touch=True),
         "android": dict(viewport={"width": 384, "height": 720}, device_scale_factor=2.8, is_mobile=True, has_touch=True),
         "android_small": dict(viewport={"width": 360, "height": 640}, device_scale_factor=3, is_mobile=True, has_touch=True),
         "phone_side": dict(viewport={"width": 844, "height": 390}, device_scale_factor=2, is_mobile=True, has_touch=True),
         "small_phone_side": dict(viewport={"width": 667, "height": 375}, device_scale_factor=2, is_mobile=True, has_touch=True),
         "tablet_side": dict(viewport={"width": 1180, "height": 820}, device_scale_factor=2, is_mobile=True, has_touch=True),
         "computer": dict(viewport={"width": 1280, "height": 860})}


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--url", required=True)
    ap.add_argument("--media", required=True, help="a folder with bird.png, the bird shown to the camera")
    ap.add_argument("--out", default=None, help="where the screenshots go (default: a new temporary folder)")
    ap.add_argument("--dark", action="store_true", help="also take the dark theme")
    ap.add_argument("--sizes", default=",".join(SIZES), help="comma-separated subset of " + ", ".join(SIZES))
    a = ap.parse_args()
    out = pathlib.Path(a.out or tempfile.mkdtemp(prefix="screenshots_"))
    out.mkdir(parents=True, exist_ok=True)
    bird = pathlib.Path(a.media) / "bird.png"
    with sync_playwright() as p:
        browser = p.chromium.launch(channel="chrome", headless=True)
        for size in a.sizes.split(","):
            opts = SIZES[size]
            for scheme in (["light", "dark"] if a.dark else ["light"]):
                ctx = browser.new_context(color_scheme=scheme, locale="es-AR", permissions=["camera"], **opts)
                ctx.add_init_script(PHOTO_CAMERA)
                page = ctx.new_page()
                page.goto(a.url, wait_until="load")
                page.wait_for_timeout(800)
                shot = lambda name: page.screenshot(path=str(out / f"{size}_{scheme}_{name}.png"))
                shot("1_welcome")
                page.click("#welcome-help")  # «¿Cómo se usa?»: the guided tour over the real screen
                for k in range(1, 7):
                    page.wait_for_timeout(450)
                    shot(f"2_tour_{k}")
                    page.click("#tour-next")
                shot("3_watch")
                page.click("#watch-toggle")  # watching, with a bird in front of the (fake) camera
                page.wait_for_function("() => /Lista|Error/.test(document.getElementById('finder-status').textContent)", timeout=180000)
                page.evaluate("src => window.__show(src)", data_url(bird))
                page.wait_for_timeout(4000)
                shot("3b_watching")
                for tab in ("photo", "visits", "settings"):
                    page.click(TAB_BUTTONS[tab])
                    page.wait_for_timeout(300)
                    shot(f"4_{tab}")
                page.screenshot(path=str(out / f"{size}_{scheme}_5_settings_full.png"), full_page=True)
                ctx.close()
        browser.close()
    print("screens in", out)


if __name__ == "__main__":
    main()
