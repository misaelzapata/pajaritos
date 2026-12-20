"""The devices the screen walk opens the app as: a phone and a computer, in each of the three browsers.

The sizes are the 15 of the layout check. A device's first size is the one the walk is done at. The browsers are
those of guarded_browser.py, by the same names.
"""
import dataclasses

from page_starts import TIME_ZONE

PHONE_SIZES = ((390, 844), (320, 568), (360, 640), (375, 667), (412, 915), (430, 932), (568, 320), (640, 360),
               (667, 375), (844, 390), (915, 412), (768, 1024), (1024, 768))
COMPUTER_SIZES = ((1280, 800), (1920, 1080))

PHONE_USER_AGENTS = {
    "chrome": ("Mozilla/5.0 (Linux; Android 15; SM-A175M) AppleWebKit/537.36 (KHTML, like Gecko) "
               "Chrome/131.0.0.0 Mobile Safari/537.36"),
    "firefox": "Mozilla/5.0 (Android 15; Mobile; rv:133.0) Gecko/133.0 Firefox/133.0",
    "webkit": ("Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) "
               "Version/18.1 Mobile/15E148 Safari/604.1"),
}
LOCALES = {"es": "es-AR", "en": "en-US"}
# A phone has no folder picker; desktop Chrome, which plays the phone here, has one.
NO_FOLDER_PICKER = "delete window.showDirectoryPicker;"


@dataclasses.dataclass(frozen=True)
class Device:
    kind: str            # "phone" or "computer"
    browser_name: str    # one of guarded_browser.BROWSERS
    sizes: tuple
    # What the browser can do on the test computer in a throwaway profile:
    shows_camera: bool   # a <video> can show a camera stream (Linux WebKit stops the page)
    keeps_videos: bool   # a video can be stored in the database (Linux WebKit refuses)
    names_birds: bool    # the finder and the species model run on a chosen photo within the walk's patience

    @property
    def name(self):
        return f"{self.kind} in {self.browser_name}"


def devices_of(browser_name):
    """The phone and the computer of one browser."""
    able = browser_name == "chrome"
    return tuple(Device(kind, browser_name, sizes, shows_camera=able, keeps_videos=browser_name != "webkit",
                        names_birds=able)
                 for kind, sizes in (("phone", PHONE_SIZES), ("computer", COMPUTER_SIZES)))


def new_context(browser, device, language="es"):
    """A fresh profile of `device` in the started `browser`, at its first size, in the light theme."""
    width, height = device.sizes[0]
    options = {"viewport": {"width": width, "height": height}, "locale": LOCALES[language], "timezone_id": TIME_ZONE,
               "color_scheme": "light"}
    if device.kind == "phone":
        options["user_agent"] = PHONE_USER_AGENTS[device.browser_name]
        # Firefox has no phone emulation: there a phone is its size and its user agent.
        if device.browser_name != "firefox":
            options.update(is_mobile=True, has_touch=True, device_scale_factor=2)
    context = browser.new_context(**options)
    if device.kind == "phone":
        context.add_init_script(NO_FOLDER_PICKER)
    return context
