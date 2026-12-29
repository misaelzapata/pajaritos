// What changed in the picture against a learned empty scene, for deciding when the finder should look.
// The background model (background-model.js) learns each motion grid cell's usual colours, waving leaves and flicker
// included, so only something new stands out. A change counts when its cell stood out on the previous picture too, at
// the same place or next to it: single-picture sparkle never asks for a look.
import { createBackgroundModel, FOREGROUND } from "./background-model.js";
import { CELL_CHANGE_LEVELS, GRID_COLUMNS as COLUMNS, GRID_ROWS as ROWS } from "./grid.js";

const CELLS = COLUMNS * ROWS;
// A young model has seen too few pictures to tell the scene from a visitor: about ten seconds at the watch pace.
export const SCENE_READY_PICTURES = 40;
// A cell a look covered stays seen until it has been quiet this long: a change that blinks in place is not news.
const SEEN_MEMORY_MS = 2000;
// A lone changed cell is not looked at, as the raw grid only looks at a pair of neighbouring cells (motion.js).
const CHANGE_MIN_CELLS = 2;
// A crop is at least this share of the picture's short side (look-region.js): a change that fits is looked at whole,
// only a bigger one is looked at where its news is.
const WHOLE_CHANGE_SHARE = 0.3;
// A mixed picture cannot measure a change of light: too few cells bright enough, or a ratio past these bounds.
const LIGHT_MIN_BRIGHTNESS = 20,
  LIGHT_MIN_SHARE = 0.25,
  LIGHT_MIN_GAIN = 0.5,
  LIGHT_MAX_GAIN = 2;

// The model and the per-cell buffers, made on the first picture.
let model = null;
let pictures = 0;
let current, previous, persistent, frozen, labels, stack, lastChangeAt, lookedAt, ratios;
function createBuffers() {
  model = createBackgroundModel(CELLS);
  current = new Uint8Array(CELLS);
  previous = new Uint8Array(CELLS);
  persistent = new Uint8Array(CELLS);
  frozen = new Uint8Array(CELLS);
  labels = new Int32Array(CELLS);
  stack = new Int32Array(CELLS);
  lastChangeAt = new Float64Array(CELLS);
  // When a look last covered the cell while it was changed; 0: not since the change began.
  lookedAt = new Float64Array(CELLS);
  ratios = new Float32Array(CELLS);
}

export function resetSceneChanges() {
  pictures = 0;
  if (!model) return;
  model.reset();
  current.fill(0);
  previous.fill(0);
  persistent.fill(0);
  lookedAt.fill(0);
  lastChangeAt.fill(0);
}

function cellBounds(box, width, height) {
  return [
    Math.max(0, Math.floor((box.x / width) * COLUMNS)),
    Math.max(0, Math.floor((box.y / height) * ROWS)),
    Math.min(COLUMNS - 1, Math.floor(((box.x + box.w) / width) * COLUMNS)),
    Math.min(ROWS - 1, Math.floor(((box.y + box.h) / height) * ROWS)),
  ];
}

// The light of the whole picture against the scene's: the median ratio of the cells' brightness. A cloud or the
// camera's exposure moves every cell together; a visitor moves only a few, which the median ignores.
function lightGain(rgba) {
  let count = 0;
  for (let cell = 0; cell < CELLS; cell++) {
    const background = model.backgroundBrightness(cell);
    if (background < LIGHT_MIN_BRIGHTNESS) continue;
    ratios[count++] = (rgba[cell * 4] + rgba[cell * 4 + 1] + rgba[cell * 4 + 2]) / 3 / background;
  }
  if (count < LIGHT_MIN_SHARE * CELLS) return 1;
  const sorted = ratios.subarray(0, count).sort();
  const median = sorted[count >> 1];
  return median >= LIGHT_MIN_GAIN && median <= LIGHT_MAX_GAIN ? median : 1;
}

function freeze(boxes, width, height) {
  frozen.fill(0);
  for (const box of boxes) {
    if (!box) continue;
    const [left, top, right, bottom] = cellBounds(
      { x: box.x - box.w / 2, y: box.y - box.h / 2, w: box.w * 2, h: box.h * 2 },
      width,
      height,
    );
    for (let row = top; row <= bottom; row++) frozen.fill(1, row * COLUMNS + left, row * COLUMNS + right + 1);
  }
}

