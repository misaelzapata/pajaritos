// The 4:3 crop of a visit photo around a bird: the bird always whole inside it, with room around it.
// The crop is sized first and placed second, so a bird at an edge of the frame stays inside it: a square clamped to
// the frame and then trimmed to 4:3 could leave a small bird at the top or bottom edge outside the photo.
const PHOTO_ASPECT = 4 / 3;
// The crop's width is this many times the bird's longer side, and at least this share of the frame's short side.
const BIRD_MARGIN = 2.2,
  SMALLEST_FRAME_SHARE = 0.25;
// A tall bird gets at least this much room above and below it together.
const TALL_BIRD_MARGIN = 1.2;

function placeAlong(center, size, frameSize) {
  const lowest = Math.min(0, frameSize - size),
    highest = Math.max(0, frameSize - size);
  return Math.min(Math.max(center - size / 2, lowest), highest);
}

// The crop in frame pixels: 4:3, as large as the frame allows, never smaller than the bird. When the bird is too
// tall for a 4:3 crop inside the frame, the crop is larger than the frame and drawPhotoCrop pads it.
export function photoCropAround(box, frameWidth, frameHeight) {
  if (!box) return { x: 0, y: 0, w: frameWidth, h: frameHeight };
  let width = Math.max(Math.max(box.w, box.h) * BIRD_MARGIN, Math.min(frameWidth, frameHeight) * SMALLEST_FRAME_SHARE),
    height = width / PHOTO_ASPECT;
  if (height < box.h * TALL_BIRD_MARGIN) {
    height = box.h * TALL_BIRD_MARGIN;
    width = height * PHOTO_ASPECT;
  }
  const scale = Math.max(Math.min(1, frameWidth / width, frameHeight / height), box.w / width, box.h / height);
  width *= scale;
  height *= scale;
  return {
    x: placeAlong(box.x + box.w / 2, width, frameWidth),
    y: placeAlong(box.y + box.h / 2, height, frameHeight),
    w: width,
    h: height,
  };
}

export function boxInPhoto(box, crop, photo) {
  if (!box) return null;
  const scaleX = photo.width / crop.w,
    scaleY = photo.height / crop.h;
  return { x: (box.x - crop.x) * scaleX, y: (box.y - crop.y) * scaleY, w: box.w * scaleX, h: box.h * scaleY };
}

// Where the frame's part of a crop goes on a canvas of canvasWidth x canvasHeight: a source rectangle inside the frame
// and its destination. Browsers differ when a source rectangle leaves the image, so the rectangles never do.
export function photoCropRectangles(crop, frameWidth, frameHeight, canvasWidth, canvasHeight) {
  const left = Math.max(0, crop.x),
    top = Math.max(0, crop.y),
    right = Math.min(frameWidth, crop.x + crop.w),
    bottom = Math.min(frameHeight, crop.y + crop.h),
    scaleX = canvasWidth / crop.w,
    scaleY = canvasHeight / crop.h;
  return {
    sourceX: left,
    sourceY: top,
    sourceWidth: right - left,
    sourceHeight: bottom - top,
    targetX: (left - crop.x) * scaleX,
    targetY: (top - crop.y) * scaleY,
    targetWidth: (right - left) * scaleX,
    targetHeight: (bottom - top) * scaleY,
  };
}

// Draws the crop of source (a frame of frameWidth x frameHeight) over the whole of context's canvas; a part of the
// crop outside the frame stays the canvas' background.
export function drawPhotoCrop(context, source, crop, frameWidth, frameHeight) {
  const canvas = context.canvas,
    place = photoCropRectangles(crop, frameWidth, frameHeight, canvas.width, canvas.height);
  if (place.sourceWidth <= 0 || place.sourceHeight <= 0) return;
  context.drawImage(
    source,
    place.sourceX,
    place.sourceY,
    place.sourceWidth,
    place.sourceHeight,
    place.targetX,
    place.targetY,
    place.targetWidth,
    place.targetHeight,
  );
}
