// Motion measurements and thresholds.
import { noteStepIfSlow } from "../core/steps.js";
import { frameHeight, frameWidth } from "../camera/frame.js";
import { zone } from "../camera/zone.js";
import { readMotionFrameOnPage } from "./frame-reader.js";
let motionBackground = null;
// Count the cells of the 64x48 motion grid under a frame-pixel region and those of them that changed after sinceAt.
function countChangedCells(region, sinceAt) {
  const firstColumn = Math.max(0, Math.floor((region.x / frameWidth()) * 64)),
    lastColumn = Math.min(63, Math.floor(((region.x + region.w) / frameWidth()) * 64));
  const firstRow = Math.max(0, Math.floor((region.y / frameHeight()) * 48)),
    lastRow = Math.min(47, Math.floor(((region.y + region.h) / frameHeight()) * 48));
  let changedCellCount = 0;
  for (let row = firstRow; row <= lastRow; row++)
    for (let column = firstColumn; column <= lastColumn; column++)
      if (cellChangedAt[row * 64 + column] > sinceAt) changedCellCount++;
  const cellCount = Math.max(0, lastColumn - firstColumn + 1) * Math.max(0, lastRow - firstRow + 1);
  return { changedCellCount, cellCount };
}
// Check whether enough motion cells in targetBox changed since sinceAt. minimumCells requires that many cells,
// capped at the box size.
export function motionInBox(targetBox, sinceAt, minimumCells) {
  const { changedCellCount, cellCount } = countChangedCells(targetBox, sinceAt);
  return changedCellCount >= (minimumCells ? Math.min(minimumCells, cellCount) : Math.max(3, 0.05 * cellCount));
}
// The share of the grid cells under region that changed after sinceAt: motion where a thing is, whatever moves
// elsewhere in the picture. A region outside the frame has no cells and no motion.
export function changedShareIn(region, sinceAt) {
  const { changedCellCount, cellCount } = countChangedCells(region, sinceAt);
  return cellCount ? changedCellCount / cellCount : 0;
}

// Record the last change time of each cell in the 64x48 motion grid.
let cellChangedAt;
export function initMotionChangeTimes() {
  cellChangedAt = new Float64Array(3072);
}
let currentMotionCells, previousMotionCells, persistentByPatch;
export function initMotionCellBuffers() {
  currentMotionCells = new Uint8Array(3072);
  previousMotionCells = new Uint8Array(3072);
  persistentByPatch = new Uint8Array(16 * 12);
}
// Count either sign of contrast, but only when this cell stayed on the same side of the background.
// A leaf alternating between light and dark can otherwise look like a stationary bird on every tick.
function persisted(index) {
  return currentMotionCells[index] && currentMotionCells[index] === previousMotionCells[index];
}