// Whether a cell or one of its eight neighbours changed in a picture.
function changedAround(picture, cell) {
  const column = cell % COLUMNS,
    row = (cell / COLUMNS) | 0;
  for (let nextRow = Math.max(0, row - 1); nextRow <= Math.min(ROWS - 1, row + 1); nextRow++)
    for (let nextColumn = Math.max(0, column - 1); nextColumn <= Math.min(COLUMNS - 1, column + 1); nextColumn++)
      if (picture[nextRow * COLUMNS + nextColumn]) return true;
  return false;
}

// Group the persistent cells into 8-connected blobs, each with its size, when a look last covered any of it, whether
// it lies where a bird may be (a frozen cell), and the bounds to look at: of all its cells, or for a blob too big for
// one crop, of its cells no look has covered since they changed (its news) when it has any.
function blobs(width, height) {
  const cropSidePx = WHOLE_CHANGE_SHARE * Math.min(width, height),
    cropColumns = (cropSidePx / width) * COLUMNS,
    cropRows = (cropSidePx / height) * ROWS;
  labels.fill(-1);
  const found = [];
  for (let start = 0; start < CELLS; start++) {
    if (!persistent[start] || labels[start] >= 0) continue;
    const blob = { cells: 0, lookedAt: 0, evidence: false, all: emptyBounds(), news: emptyBounds() };
    let size = 0;
    stack[size++] = start;
    labels[start] = found.length;
    while (size) {
      const cell = stack[--size],
        column = cell % COLUMNS,
        row = (cell / COLUMNS) | 0;
      blob.cells++;
      blob.lookedAt = Math.max(blob.lookedAt, lookedAt[cell]);
      blob.evidence ||= !!frozen[cell];
      extend(blob.all, column, row);
      if (!lookedAt[cell]) extend(blob.news, column, row);
      for (let nextRow = Math.max(0, row - 1); nextRow <= Math.min(ROWS - 1, row + 1); nextRow++)
        for (let nextColumn = Math.max(0, column - 1); nextColumn <= Math.min(COLUMNS - 1, column + 1); nextColumn++) {
          const next = nextRow * COLUMNS + nextColumn;
          if (persistent[next] && labels[next] < 0) {
            labels[next] = found.length;
            stack[size++] = next;
          }
        }
    }
    if (blob.cells < CHANGE_MIN_CELLS) continue;
    blob.fresh = blob.news.right >= 0;
    const fits =
      blob.all.right - blob.all.left + 1 <= cropColumns && blob.all.bottom - blob.all.top + 1 <= cropRows;
    Object.assign(blob, blob.fresh && !fits ? blob.news : blob.all);
    found.push(blob);
  }
  return found;
}
const emptyBounds = () => ({ left: COLUMNS, top: ROWS, right: -1, bottom: -1 });
function extend(bounds, column, row) {
  bounds.left = Math.min(bounds.left, column);
  bounds.right = Math.max(bounds.right, column);
  bounds.top = Math.min(bounds.top, row);
  bounds.bottom = Math.max(bounds.bottom, row);
}

const inside = (blob, bounds) =>
  blob.left >= bounds[0] && blob.right < bounds[2] && blob.top >= bounds[1] && blob.bottom < bounds[3];
const touches = (blob, bounds) =>
  blob.right >= bounds[0] && blob.left < bounds[2] && blob.bottom >= bounds[1] && blob.top < bounds[3];
// Where a bird may be goes first, then news; among those, every change gets its turn: the one a look covered longest
// ago, a never-covered one before all, and the bigger one between equals.
function better(blob, best) {
  if (!best) return true;
  if (blob.evidence !== best.evidence) return blob.evidence;
  if (blob.fresh !== best.fresh) return blob.fresh;
  if (blob.lookedAt !== best.lookedAt) return blob.lookedAt < best.lookedAt;
  return blob.cells > best.cells;
}

