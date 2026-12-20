// A visit's route as geometry: its looks, the smoothed path, sizes for a picture and where its tags go.
// The same rules as Multivista's tools/multivista/viewer/js/track-path.js and docs/TRACK_DRAWING.md: the phone draws a
// visit's route over its own video as the home computer does. No drawing here: track-paint.js paints it.

// Averaging removes box jitter; retaining separated knots prevents loops when the bird stands still.
const TRACK_SMOOTHING_S = 0.5,
  TRACK_SAMPLES = 16,
  TRACK_FADE_S = 12,
  TRACK_FADED = 0.16,
  TRACK_NEAREST_S = 1.5;

export function trackMetrics(width, height) {
  const s = Math.min(width, height) / 1080;
  return {
    glowWidth: Math.max(4, 26 * s),
    edgeWidth: Math.max(2.5, 14 * s),
    lineWidth: Math.max(1.5, 9 * s),
    markSpacing: Math.max(22, 112 * s),
    markWidth: Math.max(1, 3.2 * s),
    markBack: Math.max(1.2, 3.84 * s),
    markTip: Math.max(0.8, 2.56 * s),
    markHalf: Math.max(1.4, 4.48 * s),
    markClear: Math.max(8, 32 * s),
    nodeOuter: Math.max(7, 15.2 * s),
    nodeRadius: Math.max(5.5, 12 * s),
    nodeRing: Math.max(1.5, 4 * s),
    nodeCentre: Math.max(1.8, 4.16 * s),
    endRadius: Math.max(2, 4 * s),
    fontSize: Math.max(13, 36 * s),
    secondSize: Math.max(12, 32 * s),
    gap: Math.max(8, 22 * s),
    margin: Math.max(4, 12 * s),
    padX: Math.max(9, 23.04 * s),
    padY: Math.max(5, 14.04 * s),
    labelRadius: Math.max(10, 25.2 * s),
  };
}

// Faint detections remain visible as markers, but cannot establish an arrival or extend the route.
export function trackLooks(looks) {
  return (looks || []).filter((look) => look.kind === "sure" && look.box).sort((a, b) => a.t - b.t);
}

export function nearestTrackLook(looks, t) {
  let nearest = null;
  for (const look of looks || []) if (!nearest || Math.abs(look.t - t) < Math.abs(nearest.t - t)) nearest = look;
  return nearest;
}

// A nearby future look may position the marker; it must not reveal a distance before its own timestamp.
export function latestTrackDistance(looks, t) {
  let latest = null;
  for (const look of looks || []) if (look.dist && look.t <= t && (!latest || look.t >= latest.t)) latest = look;
  return latest ? latest.dist : null;
}

export function trackClamp(value, minimum, maximum) {
  return Math.max(minimum, Math.min(value, maximum));
}

// Endpoints retain their exact detected centres; only the intermediate centres are averaged in time.
export function buildTrackPath(looks, width, height) {
  const chosen = trackLooks(looks),
    step = Math.max(3, (12 * Math.min(width, height)) / 1080),
    middles = chosen.map((look) => ({
      x: trackClamp((look.box.x + look.box.w / 2) * width, 0, width),
      y: trackClamp((look.box.y + look.box.h / 2) * height, 0, height),
      t: look.t,
    }));
  const smooth = middles.map((point, i) => {
    if (!i || i === middles.length - 1) return point;
    let x = 0,
      y = 0,
      weights = 0;
    for (const other of middles) {
      const weight = Math.exp(-((other.t - point.t) ** 2) / (2 * TRACK_SMOOTHING_S ** 2));
      x += weight * other.x;
      y += weight * other.y;
      weights += weight;
    }
    return { x: x / weights, y: y / weights, t: point.t };
  });
  const kept = smooth.slice(0, 1);
  for (const point of smooth.slice(1, -1)) {
    const last = kept[kept.length - 1];
    if (Math.hypot(point.x - last.x, point.y - last.y) >= step) kept.push(point);
  }
  if (smooth.length > 1) {
    const end = smooth[smooth.length - 1],
      last = kept[kept.length - 1];
    if (kept.length > 1 && Math.hypot(end.x - last.x, end.y - last.y) < step) kept.pop();
    kept.push(end);
  }
  const samples = catmullRomSamples(kept);
  let distance = 0;
  for (let i = 0; i < samples.length; i++) {
    const point = samples[i];
    point.x = trackClamp(point.x, 0, width);
    point.y = trackClamp(point.y, 0, height);
    if (i) distance += Math.hypot(point.x - samples[i - 1].x, point.y - samples[i - 1].y);
    point.d = distance;
  }
  const path = { looks: chosen, samples, width, height, markerTimes: [] };
  let start = samples.length ? samples[0].t : 0;
  for (const look of chosen) {
    start = projectTrackMarkerTime(path, look, start);
    path.markerTimes.push(start);
  }
  return path;
}

// Limiting each tangent to half its span prevents overshoot between close knots.
export function trackTangent(before, after, piece) {
  const x = (after.x - before.x) / 6,
    y = (after.y - before.y) / 6,
    length = Math.hypot(x, y),
    most = piece / 2;
  return length > most && length > 0 ? { x: (x * most) / length, y: (y * most) / length } : { x, y };
}

