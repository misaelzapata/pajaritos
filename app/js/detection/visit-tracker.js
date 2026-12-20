// Track a confirmed bird on the motion reader's 64 x 48 picture. Predictions are for the overlay only.
const WIDTH = 64,
  HEIGHT = 48;
// The first watch tick strictly past the two-second refresh is at 2250 ms.
const MAX_AGE_MS = 2250;

function difference(a, b, i, j) {
  return Math.max(Math.abs(a[i] - b[j]), Math.abs(a[i + 1] - b[j + 1]), Math.abs(a[i + 2] - b[j + 2]));
}

// Anchor every search to the finder, never to another prediction. A one-cell border gives a solid bird
// against the background a measurable edge. Tiny, clipped and very large patches stay with the finder.
export function createVisitTrack(box, pixels, width, height, at) {
  if (
    !box ||
    !pixels ||
    pixels.length !== WIDTH * HEIGHT * 4 ||
    !(width > 0 && height > 0) ||
    ![box.x, box.y, box.w, box.h, at].every(Number.isFinite)
  )
    return null;
  const cellWidth = width / WIDTH,
    cellHeight = height / HEIGHT;
  const left = Math.floor(box.x / cellWidth) - 1,
    right = Math.ceil((box.x + box.w) / cellWidth) + 1;
  const top = Math.floor(box.y / cellHeight) - 1,
    bottom = Math.ceil((box.y + box.h) / cellHeight) + 1;
  const area = (right - left) * (bottom - top);
  if (
    left < 1 ||
    top < 1 ||
    right >= WIDTH ||
    bottom >= HEIGHT ||
    area > 256 ||
    box.w < 2 * cellWidth ||
    box.h < 2 * cellHeight
  )
    return null;
  function follow(current, now) {
    if (now < at || now - at > MAX_AGE_MS || current?.length !== pixels.length) return null;
    // Check the whole grid, including outside the feeder. A new region must not hide behind a good patch match.
    for (let y = 0; y < HEIGHT; y++) {
      for (let x = 0; x < WIDTH; x++) {
        if (x >= left && x < right && y >= top && y < bottom) continue;
        const i = (y * WIDTH + x) * 4;
        if (difference(pixels, current, i, i) > 22) return null;
      }
    }
    let best = Infinity,
      second = Infinity,
      columnOffset = 0,
      rowOffset = 0;
    for (let row = -1; row <= 1; row++) {
      for (let column = -1; column <= 1; column++) {
        let error = 0;
        const offset = (row * WIDTH + column) * 4;
        // Remaining differences cannot improve the two smallest errors once this row reaches second place.
        for (let y = top; y < bottom && error < second; y++)
          for (let x = left; x < right; x++) {
            const i = (y * WIDTH + x) * 4;
            error += difference(pixels, current, i, i + offset);
          }
        if (error < best) {
          second = best;
          best = error;
          columnOffset = column;
          rowOffset = row;
        } else second = Math.min(second, error);
      }
    }
    // Reject both a poor match and a flat or ambiguous patch.
    if (best > 8 * area || second - best < 4 * area) return null;
    return { x: box.x + columnOffset * cellWidth, y: box.y + rowOffset * cellHeight, w: box.w, h: box.h };
  }
  return { follow };
}

// Each crop also checks people and pets. Even a very good motion match cannot replace that check.
// Reuse only a single sure bird from the same deterministic finder on exactly the same model input.
// A new frame still goes through all current zone, guard, recording and stillness rules.
export function sameCrop(previous, current) {
  if (!previous || previous.length !== current.length || !current.length) return false;
  for (let i = 0; i < current.length; i++) if (previous[i] !== current[i]) return false;
  return true;
}
