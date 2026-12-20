// A visit's route painted on a canvas: the green band with white marks, the arrival node and its tag.
// The same painting as Multivista's tools/multivista/viewer/js/track-drawing.js (docs/TRACK_DRAWING.md); the bird's
// brackets and tag are track-marker.js.
import {
  buildTrackPath,
  layoutTrackLabels,
  trackEndpoint,
  trackMarkerTime,
  trackMetrics,
  trailStrength,
} from "./track-path.js";

const TRACK_GREEN = "#46c07a",
  TRACK_EDGE = "#06200f",
  TRACK_LABEL_FILL = "rgba(10,14,12,.76)",
  TRACK_FONT_FAMILY = "ui-rounded,system-ui,sans-serif",
  TRACK_BRIDGE_S = 0.22,
  TRACK_ARRIVAL_S = 0.25;
const trackReducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
const trackHere = { x: 0, y: 0, index: 0, pathX: 0, pathY: 0, offsetX: 0, offsetY: 0 };

export function trackCanvasContext(canvas, width, height) {
  const ratio = devicePixelRatio || 1,
    w = Math.round(width * ratio),
    h = Math.round(height * ratio);
  if (canvas.width !== w) canvas.width = w;
  if (canvas.height !== h) canvas.height = h;
  const context = canvas.getContext("2d");
  context.setTransform(width ? w / width : 1, 0, 0, height ? h / height : 1, 0, 0);
  context.clearRect(0, 0, width, height);
  return context;
}

// Arc-length marks stay fixed as the route grows; sampling and text measurements happen only on layout changes.
function trackMarks(path, metrics) {
  const marks = [],
    samples = path.samples;
  let next = metrics.markSpacing * 0.8;
  for (let i = 1; i < samples.length; i++) {
    const a = samples[i - 1],
      b = samples[i],
      length = b.d - a.d;
    while (length > 0 && next <= b.d) {
      const f = (next - a.d) / length;
      marks.push({
        x: a.x + (b.x - a.x) * f,
        y: a.y + (b.y - a.y) * f,
        t: a.t + (b.t - a.t) * f,
        d: next,
        index: i - 1,
        fraction: f,
        cosine: (b.x - a.x) / length,
        sine: (b.y - a.y) / length,
      });
      next += metrics.markSpacing;
    }
  }
  return marks;
}

// arrivalText: «Llegó» in the screen's language.
export function trackLayout(cache, looks, width, height, context, marker, arrivalText) {
  let changed = false;
  if (cache.looks !== looks || cache.width !== width || cache.height !== height || cache.arrivalText !== arrivalText) {
    const metrics = trackMetrics(width, height),
      path = buildTrackPath(looks, width, height);
    Object.assign(cache, {
      looks,
      arrivalText,
      width,
      height,
      metrics,
      path,
      marks: trackMarks(path, metrics),
      font: "800 " + metrics.fontSize + "px " + TRACK_FONT_FAMILY,
    });
    changed = true;
  }
  const box = marker && marker.box,
    label = marker && marker.label;
  if (
    changed ||
    cache.markerLook !== (marker && marker.look) ||
    cache.boxLeft !== (box && box.left) ||
    cache.boxTop !== (box && box.top) ||
    cache.boxWidth !== (box && box.width) ||
    cache.boxHeight !== (box && box.height) ||
    cache.labelLeft !== (label && label.left) ||
    cache.labelTop !== (label && label.top) ||
    cache.labelWidth !== (label && label.width) ||
    cache.labelHeight !== (label && label.height)
  ) {
    context.font = cache.font;
    cache.labels = layoutTrackLabels(
      cache.path,
      width,
      height,
      (text) => context.measureText(text).width,
      box,
      label,
      arrivalText,
    );
    cache.markerTime = box && marker.look ? trackMarkerTime(cache.path, marker.look) : Infinity;
    cache.markerLook = marker && marker.look;
    cache.boxLeft = box && box.left;
    cache.boxTop = box && box.top;
    cache.boxWidth = box && box.width;
    cache.boxHeight = box && box.height;
    cache.labelLeft = label && label.left;
    cache.labelTop = label && label.top;
    cache.labelWidth = label && label.width;
    cache.labelHeight = label && label.height;
  }
  return cache;
}

function trackEase(value) {
  const u = Math.max(0, Math.min(1, value));
  return u * u * (3 - 2 * u);
}

function strokeTrail(context, samples, here, now, width, colour, share, bridgeStart, bridgeDuration) {
  context.lineWidth = width;
  context.strokeStyle = colour;
  let strength = -1;
  for (let i = 0; i <= here.index; i++) {
    const a = samples[i],
      b = i < here.index ? samples[i + 1] : here,
      own = Math.max(0.16, Math.round(trailStrength(now - a.t) * 20) / 20),
      startShare = bridgeDuration > 0 ? trackEase((a.t - bridgeStart) / bridgeDuration) : 0,
      endShare = i < here.index && bridgeDuration > 0 ? trackEase((b.t - bridgeStart) / bridgeDuration) : 0;
    if (own !== strength) {
      if (strength >= 0) context.stroke();
      strength = own;
      context.globalAlpha = own * share;
      context.beginPath();
      context.moveTo(a.x + here.offsetX * startShare, a.y + here.offsetY * startShare);
    }
    if (i < here.index) context.lineTo(b.x + here.offsetX * endShare, b.y + here.offsetY * endShare);
    else context.lineTo(here.x, here.y);
  }
  if (strength >= 0) context.stroke();
  context.globalAlpha = 1;
}

