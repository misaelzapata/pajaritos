"""Contrast of words on their real ground, the second half of tests/lib/contrast_probe.js: the probe lists the runs of
words and icons and makes them transparent, a screenshot shows the ground under each, and every run is held to WCAG
over its worst pixel there: its colour composited over each pixel of its ground, the lowest ratio. Words need 4.5:1;
large words and icons need 3:1. The rectangle is taken 1 px inside the run's own, so the edge of a neighbouring
shape's anti-aliasing never counts as ground.
"""
import io
import math
import pathlib

from PIL import Image, ImageChops

PROBE = (pathlib.Path(__file__).resolve().parent / "contrast_probe.js").read_text(encoding="utf-8")
WORDS = 4.5
LARGE = 3.0


def _linear(channel):
    value = channel / 255
    return value / 12.92 if value <= 0.03928 else ((value + 0.055) / 1.055) ** 2.4


LINEAR = [_linear(channel) for channel in range(256)]


def luminance(rgb):
    return 0.2126 * LINEAR[rgb[0]] + 0.7152 * LINEAR[rgb[1]] + 0.0722 * LINEAR[rgb[2]]


def ratio(first, second):
    high, low = sorted((luminance(first), luminance(second)), reverse=True)
    return (high + 0.05) / (low + 0.05)


def over(colour, ground):
    """The run's colour [r, g, b, a] laid over one pixel of its ground."""
    alpha = colour[3]
    return tuple(min(255, max(0, round(colour[index] * alpha + ground[index] * (1 - alpha)))) for index in range(3))


def worst(colour, ground_pixels):
    """The lowest contrast of the colour over any of the ground's pixels, and that pixel."""
    lowest, pixel = math.inf, None
    for ground in ground_pixels:
        value = ratio(over(colour, ground), ground)
        if value < lowest:
            lowest, pixel = value, ground
    return lowest, pixel


def ground_pixels(image, rect, scale, mask=None):
    """The distinct colours of the screenshot inside the rectangle (CSS px), 1 px inside it."""
    left, top, right, bottom = rect
    box = (math.ceil((left + 1) * scale), math.ceil((top + 1) * scale),
           math.floor((right - 1) * scale), math.floor((bottom - 1) * scale))
    if box[2] <= box[0] or box[3] <= box[1]:
        return []
    region = image.crop(box)
    if mask is not None:
        region.putalpha(mask.crop(box))
        return [colour[:3] for _, colour in region.getcolors(region.width * region.height) if colour[3]]
    return [colour for _, colour in region.getcolors(region.width * region.height)]


def findings(page):
    """Every run below its contrast: [problem, where, words, ratio, needed, worst ground]. The page is left as it
    was."""
    def capture():
        return Image.open(io.BytesIO(page.screenshot(animations="disabled", caret="hide"))).convert("RGB")

    runs = page.evaluate(PROBE, "read")
    try:
        image = capture()
        scale = image.width / page.evaluate("innerWidth")
        found, mask = [], None
        for run in runs:
            needed = LARGE if run["large"] else WORDS
            pixels = {pixel for rect in run["rects"] for pixel in ground_pixels(image, rect, scale)}
            lowest, pixel = worst(run["colour"], pixels)
            if lowest >= needed:
                continue
            # A neighbouring badge can overlap the rectangle without touching a letter.
            # Use both extremes to locate ink even when it matches the background exactly.
            if mask is None:
                page.evaluate(PROBE, "black")
                dark = capture()
                page.evaluate(PROBE, "white")
                mask = ImageChops.difference(dark, capture()).convert("L").point(lambda x: 255 if x else 0)
            ink = {value for rect in run["rects"] for value in ground_pixels(image, rect, scale, mask)}
            if ink:
                lowest, pixel = worst(run["colour"], ink)
            if lowest < needed:
                found.append(["low contrast", run["where"], run["words"], round(lowest, 2), needed,
                              "#%02x%02x%02x" % pixel])
        return found
    finally:
        page.evaluate(PROBE, "restore")