// pixels is a 64x48 RGBA frame from readMotionFrame; a missing frame triggers a page read.
export function measureMotion(pixels, checkDarkness = false) {
  if (!pixels) pixels = readMotionFrameOnPage();
  const motionStartedAt = performance.now();
  if (!motionBackground) {
    motionBackground = new Float32Array(3072);
    for (let cellIndex = 0; cellIndex < 3072; cellIndex++)
      motionBackground[cellIndex] = (pixels[cellIndex * 4] + pixels[cellIndex * 4 + 1] + pixels[cellIndex * 4 + 2]) / 3;
    previousMotionCells.fill(0);
    return { ratio: 0 };
  }
  const zoneBounds = zone ? [zone.x * 64, zone.y * 48, (zone.x + zone.w) * 64, (zone.y + zone.h) * 48] : [0, 0, 64, 48];
  // a band around the zone (half its size): a bird coming in moves there first (only to catch its arrival photo)
  const borderBounds = zone
    ? [
        zoneBounds[0] - (zoneBounds[2] - zoneBounds[0]) / 2,
        zoneBounds[1] - (zoneBounds[3] - zoneBounds[1]) / 2,
        zoneBounds[2] + (zoneBounds[2] - zoneBounds[0]) / 2,
        zoneBounds[3] + (zoneBounds[3] - zoneBounds[1]) / 2,
      ]
    : null;
  const changedCellsByBlock = new Uint8Array(96),
    borderChangedCellsByBlock = new Uint8Array(96);
  // Reuse the whole 64x48 grid, including cells outside the feeder zone. Stop summing as soon as the picture
  // cannot be dark. A bright patch or a mean of two levels out of 255 is enough to wake the finder.
  let dark = checkDarkness,
    brightnessSum = 0;
  persistentByPatch.fill(0);
  let largestPatch = 0;
  let tinyPatch = 1;
  let adjacentPair = false;
  let changedCellCount = 0,
    zoneCellCount = 0,
    outsideChangedCellCount = 0;
  for (let row = 0; row < 48; row++)
    for (let column = 0; column < 64; column++) {
      const cellIndex = row * 64 + column,
        brightness = (pixels[cellIndex * 4] + pixels[cellIndex * 4 + 1] + pixels[cellIndex * 4 + 2]) / 3,
        isInsideZone = column >= zoneBounds[0] && column < zoneBounds[2] && row >= zoneBounds[1] && row < zoneBounds[3];
      if (dark) {
        brightnessSum += brightness;
        if (brightness >= 40 || brightnessSum >= 2 * 3072) dark = false;
      }
      const difference = brightness - motionBackground[cellIndex];
      const hasChanged = Math.abs(difference) > 22;
      if (hasChanged) cellChangedAt[cellIndex] = Date.now();
      currentMotionCells[cellIndex] = isInsideZone && hasChanged ? (difference > 0 ? 1 : 2) : 0;
      if (isInsideZone) {
        zoneCellCount++;
        if (hasChanged) {
          changedCellCount++;
          // Up to four sorted 12-bit grid positions and a leading one fit exactly in a JS number.
          if (changedCellCount <= 4) tinyPatch = tinyPatch * 4096 + cellIndex;
          if (persisted(cellIndex)) {
            // Apply the sensitivity to a 4x4 patch as well as to the whole zone. Require two neighbours,
            // including pairs across a patch boundary. Leave the raw motion and privacy grids intact.
            const count = ++persistentByPatch[(row >> 2) * 16 + (column >> 2)];
            largestPatch = Math.max(largestPatch, count);
            adjacentPair ||= (column > 0 && persisted(cellIndex - 1)) || (row > 0 && persisted(cellIndex - 64));
          }
          changedCellsByBlock[(row >> 3) * 8 + (column >> 3)]++;
        }
      } else if (hasChanged) {
        outsideChangedCellCount++;
        if (
          borderBounds &&
          column >= borderBounds[0] &&
          column < borderBounds[2] &&
          row >= borderBounds[1] &&
          row < borderBounds[3]
        )
          borderChangedCellsByBlock[(row >> 3) * 8 + (column >> 3)]++;
      }
      motionBackground[cellIndex] = motionBackground[cellIndex] * 0.9 + brightness * 0.1;
    }
  let firstBlockColumn = 99,
    firstBlockRow = 99,
    lastBlockColumn = -1,
    lastBlockRow = -1;
  for (let blockIndex = 0; blockIndex < 48; blockIndex++)
    if (changedCellsByBlock[blockIndex] >= 4) {
      const blockColumn = blockIndex % 8,
        blockRow = blockIndex >> 3;
      firstBlockColumn = Math.min(firstBlockColumn, blockColumn);
      firstBlockRow = Math.min(firstBlockRow, blockRow);
      lastBlockColumn = Math.max(lastBlockColumn, blockColumn);
      lastBlockRow = Math.max(lastBlockRow, blockRow);
    }
  let motionBox =
    lastBlockColumn < 0
      ? null
      : {
          x: ((firstBlockColumn * 8) / 64) * frameWidth(),
          y: ((firstBlockRow * 8) / 48) * frameHeight(),
          w: (((lastBlockColumn - firstBlockColumn + 1) * 8) / 64) * frameWidth(),
          h: (((lastBlockRow - firstBlockRow + 1) * 8) / 48) * frameHeight(),
        };
  // A small bird (a sparrow 4 m away is about one cell in Full HD) changes too few cells for a block: two cells side by
  // side that changed, one of them in the tick before too (a bird stays changed for a while; leaves in the wind flicker)
  if (!motionBox && changedCellCount >= 2) {
    let firstCellColumn = 99,
      firstCellRow = 99,
      lastCellColumn = -1,
      lastCellRow = -1;
    for (let row = 0; row < 48; row++)
      for (let column = 0; column < 64; column++) {
        const cellIndex = row * 64 + column;
        if (
          currentMotionCells[cellIndex] &&
          previousMotionCells[cellIndex] &&
          ((column > 0 && currentMotionCells[cellIndex - 1]) ||
            (column < 63 && currentMotionCells[cellIndex + 1]) ||
            (row > 0 && currentMotionCells[cellIndex - 64]) ||
            (row < 47 && currentMotionCells[cellIndex + 64]))
        ) {
          firstCellColumn = Math.min(firstCellColumn, column);
          firstCellRow = Math.min(firstCellRow, row);
          lastCellColumn = Math.max(lastCellColumn, column);
          lastCellRow = Math.max(lastCellRow, row);
        }
      }
    if (lastCellColumn >= 0)
      motionBox = {
        x: (firstCellColumn / 64) * frameWidth(),
        y: (firstCellRow / 48) * frameHeight(),
        w: ((lastCellColumn - firstCellColumn + 1) / 64) * frameWidth(),
        h: ((lastCellRow - firstCellRow + 1) / 48) * frameHeight(),
      };
  }
  previousMotionCells.set(currentMotionCells);
  let firstBorderBlockColumn = 99,
    firstBorderBlockRow = 99,
    lastBorderBlockColumn = -1,
    lastBorderBlockRow = -1;
  for (let blockIndex = 0; blockIndex < 48; blockIndex++)
    if (borderChangedCellsByBlock[blockIndex] >= 4) {
      const blockColumn = blockIndex % 8,
        blockRow = blockIndex >> 3;
      firstBorderBlockColumn = Math.min(firstBorderBlockColumn, blockColumn);
      firstBorderBlockRow = Math.min(firstBorderBlockRow, blockRow);
      lastBorderBlockColumn = Math.max(lastBorderBlockColumn, blockColumn);
      lastBorderBlockRow = Math.max(lastBorderBlockRow, blockRow);
    }
  const borderMotionBox =
    lastBorderBlockColumn < 0
      ? null
      : {
          x: ((firstBorderBlockColumn * 8) / 64) * frameWidth(),
          y: ((firstBorderBlockRow * 8) / 48) * frameHeight(),
          w: (((lastBorderBlockColumn - firstBorderBlockColumn + 1) * 8) / 64) * frameWidth(),
          h: (((lastBorderBlockRow - firstBorderBlockRow + 1) * 8) / 48) * frameHeight(),
        };
  noteStepIfSlow("motion", motionStartedAt);
  // Return the count of motion cells that changed outside the zone.
  return {
    ratio: zoneCellCount ? changedCellCount / zoneCellCount : 0,
    tinyPatch: changedCellCount > 0 && changedCellCount <= 4 ? tinyPatch : null,
    localRatio: adjacentPair ? Math.max(2, largestPatch) / 16 : 0,
    birdBox: motionBox,
    borderBox: borderMotionBox,
    outsideChangedCells: outsideChangedCellCount,
    pixels,
    dark,
  };
}