function paintTrackMarks(context, layout, here, now, bridgeStart, bridgeDuration) {
  const metrics = layout.metrics,
    samples = layout.path.samples;
  context.strokeStyle = "#fff";
  context.lineWidth = metrics.markWidth;
  for (const mark of layout.marks) {
    if (mark.d > here.d - metrics.markClear) break;
    if (mark.d < metrics.markClear) continue;
    const a = samples[mark.index],
      b = samples[mark.index + 1],
      startShare = bridgeDuration > 0 ? trackEase((a.t - bridgeStart) / bridgeDuration) : 0,
      endShare = bridgeDuration > 0 ? trackEase((b.t - bridgeStart) / bridgeDuration) : 0,
      startX = a.x + here.offsetX * startShare,
      startY = a.y + here.offsetY * startShare,
      endX = mark.index < here.index ? b.x + here.offsetX * endShare : here.x,
      endY = mark.index < here.index ? b.y + here.offsetY * endShare : here.y,
      fraction = mark.index < here.index ? mark.fraction : (mark.d - a.d) / (here.d - a.d),
      length = Math.hypot(endX - startX, endY - startY),
      cosine = length > 0 ? (endX - startX) / length : mark.cosine,
      sine = length > 0 ? (endY - startY) / length : mark.sine,
      x = startX + (endX - startX) * fraction,
      y = startY + (endY - startY) * fraction,
      backX = x - metrics.markBack * cosine,
      backY = y - metrics.markBack * sine;
    context.globalAlpha = trailStrength(now - mark.t);
    context.beginPath();
    context.moveTo(backX + metrics.markHalf * sine, backY - metrics.markHalf * cosine);
    context.lineTo(x + metrics.markTip * cosine, y + metrics.markTip * sine);
    context.lineTo(backX - metrics.markHalf * sine, backY + metrics.markHalf * cosine);
    context.stroke();
  }
  context.globalAlpha = 1;
}

function paintStartMark(context, x, y, metrics) {
  context.beginPath();
  context.arc(x, y, metrics.nodeOuter, 0, 2 * Math.PI);
  context.fillStyle = "rgba(6,32,15,.55)";
  context.fill();
  context.beginPath();
  context.arc(x, y, metrics.nodeRadius, 0, 2 * Math.PI);
  context.fillStyle = TRACK_GREEN;
  context.fill();
  context.lineWidth = metrics.nodeRing;
  context.strokeStyle = "#fff";
  context.stroke();
  context.beginPath();
  context.arc(x, y, metrics.nodeCentre, 0, 2 * Math.PI);
  context.fillStyle = "#fff";
  context.fill();
}

function paintTrackLabel(context, label, font) {
  if (!label) return;
  const r = label.height / 2,
    { left, top, width, height } = label;
  context.beginPath();
  context.moveTo(left + r, top);
  context.arcTo(left + width, top, left + width, top + height, r);
  context.arcTo(left + width, top + height, left, top + height, r);
  context.arcTo(left, top + height, left, top, r);
  context.arcTo(left, top, left + width, top, r);
  context.closePath();
  context.fillStyle = TRACK_LABEL_FILL;
  context.fill();
  context.font = font;
  context.textAlign = "center";
  context.textBaseline = "middle";
  context.fillStyle = "#fff";
  context.fillText(label.text, left + width / 2, top + height / 2);
}

export function paintTrack(context, layout, now, marker = null, whole = false) {
  const { path, labels, metrics } = layout,
    samples = path.samples;
  if (!samples.length || now < samples[0].t) return;
  const look = !whole && marker && marker.box && marker.look,
    visibleTime = look && Number.isFinite(look.t) ? Math.min(now, look.t, layout.markerTime) : now,
    here = trackEndpoint(path, visibleTime, trackHere, look || null, now),
    stop = Math.min(visibleTime, samples[samples.length - 1].t),
    bridgeStart = Math.max(samples[0].t, stop - TRACK_BRIDGE_S),
    bridgeDuration = stop - bridgeStart;
  context.save();
  context.beginPath();
  context.rect(0, 0, layout.width, layout.height);
  context.clip();
  context.lineJoin = "round";
  context.lineCap = "round";
  if (samples.length > 1) {
    strokeTrail(context, samples, here, now, metrics.glowWidth, TRACK_GREEN, 0.2, bridgeStart, bridgeDuration);
    strokeTrail(context, samples, here, now, metrics.edgeWidth, TRACK_EDGE, 0.5, bridgeStart, bridgeDuration);
    strokeTrail(context, samples, here, now, metrics.lineWidth, TRACK_GREEN, 1, bridgeStart, bridgeDuration);
    paintTrackMarks(context, layout, here, now, bridgeStart, bridgeDuration);
    if (marker && marker.box) {
      const box = marker.box;
      context.save();
      context.globalCompositeOperation = "destination-out";
      context.globalAlpha = 0.75;
      context.fillStyle = "#000";
      context.fillRect(box.left, box.top, box.width, box.height);
      context.restore();
    }
    if (whole) {
      context.beginPath();
      context.arc(here.x, here.y, metrics.endRadius, 0, 2 * Math.PI);
      context.fillStyle = TRACK_GREEN;
      context.fill();
    }
  }
  context.globalAlpha = whole || trackReducedMotion.matches ? 1 : trackEase((now - samples[0].t) / TRACK_ARRIVAL_S);
  paintStartMark(context, samples[0].x, samples[0].y, metrics);
  paintTrackLabel(context, labels.start, layout.font);
  context.restore();
}
