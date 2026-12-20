// The bird marker: rounded corners with a soft glow and a name tag, coloured by what the finder sees.
// Four rounded corners with a soft glow around what the finder sees, and a dark label pill with a dot of the marker's
// colour, above the box, or below it when the box touches the top. The colour says what it is: a bird, a bird it is
// not sure of yet (also dashed, for eyes that do not tell amber from green), or a person or pet that stops the
// recording. The live overlay redraws it four times a second while watching, on old phones too, so a draw allocates
// nothing: colours and dashes are constants, a label's width is measured once per text and a placement is written
// into one object.
const MARKER_INKS = {
  bird: {
    line: "#46c07a",
    glow: "rgba(70, 192, 122, 0.35)",
    ring: "rgba(70, 192, 122, 0.6)",
  },
  unsure: {
    line: "#ffbe2e",
    glow: "rgba(255, 190, 46, 0.35)",
    ring: "rgba(255, 190, 46, 0.6)",
  },
  blocker: {
    line: "#3b8fd9",
    glow: "rgba(59, 143, 217, 0.35)",
    ring: "rgba(59, 143, 217, 0.6)",
  },
  choice: {
    line: "#ffffff",
    glow: "rgba(255, 255, 255, 0.3)",
    ring: "rgba(255, 255, 255, 0.55)",
  },
};
// Sizes in CSS pixels; a canvas shown scaled down (a photo) passes its scale.
const LINE_WIDTH = 3,
  GLOW_WIDTH = 9,
  EDGE_WIDTH = 5,
  EDGE_INK = "rgba(0, 0, 0, 0.45)",
  LONGEST_ARM = 18,
  ARM_SHARE = 0.34,
  CORNER_RADIUS = 10,
  DASH_WIDTH = 1.5,
  UNSURE_DASH = [6, 5],
  NO_DASH = [],
  LABEL_HEIGHT = 24,
  LABEL_GAP = 8,
  LABEL_TEXT_LEFT = 21,
  LABEL_TEXT_RIGHT = 11,
  DOT_CENTRE = 11,
  DOT_RADIUS = 4,
  DOT_GLOW_RADIUS = 6.5,
  LABEL_INK = "#fff",
  LABEL_BACKGROUND = "rgba(10, 14, 12, 0.76)",
  LABEL_FONT_PX = 13,
  LABEL_FONT_FAMILY = "ui-rounded, system-ui, sans-serif",
  LABEL_FONT = "800 13px ui-rounded, system-ui, sans-serif",
  FULL_TURN = Math.PI * 2;
// Label widths at LABEL_FONT, by text; a score changes the text, so the store is emptied when it grows.
const labelWidths = new Map(),
  MOST_LABEL_WIDTHS = 256;
// Label texts by their words, so a redraw does not build them again.
const nameTags = new Map(),
  MOST_NAME_TAGS = 32;
const labelPlace = { x: 0, y: 0 };

// How long a corner's arms are: a fixed length, shorter on a small box so the corners never meet.
export function cornerArm(width, height, scale) {
  return Math.min(LONGEST_ARM * scale, ARM_SHARE * Math.min(width, height));
}

// Where a label goes: centred on the box and above it; below it when there is no room above (the box touches the
// top); inside its top edge when neither fits. Always inside the area from side to side. Writes into place.
export function placeLabel(place, left, top, width, height, labelWidth, labelHeight, gap, areaWidth, areaHeight) {
  const margin = gap / 2;
  place.x = Math.max(margin, Math.min(left + (width - labelWidth) / 2, areaWidth - labelWidth - margin));
  if (top - gap - labelHeight >= margin) place.y = top - gap - labelHeight;
  else if (top + height + gap + labelHeight <= areaHeight - margin) place.y = top + height + gap;
  else place.y = Math.max(margin, Math.min(top + gap, areaHeight - labelHeight - margin));
  return place;
}

// «Words», a marker's label, with a capital first letter: the pill reads as a name tag. It never carries the
// finder's score: people are not shown a model's probability.
export function nameTag(words) {
  let tag = nameTags.get(words);
  if (tag === undefined) {
    if (nameTags.size >= MOST_NAME_TAGS) nameTags.clear();
    tag = words.charAt(0).toUpperCase() + words.slice(1);
    nameTags.set(words, tag);
  }
  return tag;
}

function labelWidth(context, label) {
  let width = labelWidths.get(label);
  if (width === undefined) {
    if (labelWidths.size >= MOST_LABEL_WIDTHS) labelWidths.clear();
    context.font = LABEL_FONT;
    width = context.measureText(label).width;
    labelWidths.set(label, width);
  }
  return width;
}

function traceRoundedRectangle(context, left, top, width, height, radius) {
  context.beginPath();
  context.moveTo(left + radius, top);
  context.arcTo(left + width, top, left + width, top + height, radius);
  context.arcTo(left + width, top + height, left, top + height, radius);
  context.arcTo(left, top + height, left, top, radius);
  context.arcTo(left, top, left + width, top, radius);
  context.closePath();
}

function traceCorners(context, left, top, width, height, arm, radius) {
  const right = left + width,
    bottom = top + height;
  context.beginPath();
  context.moveTo(left, top + arm);
  context.arcTo(left, top, left + arm, top, radius);
  context.lineTo(left + arm, top);
  context.moveTo(right - arm, top);
  context.arcTo(right, top, right, top + arm, radius);
  context.lineTo(right, top + arm);
  context.moveTo(right, bottom - arm);
  context.arcTo(right, bottom, right - arm, bottom, radius);
  context.lineTo(right - arm, bottom);
  context.moveTo(left + arm, bottom);
  context.arcTo(left, bottom, left, bottom - arm, radius);
  context.lineTo(left, bottom - arm);
}

