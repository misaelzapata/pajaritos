// The camera region used for each detection look.
import { recording } from "../state/activity.js";
import { frameHeight, frameWidth, squareAround } from "../camera/frame.js";
import { zone, zoneInPixels } from "../camera/zone.js";
import { lastBox, lastBoxUntil, weakHits } from "../detection/bird-track.js";
let tileIndex = 0;

// After a recording look misses the bird, follow small motion away from the crop centre. Otherwise expand the
// previous crop by half: a wider crop can shrink a small bird below the finder resolution.
export function nextTrackingRegion(previousRegion, motion) {
  const minimumSidePx = Math.min(frameWidth(), frameHeight()) * 0.3,
    motionBox = motion && motion.birdBox;
  if (motionBox && Math.max(motionBox.w, motionBox.h) <= minimumSidePx * 2) {
    const centerXPx = motionBox.x + motionBox.w / 2,
      centerYPx = motionBox.y + motionBox.h / 2;
    if (
      Math.abs(centerXPx - previousRegion.x - previousRegion.w / 2) > previousRegion.w / 4 ||
      Math.abs(centerYPx - previousRegion.y - previousRegion.h / 2) > previousRegion.h / 4
    )
      return squareAround(motionBox, 1.6, minimumSidePx);
  }
  if (lastBox) return squareAround(lastBox, 4, minimumSidePx * 1.5);
  return zoneInPixels() || { x: 0, y: 0, w: frameWidth(), h: frameHeight() };
}

// Choose the region inspected by the current look.
export function chooseLookRegion(motion) {
  const minimumSidePx = Math.min(frameWidth(), frameHeight()) * 0.3;
  if (recording && lastBox) return squareAround(lastBox, 2.5, minimumSidePx);
  // a faint bird waits for its second look (two in a row start a visit): that look goes back to it, not to the next tile
  if (weakHits && lastBox && Date.now() < lastBoxUntil) return squareAround(lastBox, 1.6, minimumSidePx);
  if (motion.birdBox) return squareAround(motion.birdBox, 1.6, minimumSidePx);
  // Inspect large areas as overlapping tiles, with occasional full-area looks, to retain small still birds at
  // finder resolution. Use the full frame without a feeder zone; a marked zone also limits where birds count.
  {
    const zoneBox = zone ? zoneInPixels() : { x: 0, y: 0, w: frameWidth(), h: frameHeight() },
      tileSidePx = Math.max(360, minimumSidePx * 1.15);
    if (zoneBox.w <= tileSidePx * 1.4 && zoneBox.h <= tileSidePx * 1.4) return zoneBox;
    const columnCount = Math.ceil(zoneBox.w / (tileSidePx * 0.8)),
      rowCount = Math.ceil(zoneBox.h / (tileSidePx * 0.8)),
      tileCount = columnCount * rowCount,
      currentTileIndex = tileIndex++ % (tileCount + 1);
    if (currentTileIndex === tileCount) return zoneBox;
    const tileWidthPx = Math.min(tileSidePx, zoneBox.w),
      tileHeightPx = Math.min(tileSidePx, zoneBox.h),
      column = currentTileIndex % columnCount,
      row = Math.floor(currentTileIndex / columnCount);
    return {
      x: zoneBox.x + (columnCount > 1 ? (column * (zoneBox.w - tileWidthPx)) / (columnCount - 1) : 0),
      y: zoneBox.y + (rowCount > 1 ? (row * (zoneBox.h - tileHeightPx)) / (rowCount - 1) : 0),
      w: tileWidthPx,
      h: tileHeightPx,
    };
  }
}
