"""Trusted mobile taps against a local copy, with synthetic media refusal and direct peer.

Run one browser at a time. Verify the installed iPhone browser separately.
Use --app landing/dist/app to exercise the same paths as the assembled release.
  python3 tests/e2e/phone_taps_check.py --browser webkit --out /tmp/taps-webkit
  python3 tests/e2e/phone_taps_check.py --browser chrome --out /tmp/taps-chrome
  python3 tests/e2e/phone_taps_check.py --app landing/dist/app --cases stale --debug on --out /tmp/taps-debug
"""
import argparse
import json
import re
from pathlib import Path
import sys
import time
from urllib.parse import urlsplit

HERE = Path(__file__).resolve()
USER_AGENT = ("Mozilla/5.0 (iPhone; CPU iPhone OS 17_7_1 like Mac OS X) AppleWebKit/605.1.15 "
              "(KHTML, like Gecko) CriOS/148.0.0.0 Mobile/15E148 Safari/604.1")
DEFAULT_SIZE = {"width": 390, "height": 844}
LANDSCAPE = {"width": 844, "height": 350}
TIMEOUT = 4500
CONTROL_CASES = ("options", "trial", "calendar", "highlights", "ranking", "player", "album", "photos", "preview", "summary")
# Opaque 64 by 64 PNG. The camera file and album file use the same synthetic bytes.
STILL = ("iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAIAAAAlC+aJAAAAeklEQVR4nO3PUQkAIBTAwFfCcsYxuSH8OITBAtxmnf11"
         "wwUNaEEDWtCAFjSgBQ1oQQNa0IAWNKAFDWhBA1rQgBY0oAUNaEEDWtCAFjSgBQ1oQQNa0IAWNKAFDWhBA1rQgBY0oAUN"
         "aEEDWtCAFjSgBQ1oQQNa0IAWPHYBK/0Q4k2vPWUAAAAASUVORK5CYII=")


def silent_clip():
    # Synthetic color and a silent track. Do not read the camera, microphone or user files.
    import base64
    import subprocess
    clip = subprocess.check_output([
        "ffmpeg", "-nostdin", "-loglevel", "error", "-f", "lavfi", "-i", "color=c=teal:s=160x120:r=30",
        "-f", "lavfi", "-i", "anullsrc=r=44100:cl=mono", "-t", "4", "-map_metadata", "-1",
        "-threads", "1", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "32k",
        "-movflags", "frag_keyframe+empty_moov", "-f", "mp4", "pipe:1",
    ], timeout=15)
    return base64.b64encode(clip).decode()


INTERRUPTIONS = ("pair_notes", "pair_credits", "pair_qr", "pair_date")
RECOVERIES = ("pair_replace", "pair_resume", "pair_same", "pair_offline")
TOUR_RACES = ("tour_country", "tour_date", "tour_filters", "tour_tools")
PAIRED = {"paired", "tour_tools", "clearance", "stale", "pending", "paired_update", *INTERRUPTIONS, *RECOVERIES}
CASES = ("paired", "settings", "scanner", "more", "downloads", "welcome", "gallery", "visits", "failed", "race", "pending", "stale",
         "ranges", "filters", "permission", "search", "pickers", "paired_update", "public_update",
         "clearance", "public_clearance", "credits_check", "false_alert", *INTERRUPTIONS, *RECOVERIES, *CONTROL_CASES, *TOUR_RACES)
VISIBLE = """selector => {
    const el = document.querySelector(selector);
    return !!(el && el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden'
        && !el.closest('[inert]'));
}"""


def load_release(app):
    """Follow the actual page entry, since a numbered build may also carry the preceding release."""
    html = (app / "index.html").read_text(encoding="utf-8")
    entries = re.findall(r'<script\b[^>]*\bsrc="((?:v[0-9]+/)?js/main\.js)"', html)
    if len(entries) != 1:
        raise ValueError("Expected one phone app entry")
    entry = Path(entries[0])
    version = re.search(r'<html\b[^>]*data-version="(v[0-9]+)"', html)
    code = entry.parent.parent
    if not version or (code != Path(".") and code.name != version.group(1)):
        raise ValueError("Phone page and entry versions disagree")
    if not (app / entry).is_file():
        raise FileNotFoundError(app / entry)
    strings = (app / code / "locales/es.js").read_text(encoding="utf-8")
    messages = json.loads(strings.split("export default", 1)[1].strip().removesuffix(";"))
    return {"version": version.group(1), "entry": entry.as_posix()}, messages


