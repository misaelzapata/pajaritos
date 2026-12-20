"""Controllable camera and Linux WebKit preview for interruption and recording checks."""
import sys

from canvas_video import CANVAS_VIDEO
from ci_finder import install_finder

CAMERA = r"""withSound => {
  localStorage.setItem("pajaritos-tour", "1");
  localStorage.setItem("pajaritos-settings", JSON.stringify({
    ...(withSound && {nameSpecies: false, postrollSeconds: 12, checkAtEnd: false, recordSound: true}),
    finderId: "basic", startDelaySeconds: "0", fullScreenWhileWatching: false
  }));
  window.capture = { opens: 0, busy: false };
  Object.defineProperty(navigator, "mediaDevices", {value: {
    addEventListener() {}, enumerateDevices: async () => [],
    getUserMedia: async ({video}) => {
      if (!video) {
        if (!withSound) throw new DOMException("No microphone", "NotAllowedError");
        const audio = capture.audio = new AudioContext();
        const output = audio.createMediaStreamDestination(), gain = audio.createGain();
        gain.gain.value = 0;
        const source = audio.createOscillator();
        source.connect(gain).connect(output);
        source.start();
        await audio.resume();
        return output.stream;
      }
      capture.opens++;
      if (capture.busy) throw new DOMException("Occupied", "NotReadableError");
      const canvas = document.createElement("canvas");
      canvas.width = 320;
      canvas.height = 240;
      const context = canvas.getContext("2d");
      const stream = canvas.captureStream(10);
      capture.canvas = canvas;
      capture.frame = 0;
      const paint = () => {
        if (!stream.active) return;
        capture.frame++;
        context.fillStyle = "#497a78";
        context.fillRect(0, 0, canvas.width, canvas.height);
        if (withSound) {
          context.fillStyle = "#e7bd65";
          context.fillRect(61 + capture.frame % 25, 69, 45, 36);
        }
        setTimeout(paint, 100);
      };
      paint();
      return stream;
  }}});
}"""


def open_camera_page(page, url, engine, *, sound=False):
    context = page.context
    install_finder(context)
    context.add_init_script(f"({CAMERA})({str(sound).lower()})")
    canvas_preview = engine == "webkit" and sys.platform == "linux"
    if canvas_preview:
        # Linux WebKit crashes when attaching a canvas stream to a video. Keep its real
        # MediaStreamTrack and read the producing canvas directly for this preview only.
        context.add_init_script("(" + CANVAS_VIDEO + ")(() => capture.canvas)")
    page.goto(url + ("?diag&basicFinder=page" if sound else "?diag"), wait_until="domcontentloaded")
    page.wait_for_selector("html[data-started]", state="attached")
    if canvas_preview:
        page.locator("#camera-video").evaluate("""v => {
          Object.defineProperties(v, {
            srcObject: {writable: true, value: null},
            videoWidth: {get: () => capture.canvas?.width || 0},
            videoHeight: {get: () => capture.canvas?.height || 0},
            currentTime: {get: () => capture.frame / 10},
            readyState: {get: () => capture.frame ? 4 : 0},
            paused: {get: () => !v.srcObject?.active}
          });
          v.play = async () => {};
        }""")
