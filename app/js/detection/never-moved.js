// Still things mistaken for birds.
// A visit whose box stays at the same place, with nothing changing in and around that box, for six seconds from the
// look that started it is a still thing the finder takes for a bird (a leaf, a twig, a speck, a crumb). A bird that
// just arrived changes its spot or its box within that time; one sitting perfectly still for six seconds is the rare
// cost. The numbers come from replaying stored visits' look lines through createNeverMovedWatch: 4 s lost several
// sitting birds, 8 s missed short visits of still things.
export const NEVER_MOVED_AFTER_MS = 6000;
export const NEVER_MOVED_MIN_LOOKS = 3;
// Stillness is judged at the box, not over the whole picture: plants swaying elsewhere keep the whole-picture motion
// above zero for hours, and a whole-picture rule then never discards a still twig in front of them. The box grows by
// a quarter of its size on each side so a head or tail moving just past a tight box still counts. Replaying the
// motion grid over stored visits, a feeding bird changes well over a tenth of those cells between two looks, while
// leaf flicker showing through a still twig stays under it.
export const QUIET_BOX_MARGIN = 0.25;
export const QUIET_BOX_SHARE = 0.1;

export function aroundBox({ x, y, w, h }) {
  return {
    x: x - QUIET_BOX_MARGIN * w,
    y: y - QUIET_BOX_MARGIN * h,
    w: w * (1 + 2 * QUIET_BOX_MARGIN),
    h: h * (1 + 2 * QUIET_BOX_MARGIN),
  };
}

// changedShare is the share of motion grid cells around the box that changed since the previous look.
export function isQuietLook(changedShare) {
  return changedShare < QUIET_BOX_SHARE;
}

export function isSamePlace(anchorBox, box) {
  const centerTolerancePx = Math.max(4, 0.15 * Math.min(anchorBox.w, anchorBox.h));
  return (
    Math.abs(anchorBox.x + anchorBox.w / 2 - box.x - box.w / 2) <= centerTolerancePx &&
    Math.abs(anchorBox.y + anchorBox.h / 2 - box.y - box.h / 2) <= centerTolerancePx &&
    Math.abs(anchorBox.w - box.w) <= Math.max(4, 0.2 * anchorBox.w) &&
    Math.abs(anchorBox.h - box.h) <= Math.max(4, 0.2 * anchorBox.h)
  );
}

// measureChangedShare(region) gives the share of motion grid cells in a frame-pixel region that changed since the
// previous look. A look without a box is measured at the anchor, where the still thing was last seen.
export function createNeverMovedWatch({ afterMs = NEVER_MOVED_AFTER_MS, minLooks = NEVER_MOVED_MIN_LOOKS } = {}) {
  let anchorBox = null,
    anchorAt = 0,
    boxLooks = 0,
    hasMoved = false,
    hasFired = false;
  return {
    noteLook(box, measureChangedShare, at) {
      if (hasMoved) return "moved";
      // The verdict is emitted only once, even if more looks arrive after the discard.
      if (hasFired) return "watching";
      if (!anchorBox) {
        if (box) {
          anchorBox = { x: box.x, y: box.y, w: box.w, h: box.h };
          anchorAt = at;
          boxLooks = 1;
        }
        return "watching";
      }
      if ((box && !isSamePlace(anchorBox, box)) || !isQuietLook(measureChangedShare(aroundBox(box || anchorBox)))) {
        hasMoved = true;
        return "moved";
      }
      if (box) {
        boxLooks++;
        if (boxLooks >= minLooks && at - anchorAt >= afterMs) {
          hasFired = true;
          return "never-moved";
        }
      }
      return "watching";
    },
  };
}

// Weak detections can follow a slowly changing shadow while the pixels keep moving. Time their geometry separately
// from the short quiet-box rule. A strong sighting or a quick change of position or posture protects the entire
// visit, including real bird footage recorded before a later stationary guess.
export const STILL_BOX_AFTER_MS = 60000;
const STILL_BOX_MAX_GAP_MS = 10000;
const STRONG_BOX_SCORE = 0.7;

const copyBox = ({ x, y, w, h }) => ({ x, y, w, h });
const validBox = (box) =>
  box && [box.x, box.y, box.w, box.h, box.score].every(Number.isFinite) && box.w > 0 && box.h > 0;