export function catmullRomSamples(points) {
  if (points.length < 2) return points.map((p) => ({ x: p.x, y: p.y, t: p.t }));
  const samples = [];
  for (let i = 0; i < points.length - 1; i++) {
    const before = points[i - 1] || points[i],
      from = points[i],
      to = points[i + 1],
      after = points[i + 2] || to,
      piece = Math.hypot(to.x - from.x, to.y - from.y),
      a = trackTangent(before, to, piece),
      b = trackTangent(from, after, piece),
      c1x = from.x + a.x,
      c1y = from.y + a.y,
      c2x = to.x - b.x,
      c2y = to.y - b.y;
    for (let k = 0; k < TRACK_SAMPLES; k++) {
      const s = k / TRACK_SAMPLES,
        r = 1 - s;
      samples.push({
        x: r * r * r * from.x + 3 * r * r * s * c1x + 3 * r * s * s * c2x + s * s * s * to.x,
        y: r * r * r * from.y + 3 * r * r * s * c1y + 3 * r * s * s * c2y + s * s * s * to.y,
        t: from.t + (to.t - from.t) * s,
      });
    }
  }
  const end = points[points.length - 1];
  samples.push({ x: end.x, y: end.y, t: end.t });
  return samples;
}

// Writes into the caller's storage, including the last sample index and arc length at or before the time.
export function trackPointAt(path, t, at) {
  const samples = path.samples;
  let low = 0,
    high = samples.length - 1;
  if (high < 0) {
    at.x = at.y = at.d = 0;
    at.index = -1;
    return at;
  }
  if (t <= samples[0].t || t >= samples[high].t) {
    const index = t <= samples[0].t ? 0 : high,
      point = samples[index];
    at.x = point.x;
    at.y = point.y;
    at.d = point.d;
    at.index = index;
    return at;
  }
  while (high - low > 1) {
    const middle = (low + high) >> 1;
    if (samples[middle].t <= t) low = middle;
    else high = middle;
  }
  const a = samples[low],
    b = samples[high],
    f = b.t > a.t ? (t - a.t) / (b.t - a.t) : 0;
  at.x = a.x + (b.x - a.x) * f;
  at.y = a.y + (b.y - a.y) * f;
  at.d = a.d + (b.d - a.d) * f;
  at.index = low;
  return at;
}

// Sequential caps preserve completed route legs without advancing repeated stationary looks into later movement.
export function trackMarkerTime(path, look) {
  if (!path.samples.length) return 0;
  let start = path.samples[0].t;
  for (let i = 0; i < path.looks.length; i++) {
    const prior = path.looks[i];
    if (prior === look) return path.markerTimes[i];
    if (look && prior.t < look.t) start = path.markerTimes[i];
  }
  return projectTrackMarkerTime(path, look, start);
}

export function projectTrackMarkerTime(path, look, start) {
  const samples = path.samples;
  if (!samples.length) return 0;
  const first = samples[0].t,
    last = samples[samples.length - 1].t,
    end = look && Number.isFinite(look.t) ? trackClamp(look.t, first, last) : last;
  if (!look || !look.box || !Number.isFinite(look.t) || samples.length === 1 || look.t <= first) return end;
  const x = trackClamp((look.box.x + look.box.w / 2) * path.width, 0, path.width),
    y = trackClamp((look.box.y + look.box.h / 2) * path.height, 0, path.height);
  let closest = Infinity,
    time = end;
  for (let i = 1; i < samples.length; i++) {
    const a = samples[i - 1],
      b = samples[i];
    if (b.t < start || a.t > end) continue;
    const duration = b.t - a.t,
      from = duration > 0 ? Math.max(0, (start - a.t) / duration) : 0,
      until = duration > 0 ? Math.min(1, (end - a.t) / duration) : 1;
    if (from > until) continue;
    const offsetX = b.x - a.x,
      offsetY = b.y - a.y,
      lengthSquared = offsetX * offsetX + offsetY * offsetY,
      fraction =
        lengthSquared > 0
          ? trackClamp(((x - a.x) * offsetX + (y - a.y) * offsetY) / lengthSquared, from, until)
          : until,
      distanceSquared = (a.x + offsetX * fraction - x) ** 2 + (a.y + offsetY * fraction - y) ** 2,
      projectedTime = a.t + duration * fraction;
    if (distanceSquared < closest - 1e-9 || (Math.abs(distanceSquared - closest) <= 1e-9 && projectedTime > time)) {
      closest = distanceSquared;
      time = projectedTime;
    }
  }
  return time;
}

// The drawing bridges only its newest 0.22 s into this exact marker centre, leaving older trail geometry stable.
export function trackEndpoint(path, t, at, look = null, sourceTime = t) {
  trackPointAt(path, t, at);
  at.pathX = at.x;
  at.pathY = at.y;
  if (at.index >= 0 && look && look.box && Math.abs(look.t - sourceTime) <= TRACK_NEAREST_S) {
    at.x = trackClamp((look.box.x + look.box.w / 2) * path.width, 0, path.width);
    at.y = trackClamp((look.box.y + look.box.h / 2) * path.height, 0, path.height);
  }
  at.offsetX = at.x - at.pathX;
  at.offsetY = at.y - at.pathY;
  return at;
}

