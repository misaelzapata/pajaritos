// Rectangle and frame geometry helpers.
export function median(values) {
  const sortedValues = values.filter((value) => value > 0).sort((firstValue, secondValue) => firstValue - secondValue);
  return sortedValues.length ? sortedValues[sortedValues.length >> 1] : null;
}

export function overlap(firstBox, secondBox) {
  const overlapWidth = Math.max(
      0,
      Math.min(firstBox.x + firstBox.w, secondBox.x + secondBox.w) - Math.max(firstBox.x, secondBox.x),
    ),
    overlapHeight = Math.max(
      0,
      Math.min(firstBox.y + firstBox.h, secondBox.y + secondBox.h) - Math.max(firstBox.y, secondBox.y),
    );
  return (overlapWidth * overlapHeight) / Math.max(1, Math.min(firstBox.w * firstBox.h, secondBox.w * secondBox.h));
}

// The visible picture inside object-fit: contain. Reuse the result object on video frames.
export function containedPicture(width, height, areaWidth, areaHeight, out = {}) {
  const scale = width && height ? Math.min(areaWidth / width, areaHeight / height) : 0;
  out.scale = scale;
  out.width = width * scale;
  out.height = height * scale;
  out.left = (areaWidth - out.width) / 2;
  out.top = (areaHeight - out.height) / 2;
  return out;
}

// Only the image accepts a new touch. A drag already in progress stops at the image edge.
export function picturePoint(bounds, width, height, clientX, clientY, dragging = false) {
  const picture = containedPicture(width, height, bounds.width, bounds.height);
  if (!(picture.scale > 0)) return null;
  const x = (clientX - bounds.left - picture.left) / picture.scale,
    y = (clientY - bounds.top - picture.top) / picture.scale;
  if (!dragging && (x < 0 || y < 0 || x > width || y > height)) return null;
  return { x: Math.max(0, Math.min(width, x)), y: Math.max(0, Math.min(height, y)), scale: picture.scale };
}
