// The bird on a visit's route: the app's corner brackets and a two-line tag, as Multivista draws them.
// docs/TRACK_DRAWING.md gives the rules: the look nearest the video's second (at most 1.5 s away) marks the bird; the
// tag's first line is the visit's name (never the look's score), the second the latest distance the phone guessed so
// far.
import { drawMarker } from "../screens/bird-marker.js";
import { latestTrackDistance, nearestTrackLook, placeTrackBirdLabel, trackMetrics } from "./track-path.js";

const MARKER_REACH_S = 1.5;
const TAG_FILL = "rgba(10,14,12,.76)",
  TAG_FONT_FAMILY = "ui-rounded,system-ui,sans-serif",
  TAG_SECOND_INK = "rgba(255,255,255,.85)";
const TAG_INKS = {
  sure: { dot: "#46c07a", glow: "rgba(70,192,122,.35)", ring: "rgba(70,192,122,.6)" },
  faint: { dot: "#ffbe2e", glow: "rgba(255,190,46,.35)", ring: "rgba(255,190,46,.6)" },
};

// The tag's first line: the bird's name (an unnamed visit's, unnamed). People are never shown the finder's score.
export function birdTagLine(name, unnamed) {
  const text = String(name || "").trim();
  return !text || /^(sin identificar|pájaro|pajarito)$/i.test(text) ? unnamed : text;
}

// The marker at second now of the video, written into state: {look, box, label, lines, metrics} in picture pixels, or
// state.box null when no look is near enough. words: {name, unnamed, distance(text)}; context measures the text.
export function trackMarkerAt(state, looks, now, width, height, words, context) {
  const look = nearestTrackLook(looks, now);
  if (!look || !look.box || Math.abs(look.t - now) > MARKER_REACH_S) {
    state.look = state.box = null;
    return state;
  }
  const metrics = trackMetrics(width, height),
    s = Math.min(width, height) / 1080,
    distance = latestTrackDistance(looks, now),
    lines = [birdTagLine(words.name, words.unnamed), distance ? words.distance(distance.text) : ""];
  context.font = "800 " + metrics.fontSize + "px " + TAG_FONT_FAMILY;
  let textWidth = context.measureText(lines[0]).width;
  if (lines[1]) {
    context.font = "400 " + metrics.secondSize + "px " + TAG_FONT_FAMILY;
    textWidth = Math.max(textWidth, context.measureText(lines[1]).width);
  }
  const rowGap = Math.max(2, 4 * s),
    labelWidth = textWidth + 2 * metrics.padX + 0.7 * metrics.fontSize,
    labelHeight = 2 * metrics.padY + 1.2 * metrics.fontSize + (lines[1] ? rowGap + 1.2 * metrics.secondSize : 0);
  state.look = look;
  state.lines = lines;
  state.metrics = metrics;
  state.rowGap = rowGap;
  state.scale = Math.max(1, (s * 36) / 13);
  state.box = {
    left: look.box.x * width,
    top: look.box.y * height,
    width: look.box.w * width,
    height: look.box.h * height,
  };
  state.label = placeTrackBirdLabel(state.label || {}, state.box, labelWidth, labelHeight, width, height, metrics);
  return state;
}

function traceRoundedBox(context, left, top, width, height, radius) {
  const r = Math.min(radius, height / 2, width / 2);
  context.beginPath();
  context.moveTo(left + r, top);
  context.arcTo(left + width, top, left + width, top + height, r);
  context.arcTo(left + width, top + height, left, top + height, r);
  context.arcTo(left, top + height, left, top, r);
  context.arcTo(left, top, left + width, top, r);
  context.closePath();
}

// The brackets on the bird (amber and dashed for a faint look), then the tag above or below them.
export function paintTrackMarker(context, state, width, height) {
  if (!state.box) return;
  const { box, label, lines, metrics, look } = state,
    faint = look.kind === "faint",
    inks = faint ? TAG_INKS.faint : TAG_INKS.sure;
  drawMarker(
    context,
    faint ? "unsure" : "bird",
    box.left,
    box.top,
    box.width,
    box.height,
    "",
    width,
    height,
    state.scale,
  );
  context.save();
  traceRoundedBox(context, label.left, label.top, label.width, label.height, metrics.labelRadius);
  context.fillStyle = TAG_FILL;
  context.fill();
  context.lineWidth = 1;
  context.strokeStyle = inks.ring;
  context.stroke();
  const dotX = label.left + metrics.padX + 0.16 * metrics.fontSize,
    dotY = label.top + metrics.padY + 0.6 * metrics.fontSize,
    textX = label.left + metrics.padX + 0.7 * metrics.fontSize,
    s = Math.min(width, height) / 1080;
  context.beginPath();
  context.arc(dotX, dotY, Math.max(5, 7.92 * s), 0, 2 * Math.PI);
  context.fillStyle = inks.glow;
  context.fill();
  context.beginPath();
  context.arc(dotX, dotY, Math.max(3, 4.68 * s), 0, 2 * Math.PI);
  context.fillStyle = inks.dot;
  context.fill();
  context.textAlign = "left";
  context.textBaseline = "middle";
  context.fillStyle = "#fff";
  context.font = "800 " + metrics.fontSize + "px " + TAG_FONT_FAMILY;
  context.fillText(lines[0], textX, dotY, label.width - (textX - label.left) - metrics.padX);
  if (lines[1]) {
    context.font = "400 " + metrics.secondSize + "px " + TAG_FONT_FAMILY;
    context.fillStyle = TAG_SECOND_INK;
    context.fillText(
      lines[1],
      textX,
      label.top + metrics.padY + 1.2 * metrics.fontSize + state.rowGap + 0.6 * metrics.secondSize,
      label.width - (textX - label.left) - metrics.padX,
    );
  }
  context.restore();
}