class Walk:
    def __init__(self, page, result, messages, out):
        self.out = out
        self.page = page
        self.result = result
        self.messages = messages
        self.accept = False
        self.dialogs = []
        page.on("dialog", self.dialog)
        page.on("pageerror", lambda error: result["errors"].append(str(error)))
        page.on("crash", lambda: result["errors"].append("Renderer crash"))
        page.on("response", self.response)

    def checkpoint(self, action):
        # Persist before interacting. A stuck renderer may never answer a second evaluation.
        self.result["last"] = action
        record = {"case": self.result["name"], "action": action, "completed": len(self.result["taps"])}
        path = self.out / "progress.json"
        path.with_suffix(".tmp").write_text(json.dumps(record) + "\n")
        path.with_suffix(".tmp").replace(path)

    def response(self, item):
        if item.status >= 400:
            self.result["http"].append([item.status, urlsplit(item.url).path])

    def dialog(self, dialog):
        self.dialogs.append(dialog.type)
        if self.accept:
            dialog.accept()
        else:
            dialog.dismiss()

    def wait(self, expression):
        self.page.wait_for_function("() => (" + expression + ")", timeout=TIMEOUT)

    def tap(self, selector, effect, *, target=None, dialog=None):
        self.checkpoint(selector)
        el = self.page.locator(target or selector)
        before = len(self.dialogs)
        self.accept = dialog == "accept"
        el.evaluate("(node, name) => phoneTaps.arm(node, name)", selector)
        el.tap(timeout=TIMEOUT)
        if dialog:
            assert self.dialogs[before:] == ["confirm"], (selector, self.dialogs[before:])
        self.accept = False
        self.wait(effect)
        self.page.evaluate("() => { phoneTaps.lastPaint = null; phoneTaps.painted().then(v => phoneTaps.lastPaint = v); }")
        self.wait("phoneTaps.lastPaint")
        sample = self.page.evaluate("phoneTaps.lastPaint")
        self.result["taps"].append(sample)
        assert sample["trusted"], (selector, "no trusted click")
        assert sample["afterClickMs"] < TIMEOUT, (selector, "late effect", sample)

    def opens(self, button, panel):
        self.tap(button, f"({VISIBLE})('{panel}')")

    def closes(self, button, panel):
        self.tap(button, f"!({VISIBLE})('{panel}')")

    def tab(self, name, nested=False):
        rail = "#settings-tabs" if nested else "nav.tabs"
        button = ("#settings-tab-" if nested else "#tab-") + name
        panel = ("#options-" if nested else "#panel-") + name
        self.tap(button, f"""document.querySelector('{button}').getAttribute('aria-selected') === 'true'
            && document.querySelectorAll('{rail} [aria-selected=true]').length === 1
            && ({VISIBLE})('{panel}')""")

    def group(self, name):
        self.tab(name, True)

    def pressed(self, selector):
        self.tap(selector, f"document.querySelector('{selector}').getAttribute('aria-pressed') === 'true'")

    def switch(self, selector):
        checked = self.page.locator(selector).is_checked()
        self.tap(selector, f"document.querySelector('{selector}').checked === {json.dumps(not checked)}")

    def screenshot(self, out, name):
        self.page.screenshot(path=out / (name + ".png"), timeout=TIMEOUT)

    def connected(self):
        self.tab("settings")
        self.group("connection")
        self.wait("""document.querySelector('#disconnect-phone').innerText.includes('Synthetic computer')
            && document.querySelector('#phone-tools h3').innerText.trim().length > 0""")
        self.wait("phoneTaps.peers >= 1 && phoneTaps.mediaRequests === 0")

    def qr(self, entry, error=False):
        count = self.page.evaluate("phoneTaps.mediaRequests")
        self.page.evaluate("mode => phoneTaps.mediaMode = mode", "deny" if error else "hold")
        if not error:
            self.opens(entry, "#qr-scanner-cancel")
            self.wait(f"phoneTaps.mediaRequests > {count}")
            self.closes("#qr-scanner-cancel", "#qr-scanner")
            self.wait(f"({VISIBLE})('{entry}')")
            return
        permission = json.dumps(self.messages["cameraError.cameraPermissionIsBlockedAllowAccessInThisSite"])
        self.tap(entry, f"""phoneTaps.mediaRequests > {count} &&
            [...document.querySelectorAll('{entry} + [role=status]')].some(el =>
                el.getClientRects().length && !el.closest('[inert]') &&
                getComputedStyle(el).visibility !== 'hidden' && el.innerText.includes({permission}))""")

    def settings(self):
        self.tab("settings")
        for name in ["species", "privacy", "connection", "advanced", "camera"]:
            self.group(name)
        self.opens("#setting-record-sound", "#sound-dialog")
        self.closes("#sound-cancel", "#sound-dialog")
        self.wait("!document.querySelector('#setting-record-sound').checked && !phoneTaps.mediaRequests")
        self.group("privacy")
        self.tap("#setting-keep-metadata", "!document.querySelector('#setting-keep-metadata').checked",
                 dialog="dismiss")
        self.group("advanced")
        self.switch("#setting-show-boxes")
        self.switch("#setting-show-boxes")
        self.group("appearance")
        for key, attribute, choices in [
            ("look", "appearance", "calm glass"),
            ("logo", "logo", "pixel pole-1 pole-2 pole-3 pole-4 classic pole-2"),
            ("footer", "footer", "hills plateau simple auto"),
        ]:
            for value in choices.split():
                choice = f"#{key}-{value}"
                self.tap(choice, f"""document.querySelector('{choice}').checked &&
                    document.documentElement.dataset.{attribute} === '{value}'""",
                         target=f"label:has({choice})")
        self.switch("#setting-tall-pole")
        self.switch("#setting-tall-pole")
        self.tap("#setting-transparency", """document.querySelector('#setting-transparency').value !== '35'
                && document.querySelector('#transparency-value').textContent ===
                   document.querySelector('#setting-transparency').value + '%'""")
        self.opens("#show-stats", "#stats-view")
        self.opens("#show-settings", "#settings-view")
        self.opens("#about-open", "#about-dialog")
        for name in ("privacy", "credits"):
            self.opens(f"#about-{name}-open", f"#about-{name}-dialog")
            self.closes(f"#about-{name}-close", f"#about-{name}-dialog")
        self.opens("#whats-new-open", "#whats-new-dialog")
        self.closes("#whats-new-ok", "#whats-new-dialog")
        self.closes("#about-close", "#about-dialog")
        self.page.set_viewport_size(LANDSCAPE)
        self.group("connection")
        self.group("appearance")
        self.tab("watch")
        self.page.set_viewport_size(DEFAULT_SIZE)
        self.wait("!phoneTaps.mediaRequests")

    def paired(self):
        self.connected()
        self.tap("#disconnect-phone", "!document.querySelector('#disconnect-phone').disabled", dialog="dismiss")
        self.wait("!phoneTaps.visits.some(v => v.path === '/_pairing/disconnect')")
        self.page.set_viewport_size(LANDSCAPE)
        self.tap("#disconnect-phone", f"({VISIBLE})('#disconnect-error') && !document.querySelector('#disconnect-phone').disabled",
                 dialog="accept")
        self.wait("localStorage.getItem('pajaritos-pairing-token') === 'synthetic'")
        self.page.set_viewport_size(DEFAULT_SIZE)
        self.page.evaluate("phoneTaps.disconnect = 204")
        self.tap("#disconnect-phone", f"({VISIBLE})('#joining-offline')", dialog="accept")
        self.wait("""!localStorage.getItem('pajaritos-pairing-token') && !localStorage.getItem('pajaritos-direct-home')
                   && phoneTaps.visits.filter(v => v.path === '/_pairing/disconnect' && v.method === 'POST').length === 2""")
        self.qr("#joining-scan")
        self.qr("#joining-scan", True)
        self.closes("#joining-offline", "#joining-screen")
        self.tab("watch")
        self.tab("more")

    def scanner(self):
        self.tab("settings")
        self.group("connection")
        self.wait("document.querySelector('#phone-tools').hidden")
        self.qr("#scan-computer-code")
        self.qr("#scan-computer-code", True)

    def more(self):
        self.tab("more")
        self.opens("#more-install", "#install-guide")
        self.closes("#install-finish", "#install-guide")
        for source, name in (("about", "about"), ("privacy", "about-privacy"), ("credits", "about-credits")):
            self.opens("#more-" + source, "#" + name + "-dialog")
            self.closes("#" + name + "-close", "#" + name + "-dialog")
        self.result["multivistaPath"] = self.page.locator("#more-multivista").evaluate("a => a.pathname")
        self.qr("#more-scan")
        self.qr("#more-scan", True)

    def downloads(self):
        self.tab("more")
        self.page.evaluate("""() => {
            document.addEventListener('click', event => {
                const link = event.target.closest('#more-downloads a[href]');
                if (!link) return;
                event.preventDefault();
                phoneTaps.download = [link.dataset.platform || 'web', link.getAttribute('href')].join(' ');
            }, true);
        }""")
        self.tap("#more-downloads-tab", """document.querySelector('#more-app').hidden &&
            !document.querySelector('#more-downloads').hidden &&
            document.querySelector('#more-downloads-tab').getAttribute('aria-selected') === 'true'""")
        download = json.dumps(self.messages["more.download"])
        soon = json.dumps(self.messages["more.comingSoon"])
        self.wait(f"""document.querySelector('[data-platform=mac] span').textContent === {download} &&
            document.querySelector('[data-platform=linux] span').textContent === {soon}""")
        for platform in ("windows", "mac", "linux"):
            self.tap(f"#more-downloads [data-platform={platform}]",
                     f"phoneTaps.download === '{platform} https://pajaritos.app/downloads/'")
        self.tap("#more-downloads .more-open", "phoneTaps.download === 'web https://pajaritos.app/'")
        self.tap("#more-app-tab", """document.querySelector('#more-downloads').hidden &&
            !document.querySelector('#more-app').hidden &&
            document.querySelector('#more-app-tab').getAttribute('aria-selected') === 'true'""")
        self.tab("watch")

    def welcome(self):
        self.opens("#help", "#tour")
        self.closes("#tour-next", "#tour-languages")
        self.opens("#tour-back", "#tour-languages")
        self.closes("#tour-skip", "#tour")
        self.install_steps()
        self.opens("#install-open", "#install-guide")
        self.wait("document.querySelector('#install-platform').value === 'apple'")
        self.closes("#install-finish", "#install-guide")
        self.wait("!phoneTaps.mediaRequests")
        permission = json.dumps(self.messages["cameraError.cameraPermissionIsBlockedAllowAccessInThisSite"])
        self.tap("#watch-toggle", f"""phoneTaps.mediaRequests === 1 &&
            ({VISIBLE})('#status') && document.querySelector('#status').textContent === {permission}""")
        self.tab("visits")
        self.tab("watch")

    def gallery(self):
        self.tab("identify")
        for index in (2, 3, 4, 5, 6, 1):
            selector = f"#photo-choices button:nth-child({index})"
            self.tap(selector, f"""document.querySelector('{selector}').getAttribute('aria-pressed') === 'true'
                     && document.querySelector('#photo-example-name').innerText === document.querySelector('{selector} span').innerText""")
        self.tab("species")
        self.opens("#guide-discover button:first-child", "#guide-dialog")
        self.closes("#guide-close", "#guide-dialog")
        self.opens("#guide-credits", "#guide-dialog")
        self.closes("#guide-close", "#guide-dialog")
        self.tab("visits")
        self.wait(f"({VISIBLE})('#visits-empty')")
        self.tab("watch")
        self.wait("!phoneTaps.mediaRequests")

    def visits(self):
        from visit_history_check import SEED
        self.tab("visits")
        dates = self.page.evaluate(SEED)
        self.wait("document.querySelectorAll('#visit-list .visit-card').length === 24")
        self.pressed("#show-photos")
        self.pressed("#show-videos")
        self.tap("#visit-next", "document.querySelector('#visit-page').value === '1'")
        self.tap("#visit-previous", "document.querySelector('#visit-page').value === '0'")
        self.pressed("#visit-shortcuts [data-period=today]")
        self.opens("#choose-visits", "#visit-selection-tools")
        self.tap("#visit-list .visit-card:not(.is-ineligible) .thumbnail-button",
                 "document.querySelector('#visit-list .is-chosen') !== null",
                 target="#visit-list .visit-card:not(.is-ineligible) .thumbnail-button >> nth=0")
        self.pressed("#visit-review")
        self.tap("#visit-review", "document.querySelector('#visit-review').getAttribute('aria-pressed') === 'false'")
        self.pressed("#visit-select-results")
        self.closes("#finish-selection", "#visit-selection-tools")
        for prefix in ("visit", "stats"):
            if prefix == "stats":
                self.tab("settings")
                self.opens("#show-stats", "#stats-view")
                self.pressed("#stats-weekdays")
                self.pressed("#stats-hourly")
                for ident in ("stats-numbers", "stats-archive"):
                    self.tap("#" + ident + " summary", f"document.querySelector('#{ident}').open")
                    self.tap("#" + ident + " summary", f"!document.querySelector('#{ident}').open")
            for period in ("week", "current", "today"):
                self.pressed(f"#{prefix}-shortcuts [data-period={period}]")
            self.tap(f"#{prefix}-earlier", f"document.querySelector('#{prefix}-later').disabled === false")
            self.tap(f"#{prefix}-later", f"document.querySelector('#{prefix}-later').disabled === true")
            self.opens(f"#{prefix}-shortcuts .date-pick", "#date-picker")
            self.pressed("#picker-by-week")
            self.pressed("#picker-by-day")
            self.tap("#picker-previous", f"document.querySelector('#picker-month').value === '{dates['priorMonth']}'")
            self.tap("#picker-next", f"document.querySelector('#picker-month').value === '{dates['today'][:7]}'")
            self.closes(f"#picker-days button[data-day='{dates['today']}']", "#date-picker")
            self.opens(f"#{prefix}-day-label", "#date-picker")
            self.closes("#picker-full-month", "#date-picker")

    def ranges(self):
        self.tab("settings")
        self.group("species")
        # A detector download error opens the same section automatically.
        self.page.evaluate("phoneTaps.advancedOpen = document.querySelector('#finder-advanced').open")
        self.tap("#finder-advanced summary", "document.querySelector('#finder-advanced').open !== phoneTaps.advancedOpen")
        self.tap("#finder-advanced summary", "document.querySelector('#finder-advanced').open === phoneTaps.advancedOpen")
        self.switch("#setting-name-species")
        self.switch("#setting-name-species")
        self.group("advanced")
        for key in ("min-score", "motion-sensitivity", "postroll-seconds", "start-delay-seconds"):
            self.page.evaluate(f"""phoneTaps.lastLevel =
                document.querySelector('#setting-{key}').getAttribute('aria-valuetext')""")
            self.tap("#setting-" + key, f"""(() => {{
                const slider = document.querySelector('#setting-{key}');
                return slider.value !== slider.defaultValue && slider.getAttribute('aria-valuetext') &&
                    slider.getAttribute('aria-valuetext') !== phoneTaps.lastLevel &&
                    document.querySelector('#{key}-reference').textContent.trim().length;
            }})()""")
        self.tap("#reset-ranges", """[...document.querySelectorAll('#advanced-fields input[type=range]')]
            .every(slider => slider.value === slider.defaultValue) &&
            document.querySelector('#range-note').textContent.trim().length > 0""")
        self.switch("#setting-zone-only")
        self.switch("#setting-zone-only")
        self.wait("!phoneTaps.mediaRequests")

    def filters(self):
        from visit_history_check import SEED
        self.tab("visits")
        self.page.evaluate(SEED)
        self.opens("#visit-filters", "#visit-filter-sheet")
        self.closes("#filter-close", "#visit-filter-sheet")
        self.opens("#visit-filters", "#visit-filter-sheet")
        self.closes("#filter-unconfirmed", "#visit-filter-sheet")
        self.wait("document.querySelectorAll('#visit-list .visit-card').length === 1")
        self.tap("#visit-clear", "document.querySelectorAll('#visit-list .visit-card').length === 24")
        self.pressed("#visit-shortcuts [data-period=today]")
        self.opens("#visit-filters", "#visit-filter-sheet")
        self.pressed("#species-chips [data-species=Hornero]")
        self.pressed("#saved-state-chips [data-species=unsaved]")
        self.closes("#filter-apply", "#visit-filter-sheet")
        self.wait("document.querySelectorAll('#visit-list .visit-card').length === 9")
        self.opens("#visit-filters", "#visit-filter-sheet")
        self.closes("#filter-clear", "#visit-filter-sheet")
        self.wait("document.querySelectorAll('#visit-list .visit-card').length === 24")
        self.tap("#visit-next-end", "document.querySelector('#visit-page').value === '1'")
        self.tap("#visit-previous-end", "document.querySelector('#visit-page').value === '0'")
        for button in ("close", "interval", "recent", "all"):
            self.opens("#visit-shortcuts .date-pick", "#date-picker")
            self.closes("#picker-" + button, "#date-picker")
            if button != "close":
                self.wait(f"document.querySelector('#visit-period').value === '{button}'")
        self.opens("#reel-open", "#reel-dialog")
        self.closes("#reel-close", "#reel-dialog")

    def permission(self):
        self.opens("#watch-sound-toggle", "#sound-dialog")
        self.closes("#sound-cancel", "#sound-dialog")
        self.wait("!phoneTaps.mediaRequests")
        self.opens("#watch-sound-toggle", "#sound-dialog")
        self.closes("#sound-enable", "#sound-dialog")
        self.wait("""phoneTaps.mediaRequests === 1 &&
            document.querySelector('#watch-sound-toggle').getAttribute('aria-pressed') === 'false' &&
            document.querySelector('#watch-sound-notice').textContent.trim().length > 0""")
        self.tap("#zone-toggle", """phoneTaps.mediaRequests === 2 &&
            !document.querySelector('#camera-view').classList.contains('is-marking') &&
            document.querySelector('#status').textContent.trim().length > 0""")
        self.tab("settings")
        self.group("camera")
        self.wait("!document.querySelector('#setting-record-sound').checked")

    def search(self):
        self.tab("species")
        self.wait("document.querySelectorAll('#guide-discover button').length === 12")
        self.pressed("#guide-name")
        self.pressed("#guide-recent")
        self.tap("#guide-more", "document.querySelectorAll('#guide-discover button').length === 24")
        self.opens("#guide-missing-count", "#guide-pending")
        self.tap("#guide-next", "document.querySelector('#guide-pending').childElementCount > 36")
        self.closes("#guide-missing-count", "#guide-pending")
        self.tap("#guide-search", "document.activeElement.id === 'guide-search'")
        self.page.locator("#guide-search").fill("Furnarius rufus")
        self.wait("document.querySelectorAll('#guide-discover button').length === 1")
        self.page.locator("#guide-search").fill("zzzzzzz")
        self.wait("document.querySelector('#guide-explore').hidden")
        self.page.locator("#guide-search").clear()
        self.wait("document.querySelectorAll('#guide-discover button').length === 12")

    def pickers(self):
        # Capture only the delegated file input. Do not ask the operating system for a photo.
        self.tab("identify")
        self.page.evaluate("""() => {
            document.addEventListener('click', event => {
                if (!event.target.matches('input[type=file]')) return;
                event.preventDefault();
                phoneTaps.lastFile = event.target.id;
            }, true);
        }""")
        for action, result in (("shoot", "identify-camera-file"), ("choose", "identify-file")):
            self.tap("#identify-" + action, f"phoneTaps.lastFile === '{result}'")
        self.wait("!phoneTaps.mediaRequests")
        self.tab("more")
        self.page.evaluate("""() => {
            document.addEventListener('click', event => {
                const link = event.target.closest('a[href]');
                if (!link) return;
                event.preventDefault();
                const address = new URL(link.getAttribute('href'), location.href);
                phoneTaps.lastPath = address.origin === location.origin ? address.pathname : null;
            }, true);
        }""")
        # Only v149 used the earlier address, which the site redirects to the viewer.
        self.tap("#more-multivista", """phoneTaps.lastPath === '/app/multivista/' ||
            (document.documentElement.dataset.version === 'v149' && phoneTaps.lastPath === '/multivista/')""")

    def paired_update(self):
        self.connected()
        self.wait("""localStorage.getItem('pajaritos-seen-version') === document.documentElement.dataset.version &&
            !document.querySelector('#whats-new-dialog').classList.contains('is-on')""")
        self.opens("#about-open", "#about-dialog")
        self.opens("#whats-new-open", "#whats-new-dialog")
        self.closes("#whats-new-ok", "#whats-new-dialog")
        self.closes("#about-close", "#about-dialog")
        self.tab("watch")

    def public_update(self):
        self.wait(f"({VISIBLE})('#whats-new-ok')")
        self.closes("#whats-new-ok", "#whats-new-dialog")
        self.tab("settings")
        self.group("connection")
        self.tab("watch")

    def interrupted(self, panel):
        self.connected()
        if panel == "date":
            from visit_history_check import SEED
            self.tab("visits")
            self.page.evaluate(SEED)
            self.wait("document.querySelectorAll('#visit-list .visit-card').length === 24")
            self.opens("#visit-shortcuts .date-pick", "#date-picker[open]")
        elif panel == "qr":
            self.page.evaluate("phoneTaps.mediaMode = 'hold'")
            self.opens("#scan-computer-code", "#qr-scanner-cancel")
            self.wait("phoneTaps.mediaRequests === 1")
        else:
            self.opens("#about-open", "#about-dialog")
            if panel == "notes":
                self.opens("#whats-new-open", "#whats-new-dialog")
            else:
                self.opens("#about-credits-open", "#about-credits-dialog")
        # A second same-origin document clears the shared token without switching away from the app.
        self.page.evaluate("""() => {
            const frame = document.createElement('iframe');
            frame.hidden = true;
            document.body.append(frame);
            addEventListener('storage', event => {
                if (event.key === 'pajaritos-pairing-token') phoneTaps.storageEvent = event.isTrusted;
            });
            frame.contentWindow.localStorage.removeItem('pajaritos-pairing-token');
            frame.remove();
        }""")
        self.wait(f"""phoneTaps.storageEvent && ({VISIBLE})('#joining-offline') &&
            ({VISIBLE})('#joining-scan') && document.activeElement.id === 'joining-scan' &&
            !document.querySelector('#date-picker').open && !document.querySelector('#qr-scanner.is-on')""")
        self.qr("#joining-scan")
        self.wait("document.querySelector('#joining-screen').contains(document.activeElement)")
        self.closes("#joining-offline", "#joining-screen")
        if panel in ("notes", "credits"):
            if panel == "notes":
                self.closes("#whats-new-ok", "#whats-new-dialog")
            else:
                self.closes("#about-credits-close", "#about-credits-dialog")
            self.closes("#about-close", "#about-dialog")
        self.wait("!document.querySelector('#tab-watch').closest('[inert]')")
        self.tab("watch")
        self.tab("more")

    def revoked_pairing(self):
        self.connected()
        self.page.evaluate("""async () => {
            const {multivistaFetch} = await phoneTaps.importModule('./protocol/multivista.js');
            phoneTaps.mode = await phoneTaps.importModule('./core/env.js');
            phoneTaps.denyCheck = true;
            try {
                phoneTaps.denied = (await multivistaFetch('_pairing/check')).status;
            } finally {
                phoneTaps.denyCheck = false;
            }
        }""")
        self.wait(f"""phoneTaps.denied === 401 && ({VISIBLE})('#joining-scan')
            && !!document.querySelector('#tab-watch').closest('[inert]')""")

    def pair_offline(self):
        self.revoked_pairing()
        self.page.evaluate("""() => {
            phoneTaps.savedHome = localStorage.getItem('pajaritos-direct-home');
            phoneTaps.savedToken = localStorage.getItem('pajaritos-pairing-token');
        }""")
        self.tap("#joining-offline", f"""!({VISIBLE})('#joining-screen') && !phoneTaps.mode.IS_MULTIVISTA
            && !document.querySelector('#tab-watch').closest('[inert]')
            && document.querySelector('#phone-tools').hidden && ({VISIBLE})('#tab-more')""")
        self.tab("visits")
        self.tab("watch")
        self.wait("""!phoneTaps.mediaRequests && !phoneTaps.visits.some(v => v.path === '/_pairing/disconnect')
            && !!phoneTaps.savedHome && !!phoneTaps.savedToken
            && localStorage.getItem('pajaritos-direct-home') === phoneTaps.savedHome
            && localStorage.getItem('pajaritos-pairing-token') === phoneTaps.savedToken""")

    def recover_pairing(self, route):
        self.revoked_pairing()
        self.page.evaluate("""route => {
            const token = 'pajaritos-pairing-token', home = 'pajaritos-direct-home';
            const oldToken = localStorage.getItem(token);
            const oldHome = localStorage.getItem(home);
            phoneTaps.newHome = route === 'same' ? oldHome :
                JSON.stringify({...JSON.parse(oldHome), fingerprint:'Y'.repeat(42) + 'A'});
            phoneTaps.checksSince = phoneTaps.visits.length;
            localStorage.setItem(token, 'renewed');
            localStorage.setItem(home, phoneTaps.newHome);
            // A suspended page can receive the resume notification without the storage events.
            if (route === 'storage') {
                for (const [key,oldValue] of [[home,oldHome],[token,oldToken]]) {
                    dispatchEvent(new StorageEvent('storage', {
                        key, oldValue, newValue:localStorage.getItem(key), storageArea:localStorage
                    }));
                }
            } else {
                dispatchEvent(new Event('pageshow'));
                document.dispatchEvent(new Event('visibilitychange'));
            }
        }""", route)
        linked = json.dumps(route == "same")
        self.wait(f"""!({VISIBLE})('#joining-screen') && !document.querySelector('#tab-watch').closest('[inert]')
            && phoneTaps.mode.IS_MULTIVISTA === {linked}
            && document.querySelector('#phone-tools').hidden !== {linked}
            && localStorage.getItem('pajaritos-pairing-token') === 'renewed'
            && localStorage.getItem('pajaritos-direct-home') === phoneTaps.newHome""")
        self.tab("visits")
        self.tab("watch")
        self.wait(f"""phoneTaps.mediaRequests === 0 && !phoneTaps.visits.some(v => v.path === '/_pairing/disconnect')
            && phoneTaps.visits.slice(phoneTaps.checksSince).filter(v => v.path === '/_pairing/check').length
                === ({linked} ? 1 : 0)""")

    def pair_replace(self):
        self.recover_pairing("storage")

    def pair_resume(self):
        self.recover_pairing("resume")

    def pair_same(self):
        self.recover_pairing("same")

    def pair_notes(self):
        self.interrupted("notes")

    def pair_credits(self):
        self.interrupted("credits")

    def pair_qr(self):
        self.interrupted("qr")

    def pair_date(self):
        self.interrupted("date")

    def edit(self, selector, value, effect, *, fill=False):
        self.checkpoint(selector)
        # Native options, text and date inputs use separate evidence, never a trusted tap.
        self.result["last"] = selector
        self.wait(f"({VISIBLE})({json.dumps(selector)})")
        element = self.page.locator(selector)
        element.scroll_into_view_if_needed(timeout=TIMEOUT)
        start = time.monotonic()
        if fill:
            element.fill(value, timeout=TIMEOUT)
        else:
            assert element.select_option(value=value, timeout=TIMEOUT) == [value]
        self.wait(effect)
        self.result.setdefault("edits", []).append({
            "action":selector, "kind":"fill" if fill else "select", "value":value,
            "elapsedMs":round((time.monotonic()-start)*1000),
        })

    def install_steps(self):
        self.opens("#install-button", "#install-guide")
        for platform in ("android", "mac", "computer", "apple"):
            self.edit("#install-platform", platform,
                      f"""document.querySelectorAll('#install-steps [data-device]:not([hidden])').length === 1 &&
                      !document.querySelector('#install-steps [data-device={platform}]').hidden""")
        self.closes("#install-finish", "#install-guide")
        self.tap("#install-dismiss", """localStorage.getItem('pajaritos-install-dismissed') === '1' &&
            !document.querySelector('#install-hint.is-on') && document.activeElement.id === 'install-open'""")

    def options(self):
        settings = "JSON.parse(localStorage.getItem('pajaritos-settings'))"
        self.pressed("#example-pause")
        self.tap("#example-pause", "document.querySelector('#example-pause').getAttribute('aria-pressed') === 'false'")
        self.tap("#zone-clear", f"document.querySelector('#zone-clear').hidden && !{settings}.zones.portrait")
        self.tap("#full-screen-toggle", "document.fullscreenElement === document.documentElement")
        self.tap("#full-screen-toggle", "!document.fullscreenElement && phoneTaps.windows.join(',') === 'HTML,exit'")
        self.page.set_viewport_size({"width":1180, "height":820})
        for style, theme in (("calm", "light"), ("glass", "dark")):
            self.tap("#appearance-" + style, f"""document.documentElement.dataset.appearance === '{style}' &&
                document.documentElement.dataset.theme === '{theme}' &&
                document.querySelector('#look-{style}').checked && {settings}.theme === '{theme}'""")
        self.page.set_viewport_size(DEFAULT_SIZE)
        self.tab("settings")
        self.group("appearance")
        for theme in ("auto", "light", "dark"):
            self.edit("#setting-theme", theme,
                      f"document.documentElement.dataset.theme === '{theme}' && {settings}.theme === '{theme}'")
        for code, lang in (("en", "en-US"), ("ja", "ja-JP"), ("es", "es-AR")):
            self.tap(f"#language-card [data-language={code}]",
                     f"document.documentElement.lang === '{lang}' && {settings}.language === '{code}'")
        self.opens("#country-find", "#country-search")
        self.edit("#country-search", "zzzzz", "!document.querySelector('#country-empty').hidden", fill=True)
        self.closes("#country-close", "#country-dialog")
        self.opens("#country-find", "#country-search")
        self.edit("#country-search", "japon", """document.querySelectorAll('#country-results [role=option]').length === 1
            && !!document.querySelector('#country-option-JP')""", fill=True)
        self.tap("#country-option-JP", f"""!document.querySelector('#country-dialog').open &&
            {settings}.country === 'JP' && document.querySelector('#setting-country').value === 'JP'""")
        self.opens("#country-find", "#country-search")
        self.wait("document.activeElement.id === 'country-search'")
        self.edit("#country-search", "AR", """document.querySelector('#country-results [role=option]').id === 'country-option-AR'
            && document.querySelector('#country-search').getAttribute('aria-activedescendant') === 'country-option-AR'""",
                  fill=True)
        self.wait("document.activeElement.id === 'country-search'")
        self.page.keyboard.press("Enter")
        self.wait(f"""!document.querySelector('#country-dialog').open && {settings}.country === 'AR'
            && document.activeElement.id === 'country-find'
            && document.querySelector('#language-card .country-picker select').value === 'AR'
            && document.querySelector('#setting-country').value === 'AR'""")
        for country in ("JP", "AR"):
            self.edit("#language-card .country-picker select", country,
                      f"{settings}.country === '{country}' && document.querySelector('#setting-country').value === '{country}'")
        self.group("camera")
        for seconds in ("0", "30", "120", "300", "60"):
            notice = ("settings.keepsRecordingWhileTheBirdsStayAVeryLong" if seconds == "0"
                      else "settings.ifTheBirdStaysLongerItGoesOnIn")
            self.edit("#setting-max-visit-seconds", seconds, f"""{settings}.maxVisitSeconds === '{seconds}' &&
                document.querySelector('#max-visit-notice').textContent === {json.dumps(self.messages[notice])}""")
        for source in ("rear", "front", ""):
            self.edit("#setting-camera-id", source, f"{settings}.cameraId === '{source}'")
        active_section = "camera"
        for section, setting, key, first in (
            ("camera", "sharp-photos", "sharpPhotos", False),
            ("camera", "slow-motion", "slowMotion", False),
            ("advanced", "full-screen-while-watching", "fullScreenWhileWatching", True),
            ("privacy", "skip-pets", "skipPets", False),
            ("privacy", "check-at-end", "checkAtEnd", True),
            ("species", "argentina-only", "argentinaOnly", False),
        ):
            if section != active_section:
                self.group(section)
                active_section = section
            for value in (first, not first):
                self.tap("#setting-" + setting, f"""document.querySelector('#setting-{setting}').checked === {json.dumps(value)}
                    && {settings}.{key} === {json.dumps(value)}""")
        for model in ("ar", "aiy", "auto"):
            self.edit("#setting-species-model-id", model, f"{settings}.speciesModelId === '{model}'")
        self.group("privacy")
        self.tap("#ignored-spots-forget", f"""document.querySelector('#ignored-spots-row').hidden &&
            !{settings}.ignoredSpots.portrait.length && !{settings}.notBirdSpots.landscape.length""")
        self.wait(f"{settings}.skipPets && !{settings}.keepMetadata && !phoneTaps.mediaRequests")
        self.tab("watch")

    def trial(self):
        self.tab("settings")
        self.group("species")
        self.wait("document.querySelector('#finder-list [data-id=tuned] [data-action=download]')")
        self.tap("#finder-device", f"""document.querySelector('#finder-result').textContent ===
            {json.dumps(self.messages['settings.finderDownloadFirst'])} &&
            document.querySelector('#finder-list').getAttribute('aria-busy') === 'false'""")
        if not self.page.locator("#finder-advanced").evaluate("details => details.open"):
            self.tap("#finder-advanced summary", "document.querySelector('#finder-advanced').open")
        # The tuned detector could already have reported a failed background download.
        self.page.evaluate("phoneTaps.refusedWeights = 0")
        self.tap("#finder-list [data-id=tuned] [data-action=download]", """
            phoneTaps.refusedWeights > 0 && document.querySelector('#finder-list [data-id=tuned] [role=alert]') &&
            document.querySelector('#finder-list [data-id=tuned] [data-action=download]:not(:disabled)')""")
        self.tap("#finder-list [data-id=basic] .finder-option-title", """
            document.querySelector('#setting-finder-id').value === 'basic' &&
            JSON.parse(localStorage.getItem('pajaritos-settings')).finderId === 'basic' &&
            document.querySelector('#finder-list [data-id=basic].is-selected')""")
        self.tap("#finder-device", f"""document.querySelector('#finder-result').textContent ===
            {json.dumps(self.messages['settings.finderUnavailable'])} &&
            !document.querySelector('#finder-device').disabled""")
        self.group("camera")
        self.tap("#device-test-start", """document.querySelector('#device-test-results .is-failed') &&
            !document.querySelector('#device-test-verdict').hidden &&
            document.querySelector('#device-test-verdict').classList.contains('is-failed') &&
            !document.querySelector('#device-test-start').disabled && !document.querySelector('#finder-device').disabled""")
        self.page.evaluate("""() => {
            phoneTaps.listRequests = 0;
            const active = {postMessage(_request, [port]) {
                port.postMessage(++phoneTaps.listRequests > 1);
                port.close();
            }};
            Object.defineProperty(navigator, 'serviceWorker', {configurable:true, value:{ready:Promise.resolve({active})}});
        }""")
        self.group("species")
        self.switch("#setting-name-species")
        self.group("appearance")
        self.wait("phoneTaps.listRequests === 1 && !document.querySelector('#country-problem').hidden")
        self.tap("#country-retry", "phoneTaps.listRequests === 2 && document.querySelector('#country-problem').hidden")
        self.tab("watch")
        self.wait("!phoneTaps.mediaRequests")

    def calendar(self):
        from visit_history_check import SEED
        self.tab("visits")
        dates = self.page.evaluate(SEED)
        self.wait("document.querySelector('#visit-page').options.length === 100")
        self.edit("#visit-page", "99", """document.querySelector('#visit-next').disabled &&
            [...document.querySelectorAll('#visit-list .visit-card')].at(-1)._c.id === 2400""")
        self.edit("#visit-page", "0", "document.querySelector('#visit-previous').disabled")
        self.opens("#visit-shortcuts .date-pick", "#date-picker[open]")
        self.edit("#picker-month", dates["priorMonth"], f"""!document.querySelector('#picker-next').disabled &&
            [...document.querySelectorAll('#picker-days [data-day]')].some(b => b.dataset.day.startsWith('{dates['priorMonth']}'))""")
        self.closes("#picker-full-month", "#date-picker[open]")
        self.wait(f"document.querySelector('#visit-month').value === '{dates['priorMonth']}'")
        self.edit("#visit-month", dates["today"][:7], "document.querySelector('#visit-period').value === 'current'")
        self.opens("#visit-shortcuts .date-pick", "#date-picker[open]")
        self.closes("#picker-interval", "#date-picker[open]")
        self.edit("#visit-from", dates["today"],
                  "document.querySelector('#visit-page').options.length === 2", fill=True)
        self.edit("#visit-through", dates["previous"], f"""!document.querySelector('#visit-order-notice').hidden &&
            document.querySelector('#visit-from').value === '{dates['previous']}' &&
            document.querySelector('#visit-through').value === '{dates['today']}'""", fill=True)
        self.tap("#visit-clear", "document.querySelector('#visit-page').options.length === 100")
        self.opens("#visit-filters", "#visit-filter-sheet[open]")
        self.tap("#species-filter-search", "document.activeElement.id === 'species-filter-search'")
        self.edit("#species-filter-search", "zzz", "!document.querySelector('#filter-empty').hidden", fill=True)
        self.edit("#species-filter-search", "hórn", """document.querySelector('#filter-empty').hidden &&
            !document.querySelector('#species-chips [data-species=Hornero]').hidden &&
            document.querySelector('#species-chips [data-species=Benteveo]').hidden""", fill=True)
        self.closes("#filter-close", "#visit-filter-sheet[open]")
        self.page.set_viewport_size({"width":1180, "height":820})
        self.tap("#visit-only-unconfirmed", """document.querySelectorAll('#visit-list .visit-card').length === 1 &&
            document.querySelector('#visit-list .visit-card')._c.unconfirmed""")
        self.tap("#visit-clear", "document.querySelector('#visit-page').options.length === 100")
        self.pressed("#visit-shortcuts [data-period=today]")
        for kind, option, count in (("species", "Hornero", 15), ("saved", "unsaved", 19)):
            holder = "species-chips" if kind == "species" else "saved-state-chips"
            self.opens("#visit-open-" + kind, "#visit-filter-sheet[open]")
            self.tap(f"#{holder} [data-species={option}]", f"""!document.querySelector('#visit-filter-sheet').open &&
                document.querySelectorAll('#visit-list .visit-card').length === {count}""")
            self.tap("#visit-clear-" + kind, f"""document.activeElement.id === 'visit-open-{kind}' &&
                document.querySelectorAll('#visit-list .visit-card').length === 24""")
        self.page.set_viewport_size(DEFAULT_SIZE)

    def highlights(self):
        from visit_history_check import SEED
        self.tab("visits")
        dates = self.page.evaluate(SEED)
        self.opens("#reel-open", "#reel-dialog")
        self.edit("#reel-day", dates["previous"], "document.querySelector('#reel-info').textContent.includes('12 ')")
        self.edit("#reel-day", dates["today"], "document.querySelector('#reel-info').textContent.includes('30 ')")
        self.pressed("#reel-species button:nth-child(2)")
        self.pressed("#reel-species button:first-child")
        for key, values in (("speed", ["1", "2", "8", "4"]), ("seconds", ["5", "20"])):
            for value in values:
                self.page.evaluate("phoneTaps.info = document.querySelector('#reel-info').textContent")
                self.edit("#reel-" + key, value, "phoneTaps.info !== document.querySelector('#reel-info').textContent")
        # A phone without captureStream must decline immediately and permit a clean exit.
        self.page.evaluate("""() => Object.defineProperty(document.querySelector('#reel-canvas'),
            'captureStream', {value:undefined, configurable:true}) && true""")
        self.tap("#reel-create", f"""document.querySelector('#reel-info').textContent ===
            {json.dumps(self.messages['photo.thisBrowserCanTMakeVideos'])} &&
            document.querySelector('#reel-save').hidden && document.querySelector('#reel-progress').hidden""")
        self.closes("#reel-close", "#reel-dialog")

    def ranking(self):
        self.tab("visits")
        self.page.evaluate("""async () => {
            const {visits, visitsLoadPromise} = await phoneTaps.importModule('./storage/visit-store.js');
            await visitsLoadPromise;
            if (visits.length) throw Error('Expected empty visit store');
            for (let i = 1; i <= 7; i++) {
                visits.push({id:i, recordedAt:Date.now()-1000*i, thumb:'img/examples/rufous-hornero-573966082.webp',
                    durationSeconds:6, species:{es:'Ave '+i, en:'Bird '+i, sci:'Species '+i, sure:true},
                    photos:[], extras:[], otherSpecies:[], blob:new Blob([], {type:'video/mp4'}), metadataStripped:true,
                    saved:'photos'});
            }
            const {renderVisitsNow} = await phoneTaps.importModule('./screens/visits-list.js');
            renderVisitsNow();
        }""")
        self.tab("settings")
        self.opens("#show-stats", "#stats-view")
        for value, count in (("true", 7), ("false", 5)):
            self.tap("#stats-more", f"""document.querySelector('#stats-more').getAttribute('aria-expanded') === '{value}'
                && document.querySelectorAll('#stats-ranking .stats-bird').length === {count}""")
        self.tap("#stats-ranking button:first-child", """document.querySelector('#tab-visits').getAttribute('aria-selected') === 'true'
            && document.querySelectorAll('#visit-list .visit-card').length === 1""")

    def load_clip(self):
        self.tab("visits")
        self.page.evaluate("""async ({clip, still}) => {
            const {visits, visitsLoadPromise} = await phoneTaps.importModule('./storage/visit-store.js');
            await visitsLoadPromise;
            if (visits.length || !phoneTaps.isolated() || !phoneTaps.shares) throw Error('Fresh isolated context required');
            const bytes = data => Uint8Array.from(atob(data), c => c.charCodeAt(0));
            const box = {x:0.2, y:0.3, w:0.3, h:0.4};
            const photo = new Blob([bytes(still)], {type:'image/png'});
            const blob = new Blob([bytes(clip)], {type:'video/mp4'});
            const sample = {id:1, recordedAt:Date.now(), durationSeconds:4, fps:30, audioTracks:1, blob, photo,
                species:{es:'Hornero', en:'Rufous Hornero', sci:'Furnarius rufus', sure:true},
                thumb:'data:image/png;base64,' + still, metadataStripped:true,
                saved:false, photos:[], extras:[], otherSpecies:[], looks:[0, 2, 3.9].map(t => ({t,kind:'sure',box}))};
            visits.push(sample);
            const {renderVisitsNow} = await phoneTaps.importModule('./screens/visits-list.js');
            renderVisitsNow();
            phoneTaps.sample = sample;
        }""", {"clip":silent_clip(), "still":STILL})
        self.wait("document.querySelectorAll('#visit-list .visit-card').length === 1")

    def cancelled_share(self, button, count, mime):
        self.tap(button, f"""phoneTaps.shares.length === {count} && phoneTaps.shares.at(-1).length === 1 &&
            phoneTaps.shares.at(-1)[0].type === '{mime}' && phoneTaps.shares.at(-1)[0].length > 0 &&
            !phoneTaps.downloads && phoneTaps.sample.saved === false""")

    def player(self):
        self.load_clip()
        self.opens("#visit-list .visit-card .actions button:first-child", "#visit-dialog")
        self.wait("""document.querySelector('#visit-video').readyState >= 1 &&
            document.querySelector('#visit-video').duration > 3 && !document.querySelector('#frame-forward').disabled""")
        video = "document.querySelector('#visit-video')"
        self.tap("#visit-sound", f"{video}.muted && document.querySelector('#visit-sound').getAttribute('aria-pressed') === 'false'")
        self.tap("#video-play", f"!{video}.paused && document.querySelector('#frame-forward').disabled")
        self.tap("#video-play", f"{video}.paused && !document.querySelector('#frame-forward').disabled")
        self.tap("#visit-sound", f"!{video}.muted && document.querySelector('#visit-sound').getAttribute('aria-pressed') === 'true'")
        for key, speed in (("slow", 0.5), ("normal", 1)):
            self.tap("#speed-" + key, f"""{video}.playbackRate === {speed} &&
                document.querySelector('#speed-{key}').getAttribute('aria-pressed') === 'true'""")
        self.tap("#video-timeline", f"Math.abs({video}.currentTime / {video}.duration - 0.5) < 0.08 && !{video}.seeking")
        for name, direction in (("back", -1), ("forward", 1)):
            self.page.evaluate("phoneTaps.beforeStep = document.querySelector('#visit-video').currentTime")
            self.tap("#frame-" + name, f"""!{video}.seeking && {video}.paused &&
                Math.abs(({video}.currentTime - phoneTaps.beforeStep) * 30 - ({direction})) < 0.2""")
        self.tap("#video-track", """document.querySelector('#video-track').getAttribute('aria-pressed') === 'true' &&
            !document.querySelector('#visit-track').hidden""")
        self.tap("#video-track", """document.querySelector('#video-track').getAttribute('aria-pressed') === 'false' &&
            document.querySelector('#visit-track').hidden""")
        self.tap("#video-full-screen", "document.fullscreenElement?.id === 'visit-player'")
        self.tap("#video-full-screen", "!document.fullscreenElement && phoneTaps.windows.join(',') === 'visit-player,exit'")
        self.cancelled_share("#visit-save", 1, "video/mp4")
        self.tap("#video-play", f"!{video}.paused")
        self.closes("#visit-close", "#visit-dialog")
        self.wait(f"{video}.paused && !document.querySelector('#tab-watch').closest('[inert]')")

    def check_preview(self, card):
        selector = "#visit-list ." + card + "-card .thumbnail-button"
        self.checkpoint(selector)
        button = self.page.locator(selector)
        button.scroll_into_view_if_needed(timeout=TIMEOUT)
        # The synthetic thumbnail is a known PNG. A clickable black rectangle alone is insufficient.
        first = button.bounding_box(timeout=TIMEOUT)
        self.wait(f"""(() => {{
            const image = document.querySelector('{selector} img');
            return image?.complete && image.naturalWidth > 0 && image.naturalHeight > 0 &&
                !image.parentElement.hasAttribute('data-preview') && ({VISIBLE})('{selector} img');
        }})()""")
        last = button.bounding_box(timeout=TIMEOUT)
        assert first and last, (selector, first, last)
        self.result.setdefault("previews", []).append({"selector": selector, "before": first, "after": last})
        assert last["width"] >= 44 and last["height"] >= 44, (selector, last)
        assert abs(last["width"] * 0.75 - last["height"]) <= 2, (selector, last)
        assert all(abs(first[key] - last[key]) <= 1 for key in first), (selector, first, last)

    def album(self):
        self.load_clip()
        self.check_preview("visit")
        self.opens("#visit-list .visit-card .thumbnail-button", "#photo-dialog")
        self.cancelled_share("#photo-save", 1, "image/png")
        self.closes("#photo-close", "#photo-dialog")
        self.pressed("#show-photos")
        self.check_preview("photo")
        self.opens("#visit-list .photo-card .thumbnail-button", "#photo-dialog")
        self.closes("#photo-close", "#photo-dialog")
        self.pressed("#show-videos")
        self.cancelled_share("#visit-list .visit-card .save-button", 2, "video/mp4")
        self.cancelled_share("#save-pending", 3, "video/mp4")
        self.wait("!document.querySelector('#save-pending').disabled && !phoneTaps.mediaRequests")
        self.tap("#visit-list .visit-card .actions button:last-child", """
            document.querySelector('#visit-list .visit-card .actions button:last-child').dataset.armed === '1'""")
        self.tab("settings")
        self.group("advanced")
        # Exercise the warning only. No destructive confirmation.
        self.tap("#delete-saved", f"""document.querySelector('#space-used').textContent ===
            {json.dumps(self.messages['settings.noSavedVisitsToDeleteOnesYouOnlyShared'])}""")
        self.tap("#delete-all", "document.querySelector('#delete-all').dataset.armed === '1'")
        self.tab("visits")
        self.wait("document.querySelector('#visit-list .visit-card')._c === phoneTaps.sample && !phoneTaps.sample.saved")

    def photos(self):
        import base64
        self.tab("identify")
        # Input files are supplied in memory. The pickers journey separately verifies their delegate buttons.
        for selector in ("#identify-file", "#identify-camera-file"):
            self.result["last"] = selector
            self.page.locator(selector).set_input_files({
                "name":"synthetic.png", "mimeType":"image/png", "buffer":base64.b64decode(STILL),
            }, timeout=TIMEOUT)
            self.wait("""!document.querySelector('#photo-return').hidden &&
                document.querySelector('#identify-canvas').width > 0""")
            self.result.setdefault("edits", []).append({"action":selector,"kind":"file"})
            self.tap("#photo-return", """document.querySelector('#identify-view').hidden &&
                document.querySelector('#photo-return').hidden && !document.querySelector('#identify-canvas').width""")
        self.wait("!phoneTaps.mediaRequests")

    def preview(self):
        # Seed the floating-preview layout while leaving the camera and watch loop off.
        self.page.evaluate("""() => {
            const frame = document.querySelector('#camera-view');
            frame.classList.add('is-watching','has-camera');
            phoneTaps.returned = 0;
            frame.addEventListener('click', e => {
                if (e.target.closest('#back-to-watch')) phoneTaps.returned++;
            });
        }""")
        for index, name in enumerate(("visits", "settings"), start=1):
            self.tab(name)
            self.tap("#back-to-watch", f"""phoneTaps.returned === {index} &&
                document.querySelector('#tab-watch').getAttribute('aria-selected') === 'true' &&
                document.querySelector('#back-to-watch').hidden""")
        self.wait("!phoneTaps.mediaRequests && !document.querySelector('#camera-video').srcObject")

    def summary(self):
        # The synthetic recorder returns the synthetic MP4. The app still builds the reel, strips
        # metadata, handles cancellation and invalidates the previous result when choices change.
        self.load_clip()
        self.opens("#reel-open", "#reel-dialog")
        self.tap("#reel-create", """!document.querySelector('#reel-progress').hidden &&
            document.querySelector('#reel-create').disabled""")
        self.result["last"] = "summary ready"
        self.page.wait_for_function("""() => phoneTaps.reelStopped && !document.querySelector('#reel-save').hidden &&
            !document.querySelector('#reel-video').hidden && !document.querySelector('#reel-create').disabled""",
                                    timeout=15000)
        self.cancelled_share("#reel-save", 1, "video/mp4")
        self.edit("#reel-speed", "2", """document.querySelector('#reel-save').hidden &&
            document.querySelector('#reel-video').hidden && !document.querySelector('#reel-video').hasAttribute('src')""")
        self.closes("#reel-close", "#reel-dialog")

    def credits_check(self):
        self.tab("settings")
        self.group("advanced")
        error = json.dumps(self.messages["settings.iCouldnTReachTheAppSSiteSo"])
        self.tap("#clean-update", f"""!document.querySelector('#clean-update').disabled &&
            document.querySelector('#clean-update-notice').innerText.includes({error})""")
        self.opens("#about-open", "#about-dialog")
        self.opens("#about-credits-open", "#about-credits-dialog")
        link = '#about-credits-dialog a[href="licencias.html"]'
        self.page.evaluate("""selector => {
            const anchor = document.querySelector(selector);
            anchor.addEventListener('click', async event => {
                event.preventDefault();
                if (!event.isTrusted || anchor.target !== '_blank' || !anchor.relList.contains('noopener')) return;
                const response = await fetch(anchor.href);
                phoneTaps.creditsLoaded = response.ok && (await response.text()).includes('<title>');
            }, {once: true});
        }""", link)
        self.tap(link, "phoneTaps.creditsLoaded")
        self.closes("#about-credits-close", "#about-credits-dialog")
        self.closes("#about-close", "#about-dialog")
        self.tab("watch")

    def false_alert(self):
        # Simulate one false positive on the empty preview. No camera, prediction or saved media.
        self.page.evaluate("""async () => {
            const guard = await phoneTaps.importModule('./privacy/people-guard.js');
            const now = Date.now();
            guard.addBlocker({name:'person', x:128, y:144, w:256, h:72, t:now});
            guard.noteBlockersUntil(now + 4000);
            document.querySelector('#camera-view').classList.add('has-camera');
            document.querySelector('#nobody-here').hidden = !guard.isGuardActive();
            phoneTaps.spotCleared = () => !guard.blockers.length && !guard.isGuardActive() && !guard.guardOffUntil;
        }""")
        settings = "JSON.parse(localStorage.getItem('pajaritos-settings'))"
        self.tap("#nobody-here", f"""document.querySelector('#nobody-here').hidden && phoneTaps.spotCleared() &&
            {settings}.ignoredSpots.landscape.length === 1 && {settings}.ignoredSpots.landscape[0].x === 0.1""")
        self.tab("settings")
        self.group("privacy")
        self.tap("#ignored-spots-forget", f"""document.querySelector('#ignored-spots-row').hidden &&
            !{settings}.ignoredSpots.landscape.length && phoneTaps.spotCleared() && !phoneTaps.mediaRequests""")

    # The last two shapes model a 13-inch iPad landscape with and without visible browser bars.
    CLEARANCE_SIZES = ((320, 640), (390, 844), (768, 1024), (844, 350), (1376, 920), (1376, 1032))

    def geometry(self, *selectors, align=None):
        # Sample the whole group before Playwright can scroll any of its targets into view.
        # A control below the fold can be reached by scrolling. A floating camera over it is a different issue.
        self.result["last"] = "geometry " + ", ".join(selectors)
        sample = self.page.evaluate("""([selectors, align]) => {
            if (align) document.querySelector(selectors[0]).scrollIntoView({
                block:align, inline:'nearest', behavior:'instant'
            });
            const viewport = window.visualViewport;
            const left = viewport?.offsetLeft ?? 0, top = viewport?.offsetTop ?? 0;
            const width = viewport?.width ?? innerWidth, height = viewport?.height ?? innerHeight;
            const controls = selectors.map(selector => {
                const el = document.querySelector(selector);
                let rect = el.getBoundingClientRect();
                if (selector === '#phone-tools h3') {
                    const title = document.createRange();
                    title.selectNodeContents(el);
                    rect = title.getBoundingClientRect();
                }
                const style = getComputedStyle(el);
                const invalid = !rect.width || !rect.height || !!el.closest('[inert]') || !!el.disabled ||
                    style.visibility !== 'visible' || Number(style.opacity) === 0;
                const cx = rect.left + rect.width / 2, cy = rect.top + rect.height / 2;
                const inset = Math.min(22, rect.width / 3);
                const points = [[cx,cy], [rect.left+inset,cy], [rect.right-inset,cy], [cx,rect.bottom-2]];
                const hits = points.map(([x,y]) => {
                    if (x < left || x >= left + width || y < top || y >= top + height) return 'outside';
                    const hit = document.elementFromPoint(x, y);
                    if (el.contains(hit)) return 'ok';
                    if (hit?.closest('nav.tabs') && !el.closest('nav.tabs')) return 'tab-bar';
                    return hit?.closest('[id]')?.id || hit?.localName || 'none';
                });
                const pinned = selector === '#back-to-watch' || el.closest('nav.tabs, dialog[open]');
                const blocked = invalid || hits.some(hit =>
                    hit !== 'ok' && (align || pinned || !['outside','tab-bar'].includes(hit)));
                return {selector, rect:[rect.left,rect.top,rect.width,rect.height].map(Math.round), hits, blocked};
            });
            return {phase:align || 'initial', size:[innerWidth,innerHeight],
                viewport:[left,top,width,height].map(Math.round), scrollY, controls};
        }""", [list(selectors), align])
        self.result.setdefault("geometry", []).append(sample)

    def check_geometry(self):
        # Keep every size in the report even if scrolling later cleared a bad initial hit.
        failures = [(s["size"], s["phase"], c["selector"], c["hits"])
                    for s in self.result["geometry"] for c in s["controls"] if c["blocked"]]
        assert not failures, failures[:5]

    def clearance(self):
        # Exercise a real QR open/cancel and dismiss the disconnect confirmation at every size.
        self.page.evaluate("document.querySelector('#camera-view').classList.add('is-watching','has-camera')")
        for count, (width, height) in enumerate(self.CLEARANCE_SIZES, 1):
            self.page.set_viewport_size({"width": width, "height": height})
            self.tab("settings")
            self.geometry("#settings-tab-connection", "#back-to-watch")
            self.group("connection")
            self.wait("""document.querySelector('#disconnect-phone').innerText.includes('Synthetic computer')
                && document.querySelector('#phone-tools h3').innerText.trim() && phoneTaps.peers >= 1""")
            self.geometry("#phone-tools h3", "#scan-computer-code", "#disconnect-phone")
            self.geometry("#scan-computer-code", align="end")
            self.qr("#scan-computer-code")
            self.geometry("#disconnect-phone", align="end")
            self.tap("#disconnect-phone", "!document.querySelector('#disconnect-phone').disabled", dialog="dismiss")
            self.wait(f"""phoneTaps.mediaRequests === {count} && !phoneTaps.visits.some(v =>
                v.path === '/_pairing/disconnect') && localStorage.getItem('pajaritos-pairing-token') === 'synthetic'""")
            self.group("camera")
            self.tab("watch")
        self.check_geometry()

    def public_clearance(self):
        # More is available in the public, unpaired app only. Start each size on Watch.
        self.page.evaluate("document.querySelector('#camera-view').classList.add('is-watching','has-camera')")
        for count, (width, height) in enumerate(self.CLEARANCE_SIZES, 1):
            self.page.set_viewport_size({"width": width, "height": height})
            self.geometry("#tab-more")
            self.tab("more")
            self.geometry("#more-app-tab", "#more-downloads-tab", "#more-scan", "#back-to-watch")
            self.geometry("#more-scan", align="center")
            self.qr("#more-scan")
            self.tab("settings")
            self.geometry("#settings-tab-appearance")
            self.group("appearance")
            self.geometry("#country-find")
            self.geometry("#country-find", align="center")
            self.opens("#country-find", "#country-search")
            self.geometry("#country-search", "#country-close")
            self.closes("#country-close", "#country-dialog")
            self.wait(f"""phoneTaps.mediaRequests === {count} && document.activeElement.id === 'country-find'
                && !document.activeElement.closest('[inert]') && !phoneTaps.peers""")
            self.group("camera")
            self.tab("watch")
        self.check_geometry()

    def observe_debug(self):
        self.page.evaluate("""async () => {
            phoneTaps.flags = await phoneTaps.importModule('./core/flags.js');
        }""")
        self.wait("typeof phoneTaps.flags.debugEnabled === 'boolean'")

    def failed(self):
        self.observe_debug()
        self.opens("#tab-settings", "#toast.is-on")
        before, after = self.messages["status.couldNotOpenScreenBecause"].split("{reason}")
        simple = json.dumps(self.messages["status.couldNotOpenScreen"])
        self.wait(f"""(() => {{
            const message = document.querySelector('#toast-text').textContent;
            const prefix = {json.dumps(before)}, suffix = {json.dumps(after)};
            const detailed = message.startsWith(prefix) && message.endsWith(suffix) &&
                message.slice(prefix.length, message.length - suffix.length).trim().length > 0;
            return (phoneTaps.flags.debugEnabled ? detailed : message === {simple}) && ({VISIBLE})('#toast-action')
                && document.querySelector('#toast-action').innerText.trim()
                && !document.querySelector('#tab-settings').hasAttribute('aria-busy')
                && document.querySelector('#tab-watch').getAttribute('aria-selected') === 'true';
        }})()""")
        self.closes("#toast-action", "#toast")
        self.tab("visits")
        self.tab("watch")

    def finish_delayed_tour(self, release):
        # Resolve the held module before testing the control the person chose in the meantime.
        release()
        self.page.evaluate("""async () => {
            await phoneTaps.importModule('./screens/tour.js');
            await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        }""")
        self.wait("""document.querySelector('#tour').hidden &&
            !document.querySelector('#help').hasAttribute('aria-busy') &&
            !document.querySelector('dialog[open][inert]') && !phoneTaps.mediaRequests""")

    def tour_picker(self, release, opener, picker, close):
        self.tap("#help", "phoneTaps.event !== null")
        self.opens(opener, picker)
        self.finish_delayed_tour(release)
        self.wait(f"document.querySelector('{picker}').open && ({VISIBLE})('{close}')")
        self.closes(close, picker)
        self.opens("#help", "#tour")
        self.closes("#tour-skip", "#tour")
        self.tab("visits")

    def tour_country(self, release):
        self.tab("settings")
        self.group("appearance")
        self.tour_picker(release, "#country-find", "#country-dialog", "#country-close")

    def tour_date(self, release):
        from visit_history_check import SEED
        self.tab("visits")
        self.page.evaluate(SEED)
        self.tour_picker(release, "#visit-shortcuts .date-pick", "#date-picker", "#picker-close")

    def tour_filters(self, release):
        from visit_history_check import SEED
        self.tab("visits")
        self.page.evaluate(SEED)
        self.tour_picker(release, "#visit-filters", "#visit-filter-sheet", "#filter-close")

    def tour_tools(self, release):
        self.tap("#help", "phoneTaps.event !== null")
        self.connected()
        self.finish_delayed_tour(release)
        self.wait(f"({VISIBLE})('#disconnect-phone')")
        self.tab("visits")
        self.tab("watch")

    def race(self, release):
        self.tap("#tab-settings", """phoneTaps.event !== null &&
            document.querySelector('#tab-settings').getAttribute('aria-busy') === 'true'""")
        self.tab("visits")
        self.wait("!document.querySelector('#tab-settings').hasAttribute('aria-busy')")
        release()
        self.wait("document.querySelector('#public-settings').hidden === false")
        self.wait("document.querySelector('#tab-visits').getAttribute('aria-selected') === 'true'")
        self.tab("settings")
        self.group("connection")

    def pending(self):
        self.connected()
        self.page.evaluate("phoneTaps.hold = true")
        self.tap("#disconnect-phone", "document.querySelector('#disconnect-phone').disabled", dialog="accept")
        self.tab("visits")
        self.tab("settings")
        self.group("camera")
        self.group("connection")
        self.wait("localStorage.getItem('pajaritos-pairing-token') === 'synthetic'")

    def stale(self):
        self.observe_debug()
        self.page.evaluate("""async () => {
            phoneTaps.tracing = phoneTaps.flags.debugEnabled;
            phoneTaps.mode = await phoneTaps.importModule('./core/env.js');
        }""")
        self.connected()
        # Require an actual trace before replacing the computer. The recorder batches writes.
        self.wait("""!phoneTaps.tracing ||
            JSON.parse(localStorage.getItem('pajaritos-page-life') || 'null')?.trail
                ?.some(([, id]) => id === 'settings-tab-connection')""")
        self.page.evaluate("""() => {
            const change = (key, newValue) => {
                const oldValue = localStorage.getItem(key);
                localStorage.setItem(key, newValue);
                dispatchEvent(new StorageEvent('storage', {key, oldValue, newValue, storageArea:localStorage}));
            };
            const key = 'pajaritos-direct-home';
            const next = {...JSON.parse(localStorage.getItem(key)), fingerprint:'Y'.repeat(42) + 'A'};
            change('pajaritos-pairing-token', 'new-computer');
            change(key, JSON.stringify(next));
            phoneTaps.requestsBeforeTap = phoneTaps.visits.length;
        }""")
        self.wait(f"!({VISIBLE})('#disconnect-phone')")
        self.tab("visits")
        # In debug mode a tap or the next scheduled check must handle stale credentials unaided.
        # With diagnostics off, exercise a regular request without generating diagnostic traffic.
        self.page.evaluate("""async () => {
            if (!phoneTaps.tracing && phoneTaps.mode.IS_MULTIVISTA) {
                const {multivistaFetch} = await phoneTaps.importModule('./protocol/multivista.js');
                phoneTaps.probed = true;
                await multivistaFetch('_pairing/check');
            }
        }""")
        self.wait("!phoneTaps.mode.IS_MULTIVISTA && !phoneTaps.mode.DIRECT_HOME")
        self.wait(f"""!({VISIBLE})('#joining-screen') && !document.querySelector('#tab-watch').closest('[inert]')
            && ({VISIBLE})('#toast-action') && document.querySelector('#toast-action').innerText.trim()""")
        self.closes("#toast-action", "#toast")
        self.tab("watch")
        self.wait("""localStorage.getItem('pajaritos-pairing-token') === 'new-computer'
            && JSON.parse(localStorage.getItem('pajaritos-direct-home')).fingerprint === 'Y'.repeat(42) + 'A'
            && phoneTaps.visits.length === phoneTaps.requestsBeforeTap && !phoneTaps.mediaRequests
            && !phoneTaps.visits.some(v => v.path === '/_pairing/disconnect')""")