// A photo also lists its names in the accessible description and in the results. Keep a face, a crest or
// another bird clear when a narrow picture leaves no space for a name tag. Live alerts stay visible.
function reservePhotoLabel(top, bottom, w, h, areaHeight, scale, occupied) {
  const edge = (LABEL_GAP * scale) / 2;
  const x = labelPlace.x;
  const above = Math.max(edge, top - LABEL_GAP * scale - h);
  const below = Math.min(areaHeight - edge - h, bottom + LABEL_GAP * scale);
  for (const y of [above, below]) {
    const overlaps = occupied.some(
      (box) => x < box.x + box.w + edge && x + w + edge > box.x && y < box.y + box.h + edge && y + h + edge > box.y,
    );
    if (overlaps) continue;
    labelPlace.y = y;
    occupied.push({ x, y, w, h });
    return true;
  }
  return false;
}

function drawLabel(context, ink, label, left, top, width, height, areaWidth, areaHeight, scale, occupied) {
  const textRoom = areaWidth - (LABEL_GAP + LABEL_TEXT_LEFT + LABEL_TEXT_RIGHT) * scale,
    badgeHeight = LABEL_HEIGHT * scale;
  if (textRoom < LABEL_FONT_PX * scale || areaHeight < badgeHeight + LABEL_GAP * scale) return;
  const textWidth = labelWidth(context, label) * scale,
    badgeWidth = Math.min(textWidth, textRoom) + (LABEL_TEXT_LEFT + LABEL_TEXT_RIGHT) * scale;
  placeLabel(labelPlace, left, top, width, height, badgeWidth, badgeHeight, LABEL_GAP * scale, areaWidth, areaHeight);
  if (occupied && !reservePhotoLabel(top, top + height, badgeWidth, badgeHeight, areaHeight, scale, occupied)) return;
  traceRoundedRectangle(context, labelPlace.x, labelPlace.y, badgeWidth, badgeHeight, badgeHeight / 2);
  context.fillStyle = LABEL_BACKGROUND;
  context.fill();
  context.lineWidth = scale;
  context.strokeStyle = ink.ring;
  context.stroke();
  const middle = labelPlace.y + badgeHeight / 2;
  context.beginPath();
  context.arc(labelPlace.x + DOT_CENTRE * scale, middle, DOT_GLOW_RADIUS * scale, 0, FULL_TURN);
  context.fillStyle = ink.glow;
  context.fill();
  context.beginPath();
  context.arc(labelPlace.x + DOT_CENTRE * scale, middle, DOT_RADIUS * scale, 0, FULL_TURN);
  context.fillStyle = ink.line;
  context.fill();
  // A scaled font is a new text: only a photo is drawn scaled, once per bird, never in the watch loop.
  context.font = scale === 1 ? LABEL_FONT : "800 " + LABEL_FONT_PX * scale + "px " + LABEL_FONT_FAMILY;
  context.textAlign = "left";
  context.textBaseline = "middle";
  context.fillStyle = LABEL_INK;
  const textLeft = labelPlace.x + LABEL_TEXT_LEFT * scale;
  if (textWidth > textRoom) context.fillText(label, textLeft, middle + scale, textRoom);
  else context.fillText(label, textLeft, middle + scale);
}

// kind: "bird", "unsure", "blocker" or "choice" (another bird of a photo, one tap away). The box and the area are in the context's units; scale sizes the marker for a
// canvas that is shown smaller or larger than its pixels. An empty label draws the corners alone.
export function drawMarker(context, kind, left, top, width, height, label, areaWidth, areaHeight, scale = 1, occupied) {
  // A detection can straddle a frame edge. Never place the opposite corners outside the visible image.
  const right = Math.min(areaWidth, left + width),
    bottom = Math.min(areaHeight, top + height);
  left = Math.max(0, left);
  top = Math.max(0, top);
  width = right - left;
  height = bottom - top;
  if (!(width > 0 && height > 0 && scale > 0)) return;
  const ink = MARKER_INKS[kind],
    arm = cornerArm(width, height, scale),
    radius = Math.min(arm * 0.55, CORNER_RADIUS * scale);
  context.save();
  context.lineCap = "round";
  context.lineJoin = "round";
  if (kind === "unsure") {
    traceRoundedRectangle(context, left, top, width, height, radius);
    context.setLineDash(scale === 1 ? UNSURE_DASH : [UNSURE_DASH[0] * scale, UNSURE_DASH[1] * scale]);
    context.lineWidth = DASH_WIDTH * scale;
    context.strokeStyle = ink.line;
    context.stroke();
    context.setLineDash(NO_DASH);
  }
  // The glow, a dark edge and the colour, stroked over one another: no shadow blur, which is slow on old phones.
  traceCorners(context, left, top, width, height, arm, radius);
  context.lineWidth = GLOW_WIDTH * scale;
  context.strokeStyle = ink.glow;
  context.stroke();
  context.lineWidth = EDGE_WIDTH * scale;
  context.strokeStyle = EDGE_INK;
  context.stroke();
  context.lineWidth = LINE_WIDTH * scale;
  context.strokeStyle = ink.line;
  context.stroke();
  if (label) drawLabel(context, ink, label, left, top, width, height, areaWidth, areaHeight, scale, occupied);
  context.restore();
}