// rgba: the 64x48 motion picture. zone: the feeder zone as fractions of the picture, or null. protectedBoxes: frame
// boxes where a bird may be (the bird being recorded, a weak or near-miss box waiting for its next look): the scene
// must not learn those cells, so a bird that sits still is never taken for the empty scene.
export function measureSceneChanges(rgba, { at, width, height, zone = null, protectedBoxes = [] }) {
  if (!rgba) return { ready: false };
  if (!model) createBuffers();
  freeze(protectedBoxes, width, height);
  const gain = pictures ? lightGain(rgba) : 1;
  const mask = model.apply(rgba, { gain, frozen });
  pictures++;
  // The model's own test is finer than the grid's noise: a change must also pass the raw grid's step (motion.js).
  for (let cell = 0; cell < CELLS; cell++) {
    const brightness = (rgba[cell * 4] + rgba[cell * 4 + 1] + rgba[cell * 4 + 2]) / 3;
    current[cell] =
      mask[cell] === FOREGROUND && Math.abs(brightness - gain * model.backgroundBrightness(cell)) > CELL_CHANGE_LEVELS
        ? 1
        : 0;
  }
  for (let cell = 0; cell < CELLS; cell++) {
    persistent[cell] = current[cell] && changedAround(previous, cell) ? 1 : 0;
    if (!persistent[cell]) continue;
    if (at - lastChangeAt[cell] > SEEN_MEMORY_MS) lookedAt[cell] = 0;
    lastChangeAt[cell] = at;
  }
  previous.set(current);
  if (pictures < SCENE_READY_PICTURES) return { ready: false };
  const zoneBounds = zone
    ? [zone.x * COLUMNS, zone.y * ROWS, (zone.x + zone.w) * COLUMNS, (zone.y + zone.h) * ROWS]
    : [0, 0, COLUMNS, ROWS];
  // The band around the zone, half its size on each side: a bird coming in crosses it first.
  const bandBounds = zone && [
    zoneBounds[0] - (zoneBounds[2] - zoneBounds[0]) / 2,
    zoneBounds[1] - (zoneBounds[3] - zoneBounds[1]) / 2,
    zoneBounds[2] + (zoneBounds[2] - zoneBounds[0]) / 2,
    zoneBounds[3] + (zoneBounds[3] - zoneBounds[1]) / 2,
  ];
  let zoneCells = 0,
    changedInZone = 0,
    outsideCells = 0;
  for (let row = 0; row < ROWS; row++)
    for (let column = 0; column < COLUMNS; column++) {
      const isInZone =
        column >= zoneBounds[0] && column < zoneBounds[2] && row >= zoneBounds[1] && row < zoneBounds[3];
      if (isInZone) zoneCells++;
      if (!persistent[row * COLUMNS + column]) continue;
      if (isInZone) changedInZone++;
      else outsideCells++;
    }
  let candidate = null,
    border = null;
  for (const blob of blobs(width, height))
    if (touches(blob.all, zoneBounds)) {
      if (better(blob, candidate)) candidate = blob;
    } else if (bandBounds && inside(blob.all, bandBounds) && better(blob, border)) border = blob;
  const frameBox = (blob) =>
    blob && {
      x: (blob.left / COLUMNS) * width,
      y: (blob.top / ROWS) * height,
      w: ((blob.right - blob.left + 1) / COLUMNS) * width,
      h: ((blob.bottom - blob.top + 1) / ROWS) * height,
    };
  return {
    ready: true,
    ratio: zoneCells ? changedInZone / zoneCells : 0,
    outsideCells,
    candidate: frameBox(candidate),
    candidateFresh: !!candidate?.fresh,
    border: frameBox(border),
    borderFresh: !!border?.fresh,
  };
}

// A look covered this region at this moment: its changed cells are not news until they change again.
export function noteSceneLook(region, at, width, height) {
  if (!model) return;
  const [left, top, right, bottom] = cellBounds(region, width, height);
  for (let row = top; row <= bottom; row++)
    for (let column = left; column <= right; column++)
      if (persistent[row * COLUMNS + column]) lookedAt[row * COLUMNS + column] = at;
}

// Whether anything new showed in the cells under a frame region after sinceAt. A young scene cannot tell, so it
// never stands in the way.
export function hadSceneChangeIn(region, sinceAt, width, height) {
  if (pictures < SCENE_READY_PICTURES) return true;
  const [left, top, right, bottom] = cellBounds(region, width, height);
  for (let row = top; row <= bottom; row++)
    for (let column = left; column <= right; column++) if (lastChangeAt[row * COLUMNS + column] > sinceAt) return true;
  return false;
}
