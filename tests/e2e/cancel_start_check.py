"""«Cancelar inicio»: a tap during start-up stops it at once, and the sound button answers meanwhile.

usage: cancel_start_check.py --url <the public app> [--browser webkit|chromium]

One page on a computer (1280x860, mouse) and one on an iPhone-like phone (390x844, touch, iOS Safari UA), in order:
  prompt     the camera prompt is still open (getUserMedia unanswered) and the finder is held: Start, the sound
             button (its dialog is closed again), «Cancelar inicio». Then the prompt is answered: nothing starts.
  preparing  the camera is open and the finder is held: the same taps.
  countdown  the finder is free: a double tap on Start still starts, the sound button answers while the finder
             loads, and «Dejar de observar» during the countdown (set to 60 s) stops.
After each cancel or stop: the button reads «Empezar a observar», the status line «En pausa», nothing watches.
Each step starts on an idle page: a start that never ended is a failure, and the page is opened again.
Taps are sent as a person's are, whatever the button's state. Each tap's answer time (from sending it to the page
handling it) and the longest pause of the page's main thread are printed. Prints «RESULT: PASS» or the failures.
"""
import argparse
import pathlib
import sys
import time

from playwright.sync_api import Error as PlaywrightError
from playwright.sync_api import sync_playwright

LIB = pathlib.Path(__file__).resolve().parents[1] / "lib"
STILL_CAMERA = (LIB / "still_camera.js").read_text()
# A camera whose prompt stays open until the test answers it (window.answerCameraPrompt).
PROMPT_CAMERA = r"""(() => {
  const media = window.heldMediaDevices = navigator.mediaDevices;
  if (!media) return;
  const answerStill = media.getUserMedia.bind(media);
  const waiting = [];
  window.cameraPromptOpen = true;
  window.answerCameraPrompt = () => {
    window.cameraPromptOpen = false;
    waiting.splice(0).forEach((answer) => answer());
  };
  media.getUserMedia = (constraints) => window.cameraPromptOpen
    ? new Promise((resolve) => waiting.push(() => resolve(answerStill(constraints))))
    : answerStill(constraints);
})();"""
# The basic finder's files wait until the test lets them through (window.releaseFinder).
HELD_FINDER = r"""(() => {
  const pageFetch = window.fetch;
  let release;
  const released = new Promise((resolve) => (release = resolve));
  window.releaseFinder = release;
  window.fetch = (resource, options) => /\/models\/coco\//.test(String(resource?.url || resource))
    ? released.then(() => pageFetch(resource, options))
    : pageFetch(resource, options);
})();"""
# Taps on the two buttons (wall clock) and the main thread's pauses.
RECORDER = r"""(() => {
  localStorage.setItem("pajaritos-tour", "1");
  localStorage.setItem("pajaritos-install-dismissed", "1");
  // The longest countdown, so a slow test computer still taps during it.
  if (!localStorage.getItem("pajaritos-settings"))
    localStorage.setItem("pajaritos-settings", JSON.stringify({ startDelaySeconds: "60", language: "es" }));
  const probe = window.cancelProbe = { taps: [], pauses: [] };
  let beat = performance.now();
  setInterval(() => {
    const now = performance.now();
    if (now - beat > 150) probe.pauses.push(Math.round(now - beat));
    beat = now;
  }, 25);
  addEventListener("click", (event) => {
    const button = event.target.closest?.("#watch-toggle, #watch-sound-toggle");
    if (button) probe.taps.push([button.id, Date.now(), button.disabled]);
  }, true);
})();"""
STATE = """() => ({
  label: document.querySelector("#watch-toggle").textContent.trim(),
  disabled: document.querySelector("#watch-toggle").disabled,
  on: document.querySelector("#watch-toggle").classList.contains("is-on"),
  watching: document.querySelector("#camera-view").classList.contains("is-watching"),
  status: document.querySelector("#status").textContent.trim(),
})"""
TAKE_PROBE = "() => { const p = window.cancelProbe, copy = JSON.parse(JSON.stringify(p)); p.taps = []; p.pauses = []; return copy; }"
DEVICES = {
    "computer": {"viewport": {"width": 1280, "height": 860}},
    "phone": {
        "viewport": {"width": 390, "height": 844}, "is_mobile": True, "has_touch": True, "device_scale_factor": 3,
        "user_agent": "Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) "
                      "Version/18.5 Mobile/15E148 Safari/604.1",
    },
}
# A loaded test computer can take minutes to open a page or prepare the finder.
SLOW_MS = 600_000
STOPPED = ("() => !document.querySelector('#watch-toggle').classList.contains('is-on')"
           " && /Empezar a observar/.test(document.querySelector('#watch-toggle').textContent)")
IDLE = STOPPED.replace("() => ", "() => !document.querySelector('#watch-toggle').disabled && ", 1)


