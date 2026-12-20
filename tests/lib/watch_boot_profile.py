"""Chrome phone profile and synthetic camera for the watch startup checks."""

import base64
import json
import pathlib

PROBE = pathlib.Path(__file__).with_name("watch_boot_probe.js").read_text()
PROFILE = {
    "viewport": {"width": 390, "height": 844},
    "is_mobile": True,
    "has_touch": True,
    "device_scale_factor": 2,
    "locale": "es-AR",
    "user_agent": "Mozilla/5.0 (Linux; Android 14; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Mobile Safari/537.36",
}
SOFTWARE_GL = ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"]


def open_context(browser, photo, **options):
    photo_data = "data:image/webp;base64," + base64.b64encode(photo.read_bytes()).decode()
    context = browser.new_context(**PROFILE, **options)
    probe = PROBE.rstrip().removesuffix(";")
    context.add_init_script(f"({probe})({json.dumps(photo_data)})")
    return context