const centerDistance = (first, second) =>
  Math.hypot(first.x + first.w / 2 - second.x - second.w / 2, first.y + first.h / 2 - second.y - second.h / 2);
export function hasQuickBoxMovement(previous, box) {
  return (
    centerDistance(previous, box) >= Math.max(4, 0.15 * Math.min(previous.w, previous.h)) ||
    Math.abs(previous.w - box.w) >= Math.max(4, 0.25 * previous.w) ||
    Math.abs(previous.h - box.h) >= Math.max(4, 0.25 * previous.h)
  );
}
export function isWithinStillBox(anchor, box, { width, height }) {
  return (
    Math.abs(anchor.x + anchor.w / 2 - box.x - box.w / 2) <= Math.max(4, 0.015 * width) &&
    Math.abs(anchor.y + anchor.h / 2 - box.y - box.h / 2) <= Math.max(4, 0.015 * height) &&
    Math.abs(anchor.w - box.w) <= Math.max(4, 0.25 * anchor.w) &&
    Math.abs(anchor.h - box.h) <= Math.max(4, 0.25 * anchor.h)
  );
}

export function createStillBoxWatch({
  afterMs = STILL_BOX_AFTER_MS,
  minLooks = 3,
  maxGapMs = STILL_BOX_MAX_GAP_MS,
} = {}) {
  let anchorBox = null,
    anchorAt = 0,
    boxLooks = 0,
    lastBox = null,
    lastBoxAt = null,
    frameWidth = 0,
    frameHeight = 0,
    protectedVisit = false,
    hasFired = false;
  const clearWindow = () => {
    anchorBox = lastBox = null;
    lastBoxAt = null;
    boxLooks = 0;
  };
  return {
    noteLook(box, { width, height } = {}, at = Date.now()) {
      if (protectedVisit) return "protected";
      if (hasFired) return "watching";
      if (!Number.isFinite(at)) {
        clearWindow();
        return "watching";
      }
      if (!validBox(box)) {
        if (lastBoxAt !== null && (at < lastBoxAt || at - lastBoxAt > maxGapMs)) clearWindow();
        return "watching";
      }
      if (box.score >= STRONG_BOX_SCORE) {
        protectedVisit = true;
        return "protected";
      }
      if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
        clearWindow();
        return "watching";
      }
      if (lastBoxAt !== null) {
        if (width !== frameWidth || height !== frameHeight || at < lastBoxAt || at - lastBoxAt > maxGapMs) {
          clearWindow();
        } else if (at === lastBoxAt) {
          // Mirrored or closer retries of one retained frame do not supply another timed look.
          return "watching";
        } else if (hasQuickBoxMovement(lastBox, box)) {
          protectedVisit = true;
          return "protected";
        }
      }
      if (!anchorBox || !isWithinStillBox(anchorBox, box, { width, height })) {
        anchorBox = copyBox(box);
        anchorAt = at;
        boxLooks = 1;
      } else boxLooks++;
      lastBox = copyBox(box);
      lastBoxAt = at;
      frameWidth = width;
      frameHeight = height;
      if (boxLooks >= minLooks && at - anchorAt >= afterMs) {
        hasFired = true;
        return "stayed-put";
      }
      return "watching";
    },
  };
}

let currentVisitKey = null,
  visitWatch = null;
let currentStillVisitKey = null,
  stillVisitWatch = null;

export function hasVisitNeverMoved(visitKey, box, measureChangedShare, at = Date.now()) {
  if (!visitWatch || visitKey !== currentVisitKey) {
    currentVisitKey = visitKey;
    visitWatch = createNeverMovedWatch();
  }
  return visitWatch.noteLook(box, measureChangedShare, at) === "never-moved";
}

export function hasVisitStayedPut(visitKey, box, frame, at = Date.now()) {
  // A null key continues the same arrival across recorder parts; only a new arrival supplies a new key.
  if (!stillVisitWatch || (visitKey !== null && visitKey !== currentStillVisitKey)) {
    currentStillVisitKey = visitKey;
    stillVisitWatch = createStillBoxWatch();
  }
  return stillVisitWatch.noteLook(box, frame, at) === "stayed-put";
}

export function resetNeverMoved() {
  currentVisitKey = null;
  visitWatch = null;
  currentStillVisitKey = null;
  stillVisitWatch = null;
}