def run(client, name, options):
    from local_public_app import ORIGIN, local_copy
    result = {"name": name, "errors": [], "taps": [], "blocked": [], "http": [], "last": "open"}
    context = client.new_context(viewport=DEFAULT_SIZE, user_agent=USER_AGENT, has_touch=True, is_mobile=True,
                                 device_scale_factor=2, locale="es-AR", service_workers="block")
    local = local_copy(options.app, result["blocked"])
    held = []
    released = False

    def route(item):
        address = urlsplit(item.request.url)
        if options.debug != "as-built" and item.request.url == ORIGIN + "flags.json" and item.request.method == "GET":
            item.fulfill(json={"debug": options.debug == "on"})
            return
        if (name == "downloads" and item.request.method == "GET" and
                item.request.url == ORIGIN.removesuffix("/app/") + "/downloads/available.json"):
            item.fulfill(json={"files": [{"name": "phone-test.dmg", "platform": "mac"}]})
            return
        if name == "credits_check" and address.path.endswith("/sw.js") and address.query.startswith("check="):
            item.abort()
            return
        if name in TOUR_RACES and not released and address.path.endswith("/screens/tour.js"):
            held.append(item)
            return
        if address.path.endswith("/screens/settings-screen.js"):
            if name == "failed":
                item.fulfill(status=503, body="")
                return
            if name == "race" and not released:
                held.append(item)
                return
        local(item)

    def release():
        nonlocal released
        assert held, "Expected a pending module request"
        released = True
        while held:
            local(held.pop(0))

    context.route("**/*", route)
    fixture = (HERE.parents[1] / "lib/phone_taps.js").read_text()
    fixture += "\ninstallPhoneTaps(" + json.dumps(options.home if name in PAIRED else None) + ");"
    if name in CONTROL_CASES:
        fixture += "\n" + (HERE.parents[1] / "lib/phone_controls.js").read_text()
        fixture += "\ninstallPhoneControls(" + json.dumps(name) + ");"
    context.add_init_script(script=fixture)
    if name.endswith("_update"):
        context.add_init_script(script="""localStorage.setItem('pajaritos-seen-version','v147');
            localStorage.setItem('pajaritos-tour','1');""")
    page = context.new_page()
    page.set_default_timeout(TIMEOUT)
    walk = Walk(page, result, options.messages, options.out)
    try:
        walk.checkpoint("open")
        start = time.monotonic()
        page.goto(ORIGIN, wait_until="commit", timeout=15000)
        page.locator("html[data-started]").wait_for(state="attached", timeout=20000)
        result["readyWallMs"] = round((time.monotonic() - start) * 1000)
        result["readyPageMs"] = round(page.evaluate("performance.now()"))
        entry = page.locator('script[type="module"][src$="js/main.js"]').get_attribute("src")
        assert entry == options.release["entry"], f"Unexpected entry {entry}"
        assert page.locator("html").get_attribute("data-version") == options.release["version"]
        walk.wait("phoneTaps.isolated() && phoneTaps.mediaRequests === 0")
        if name == "race" or name in TOUR_RACES:
            getattr(walk, name)(release)
        else:
            getattr(walk, name)()
        walk.observe_debug()
        result["debug"] = page.evaluate("phoneTaps.flags.debugEnabled")
        if options.debug != "as-built":
            assert result["debug"] == (options.debug == "on"), "Diagnostic switch was ignored"
        if name == "stale":
            result["probe"] = page.evaluate("!!phoneTaps.probed")
            assert not (result["debug"] and result["probe"]), "Unexpected test request in debug mode"
        assert not result["blocked"], "Unexpected requests"
        assert len(walk.dialogs) == sum(tap["action"] in ("#disconnect-phone", "#setting-keep-metadata")
                                         for tap in result["taps"]), "Unexpected modal"
        assert not result["http"] or (name == "failed" and
            all(s == 503 and p.endswith("/screens/settings-screen.js") for s, p in result["http"])), result["http"][:4]
    except Exception as failure:
        result["errors"].append(str(failure)[:1000])
    finally:
        if result["errors"]:
            (options.out / f"failure-{name}.json").write_text(json.dumps(result, indent=2) + "\n")
        if not page.is_closed() and not result["errors"]:
            try:
                result.update(page.evaluate("""() => ({
                    seen:[...phoneTaps.seen].sort(), gaps:phoneTaps.gaps, rejections:phoneTaps.errors,
                    mediaRequests:phoneTaps.mediaRequests, directPaths:[...new Set(phoneTaps.visits.map(v => v.path))],
                    shell:document.documentElement.dataset.version,
                    visibleDialogs:[...document.querySelectorAll('.dialog.is-on,dialog[open]')].map(el => el.id)
                })"""))
                result["errors"].extend(result["rejections"])
            except Exception as failure:
                result["errors"].append(str(failure)[:300])
        if not page.is_closed() and (options.shots or result["errors"]):
            try:
                walk.screenshot(options.out, name)
            except Exception as failure:
                result["errors"].append(str(failure)[:300])
        result["slowInputs"] = [tap for tap in result["taps"] if (tap["inputToPaintMs"] or 0) > 500]
        if result["errors"]:
            (options.out / f"failure-{name}.json").write_text(json.dumps(result, indent=2) + "\n")
        else:
            walk.checkpoint("done")
        context.close()
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--repo", type=Path, default=HERE.parents[2])
    parser.add_argument("--app", type=Path)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--browser", choices=("webkit", "chrome"), default="webkit")
    parser.add_argument("--cases", nargs="+", choices=CASES, default=list(CASES))
    parser.add_argument("--debug", choices=("as-built", "on", "off"), default="as-built",
                        help="Override only the synthetic flags.json response for this context")
    parser.add_argument("--shots", action="store_true")
    args = parser.parse_args()
    args.app = args.app or args.repo / "app"
    args.out.mkdir(parents=True, exist_ok=True)
    sys.path.insert(0, str(args.repo / "tests/lib"))
    sys.path.insert(0, str(args.repo / "tests/e2e"))
    from playwright.sync_api import sync_playwright
    from guarded_browser import browser
    fields = json.loads((args.repo / "tests/fixtures/direct_join_links.json").read_text())["valid"][0]["fields"]
    args.home = {k: fields[k] for k in ("address", "udpPort", "fingerprint")}
    args.release, args.messages = load_release(args.app)
    report = {"browser": args.browser, "synthetic": True, "release": args.release, "debugMode": args.debug, "cases": []}
    with sync_playwright() as playwright, browser(playwright, args.browser) as client:
        for name in args.cases:
            result = run(client, name, args)
            report["cases"].append(result)
            report["selectors"] = sorted({sample["action"] for case in report["cases"] for sample in case["taps"]})
            (args.out / "report.json").write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n")
            print(name, len(result["taps"]), "taps", result.get("readyPageMs"), "ms at ready",
                  (result["last"], result["errors"][:1]) if result["errors"] else "OK", flush=True)
    failed = any(result["errors"] for result in report["cases"])
    print("RESULT: FAIL" if failed else "RESULT: PASS")
    return int(failed)


if __name__ == "__main__":
    sys.exit(main())
