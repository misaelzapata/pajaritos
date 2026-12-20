// Birds in a still photo: one look at the whole photo, then closer looks when it finds none.
// A finder sees the photo squeezed into its square input (the built-in COCO-SSD works at 300 px, the downloaded
// finders at 480 px), so a bird that spans a few percent of a phone photo's width is a handful of pixels there and
// goes unseen. The closer looks cover the photo with overlapping square tiles, each looked at on its own.
import { overlap } from "../core/geometry.js";

// Neighbouring tiles share this part of their side, so a bird up to that size lies whole inside one of them.
const TILE_OVERLAP_SHARE = 0.25;
// Boxes from neighbouring tiles that cover more than this part of the smaller one are the same bird.
const SAME_BIRD_OVERLAP = 0.5;

// At most this many tiles: a photo wide enough to need more (a panorama) gets tiles as tall as it is, in one row.
const MOST_TILES = 12;
// The side of the closer looks' tiles: two thirds of the short side (six tiles on a 4:3 photo, each looked at about
// twice as close as the whole photo), or the whole short side when that would make more than MOST_TILES.
export function closerLookTileSide(widthPx, heightPx) {
  const shortSide = Math.min(widthPx, heightPx),
    twoThirds = Math.round((shortSide * 2) / 3);
  return photoTiles(widthPx, heightPx, twoThirds).length > MOST_TILES ? shortSide : twoThirds;
}

// Square tiles of tileSidePx (at most the photo's short side) covering widthPx x heightPx, overlapping evenly.
export function photoTiles(widthPx, heightPx, tileSidePx) {
  const sidePx = Math.min(tileSidePx, widthPx, heightPx),
    stepPx = sidePx * (1 - TILE_OVERLAP_SHARE);
  const starts = (lengthPx) => {
    const count = Math.ceil((lengthPx - sidePx) / stepPx) + 1;
    return Array.from({ length: count }, (unused, index) =>
      count > 1 ? Math.round((index * (lengthPx - sidePx)) / (count - 1)) : 0,
    );
  };
  return starts(heightPx).flatMap((y) => starts(widthPx).map((x) => ({ x, y, w: sidePx, h: sidePx })));
}

// One box per bird, best score first. A bird cut by a tile's edge is also whole in a neighbouring tile: the kept box
// spans both, so the bird is never left as its cut part.
export function mergeBirdBoxes(boxes) {
  const merged = [];
  for (const box of [...boxes].sort((first, second) => second.score - first.score)) {
    const kept = merged.find((keptBox) => overlap(keptBox, box) > SAME_BIRD_OVERLAP);
    if (!kept) {
      merged.push({ ...box });
      continue;
    }
    const right = Math.max(kept.x + kept.w, box.x + box.w),
      bottom = Math.max(kept.y + kept.h, box.y + box.h);
    kept.x = Math.min(kept.x, box.x);
    kept.y = Math.min(kept.y, box.y);
    kept.w = right - kept.x;
    kept.h = bottom - kept.y;
  }
  return merged;
}

// birdsIn(region) resolves to the bird boxes in that region of the photo, in photo pixels, or null to stop.
// onCloserLook() is called once before the tiles. Resolves to the birds found, or null when birdsIn stopped.
export async function findBirdsInPhoto(widthPx, heightPx, tileSidePx, birdsIn, onCloserLook = () => {}) {
  const wholePhotoBirds = await birdsIn({ x: 0, y: 0, w: widthPx, h: heightPx });
  if (!wholePhotoBirds || wholePhotoBirds.length) return wholePhotoBirds;
  const tiles = photoTiles(widthPx, heightPx, tileSidePx);
  if (tiles.length < 2) return wholePhotoBirds;
  onCloserLook();
  const tileBirds = [];
  for (const tile of tiles) {
    const birds = await birdsIn(tile);
    if (!birds) return null;
    tileBirds.push(...birds);
  }
  return mergeBirdBoxes(tileBirds);
}