export function trailStrength(age) {
  return Math.max(TRACK_FADED, Math.min(1, 1 - age / TRACK_FADE_S));
}

export function trackBoxesOverlap(a, b, gap) {
  return (
    a.left < b.left + b.width + gap &&
    a.left + a.width + gap > b.left &&
    a.top < b.top + b.height + gap &&
    a.top + a.height + gap > b.top
  );
}

// Slab clipping checks the whole segment, including one whose two endpoints lie outside the label.
export function trackSegmentMeetsBox(a, b, box, pad) {
  let low = 0,
    high = 1;
  for (const axis of ["x", "y"]) {
    const minimum = (axis === "x" ? box.left : box.top) - pad,
      maximum = (axis === "x" ? box.left + box.width : box.top + box.height) + pad,
      delta = b[axis] - a[axis];
    if (Math.abs(delta) < 1e-9) {
      if (a[axis] < minimum || a[axis] > maximum) return false;
    } else {
      const entry = (minimum - a[axis]) / delta,
        exit = (maximum - a[axis]) / delta;
      low = Math.max(low, Math.min(entry, exit));
      high = Math.min(high, Math.max(entry, exit));
      if (low > high) return false;
    }
  }
  return true;
}

// Arrival has priority after the bird label. No valid free space means no pill, rather than covered imagery.
// arrivalText: the arrival tag's words, in the screen's language.
export function layoutTrackLabels(path, width, height, measure, birdBox, birdLabel, arrivalText) {
  if (!path.samples.length) return { start: null };
  const m = trackMetrics(width, height),
    first = path.samples[0],
    label = {
      text: arrivalText,
      t: first.t,
      x: first.x,
      y: first.y,
      width: measure(arrivalText) + 2 * m.padX,
      height: m.fontSize * 1.74,
      left: 0,
      top: 0,
    },
    node = { left: first.x - m.nodeOuter, top: first.y - m.nodeOuter, width: m.nodeOuter * 2, height: m.nodeOuter * 2 },
    blockers = [node, birdBox, birdLabel].filter(Boolean),
    pathPad = m.glowWidth / 2 + m.margin;
  if (label.width > width - 2 * m.margin || label.height > height - 2 * m.margin) return { start: null };
  const fits = (left, top) => {
    label.left = left;
    label.top = top;
    if (
      left < m.margin ||
      top < m.margin ||
      left + label.width > width - m.margin ||
      top + label.height > height - m.margin
    )
      return false;
    if (blockers.some((box) => trackBoxesOverlap(label, box, m.margin))) return false;
    for (let i = 1; i < path.samples.length; i++)
      if (trackSegmentMeetsBox(path.samples[i - 1], path.samples[i], label, pathPad)) return false;
    return true;
  };
  const centre = trackClamp(first.x - label.width / 2, m.margin, width - label.width - m.margin),
    below = first.y + m.nodeOuter + m.gap,
    above = first.y - m.nodeOuter - m.gap - label.height,
    right = first.x + m.nodeOuter + m.gap,
    left = first.x - m.nodeOuter - m.gap - label.width;
  for (const top of [below, above]) for (const x of [centre, left, right]) if (fits(x, top)) return { start: label };
  for (const x of [right, left]) if (fits(x, first.y - label.height / 2)) return { start: label };
  const step = label.height + 2 * m.margin,
    columns = [centre, m.margin, (width - label.width) / 2, width - label.width - m.margin];
  let closest = Infinity,
    bestLeft = 0,
    bestTop = 0;
  for (let top = m.margin; top + label.height <= height - m.margin; top += step)
    for (const x of columns)
      if (fits(x, top)) {
        const distance = Math.hypot(x + label.width / 2 - first.x, top + label.height / 2 - first.y);
        if (distance < closest) {
          closest = distance;
          bestLeft = x;
          bestTop = top;
        }
      }
  if (closest < Infinity) {
    label.left = bestLeft;
    label.top = bestTop;
    return { start: label };
  }
  return { start: null };
}

// The fallback matches bird-marker.js when a box leaves no room for an external tag.
export function placeTrackBirdLabel(out, box, labelWidth, labelHeight, width, height, m = trackMetrics(width, height)) {
  out.width = Math.min(labelWidth, Math.max(0, width - 2 * m.margin));
  out.height = labelHeight;
  out.left = trackClamp(box.left + (box.width - out.width) / 2, m.margin, width - out.width - m.margin);
  if (box.top - m.gap - labelHeight >= m.margin) {
    out.top = box.top - m.gap - labelHeight;
    out.side = "above";
  } else if (box.top + box.height + m.gap + labelHeight <= height - m.margin) {
    out.top = box.top + box.height + m.gap;
    out.side = "below";
  } else {
    out.top = trackClamp(box.top + m.gap, m.margin, Math.max(m.margin, height - labelHeight - m.margin));
    out.side = "inside";
  }
  return out;
}
