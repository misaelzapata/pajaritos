"""A stand-in for the phone's camera that shows a plain scene, or a photo fitted inside it on demand.

PHOTO_CAMERA goes into a page as an init script: the page's camera is then a 1280x720 canvas of sky over grass, and
`window.__show(dataUrl)` puts a photo in front of it (`window.__show(null)` takes it away again). data_url() turns a
picture file into what __show takes.
"""
import base64
import pathlib

PHOTO_CAMERA = """
window.__photo = null;
window.__show = src => new Promise(r => { if (!src) { window.__photo = null; return r(); }
  const i = new Image(); i.onload = () => { window.__photo = i; r(); }; i.src = src; });
// WebKit may drop navigator.mediaDevices, and the stand-in with it, while nothing holds it
window.__heldMediaDevices = navigator.mediaDevices;
navigator.mediaDevices.getUserMedia = async () => {
  const c = document.createElement('canvas'); c.width = 1280; c.height = 720;
  const g = c.getContext('2d'), sky = g.createLinearGradient(0, 0, 0, 720);
  sky.addColorStop(0, '#8fb3c9'); sky.addColorStop(1, '#c9d6c3');
  (function draw() {
    g.fillStyle = sky; g.fillRect(0, 0, 1280, 720);
    const p = window.__photo;
    if (p) { const s = Math.min(1280 / p.width, 720 / p.height), w = p.width * s, h = p.height * s;
      g.drawImage(p, (1280 - w) / 2, (720 - h) / 2, w, h); }
    requestAnimationFrame(draw);
  })();
  return c.captureStream(15);
};
"""


def data_url(path):
    """A picture file as a data URL."""
    path = pathlib.Path(path)
    mime = "image/png" if path.suffix.lower() == ".png" else "image/jpeg"
    return f"data:{mime};base64," + base64.b64encode(path.read_bytes()).decode()