// A new patch can straddle the 8x8 blocks used to choose the crop. The leading cells may not yet
// form a block. Shift the first crop just enough to include every changed cell if they all fit.
// The grid belongs to the current tick and must be read before yielding to another picture.
export function includeLocalMotion(region) {
  const cellW = frameWidth() / 64,
    cellH = frameHeight() / 48;
  let minX = 0,
    minY = 0,
    maxX = frameWidth() - region.w,
    maxY = frameHeight() - region.h;
  for (let index = 0; index < currentMotionCells.length; index++) {
    if (!currentMotionCells[index]) continue;
    const x = (index % 64) * cellW,
      y = (index >> 6) * cellH;
    minX = Math.max(minX, x + cellW - region.w);
    minY = Math.max(minY, y + cellH - region.h);
    maxX = Math.min(maxX, x);
    maxY = Math.min(maxY, y);
    if (minX > maxX || minY > maxY) return region;
  }
  return { ...region, x: Math.max(minX, Math.min(maxX, region.x)), y: Math.max(minY, Math.min(maxY, region.y)) };
}

// Find the centre of at least three cells changed inside region since changedSince, or return null. With birdBox,
// require the changed cells to fit a bird-sized patch so motion from surrounding plants does not count.
export function motionCentroid(region, changedSince, birdBox) {
  const firstColumn = Math.max(0, Math.floor((region.x / frameWidth()) * 64)),
    lastColumn = Math.min(63, Math.floor(((region.x + region.w) / frameWidth()) * 64));
  const firstRow = Math.max(0, Math.floor((region.y / frameHeight()) * 48)),
    lastRow = Math.min(47, Math.floor(((region.y + region.h) / frameHeight()) * 48));
  let changedCellCount = 0,
    columnSum = 0,
    rowSum = 0,
    firstChangedColumn = 99,
    firstChangedRow = 99,
    lastChangedColumn = -1,
    lastChangedRow = -1;
  for (let row = firstRow; row <= lastRow; row++)
    for (let column = firstColumn; column <= lastColumn; column++)
      if (cellChangedAt[row * 64 + column] > changedSince) {
        changedCellCount++;
        columnSum += column;
        rowSum += row;
        firstChangedColumn = Math.min(firstChangedColumn, column);
        firstChangedRow = Math.min(firstChangedRow, row);
        lastChangedColumn = Math.max(lastChangedColumn, column);
        lastChangedRow = Math.max(lastChangedRow, row);
      }
  if (changedCellCount < 3) return null;
  if (
    birdBox &&
    (lastChangedColumn - firstChangedColumn + 1 > Math.max(2, ((2 * birdBox.w) / frameWidth()) * 64) ||
      lastChangedRow - firstChangedRow + 1 > Math.max(2, ((2 * birdBox.h) / frameHeight()) * 48))
  )
    return null;
  return {
    x: ((columnSum / changedCellCount + 0.5) * frameWidth()) / 64,
    y: ((rowSum / changedCellCount + 0.5) * frameHeight()) / 48,
  };
}

export function resetMotionBackground() {
  return (motionBackground = null);
}