class Steps:
    def __init__(self, page, device):
        self.page, self.device, self.failures, self.sent = page, device, [], {}

    def expect(self, step, ok, detail):
        print(f"{'ok  ' if ok else 'FAIL'} {self.device} {step}: {detail}", flush=True)
        if not ok:
            self.failures.append(f"{self.device} {step}: {detail}")
        return ok

    def tap(self, selector, double=False):
        self.sent.setdefault(selector.lstrip("#"), []).extend([time.time() * 1000] * (2 if double else 1))
        if double:
            self.page.dblclick(selector, force=True)
        elif self.device == "phone":
            self.page.tap(selector, force=True)
        else:
            self.page.click(selector, force=True)

    def state(self):
        return self.page.evaluate(STATE)

    def waited(self, condition, timeout):
        try:
            self.page.wait_for_function(condition, timeout=timeout)
            return True
        except PlaywrightError:
            return False

    def report_taps(self, step):
        probe = self.page.evaluate(TAKE_PROBE)
        answers = []
        for name, handled_at, disabled in probe["taps"]:
            sent = self.sent.get(name, [])
            answers.append(f"{name} {round(handled_at - sent.pop(0)) if sent else '?'} ms"
                           + (" (button disabled)" if disabled else ""))
        missing = [f"{name} x{len(times)}" for name, times in self.sent.items() if times]
        self.sent = {}
        print(f"     {self.device} {step}: tap answers {', '.join(answers) or '-'}"
              f"{'; never handled: ' + ', '.join(missing) if missing else ''};"
              f" longest main-thread pause {max(probe['pauses'], default=0)} ms", flush=True)

    def sound_answers(self, step):
        """During start-up the sound button opens its consent dialog (closed again here) or toggles."""
        before = self.page.get_attribute("#watch-sound-toggle", "aria-pressed")
        self.tap("#watch-sound-toggle")
        answered = self.waited(f"""() => document.querySelector("#sound-dialog").classList.contains("is-on")
            || document.querySelector("#watch-sound-toggle").getAttribute("aria-pressed") !== "{before}" """, 30_000)
        if self.page.evaluate('() => document.querySelector("#sound-dialog").classList.contains("is-on")'):
            self.page.click("#sound-cancel")
            self.waited('() => !document.querySelector("#sound-dialog").classList.contains("is-on")', 30_000)
        self.expect(step, answered, "the sound button answers during start-up")

    def stopped(self, step, during):
        self.waited(STOPPED, 30_000)
        state = self.state()
        self.expect(step, not state["on"] and not state["watching"] and "Empezar a observar" in state["label"]
                    and state["status"] == "En pausa", f"{during}: {state}")
        self.report_taps(step)


    def open(self, url):
        self.page.goto(url, wait_until="domcontentloaded", timeout=SLOW_MS)
        self.page.wait_for_selector("html[data-started]", state="attached", timeout=SLOW_MS)

    def idle(self, step):
        """Each step starts on an idle page. A start that never ended is a failure, and the page is opened again."""
        if not self.waited(IDLE, 60_000):
            self.expect(step, False, f"the earlier start never ended: {self.state()}")
            self.open(self.page.url)
        self.page.evaluate(TAKE_PROBE)
        self.sent = {}


def run_device(browser, url, device):
    context = browser.new_context(**DEVICES[device], locale="es-AR", service_workers="block")
    context.add_init_script(RECORDER)
    context.add_init_script(STILL_CAMERA)
    context.add_init_script(PROMPT_CAMERA)
    context.add_init_script(HELD_FINDER)
    page = context.new_page()
    page.set_default_timeout(SLOW_MS)
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    steps = Steps(page, device)
    steps.open(url)

    steps.idle("prompt")
    steps.tap("#watch-toggle")
    steps.waited("() => window.cancelProbe.taps.length", 60_000)
    page.wait_for_timeout(1000)
    steps.sound_answers("prompt")
    steps.tap("#watch-toggle")
    steps.stopped("prompt", "after «Cancelar inicio» with the camera prompt open")
    page.evaluate("window.answerCameraPrompt()")
    page.wait_for_timeout(3000)
    state = steps.state()
    steps.expect("prompt", not state["on"] and not state["watching"], f"the prompt answered after the cancel: {state}")

    steps.idle("preparing")
    page.evaluate("window.answerCameraPrompt()")
    steps.tap("#watch-toggle")
    steps.waited("() => document.querySelector('#camera-video').srcObject?.getVideoTracks()"
                 ".some(t => t.readyState === 'live')", SLOW_MS)
    page.wait_for_timeout(1000)
    steps.sound_answers("preparing")
    steps.tap("#watch-toggle")
    steps.stopped("preparing", "after «Cancelar inicio» with the finder preparing")

    steps.idle("countdown")
    page.evaluate("window.answerCameraPrompt(); window.releaseFinder()")
    steps.tap("#watch-toggle", double=True)
    page.wait_for_timeout(1500)
    steps.sound_answers("countdown")
    steps.report_taps("finder loading")
    steps.waited("() => document.querySelector('#watch-toggle').classList.contains('is-on')"
                 " || /Empezar a observar/.test(document.querySelector('#watch-toggle').textContent)", SLOW_MS)
    state = steps.state()
    if steps.expect("countdown", state["on"] and "Dejar" in state["label"], f"a double tap on Start starts: {state}"):
        steps.expect("countdown", steps.waited("() => /Empieza en/.test(document.querySelector('#status').textContent)",
                                               50_000), "the countdown runs")
        page.evaluate(TAKE_PROBE)
        steps.sent = {}
        steps.tap("#watch-toggle")
        steps.stopped("countdown", "after «Dejar de observar» during the countdown")
    steps.expect("errors", not errors, f"page errors: {errors}")
    context.close()
    return steps.failures


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--url", required=True)
    parser.add_argument("--browser", choices=["webkit", "chromium"], default="webkit")
    args = parser.parse_args()
    failures = []
    with sync_playwright() as playwright:
        browser = getattr(playwright, args.browser).launch()
        for device in DEVICES:
            failures += run_device(browser, args.url, device)
        browser.close()
    print("RESULT: PASS" if not failures else "RESULT: FAIL\n" + "\n".join(failures))
    sys.exit(1 if failures else 0)


if __name__ == "__main__":
    main()
