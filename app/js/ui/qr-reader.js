// Reading a QR code in a camera's picture, for browsers without a barcode detector of their own: the picture made
// black and white by its local brightness, the three finder patterns found by their 1:1:3:1:1 runs, the alignment
// pattern looked for where the other three put it, the square of modules sampled through the perspective they make,
// and that square read (qr-grid.js).
import { gridVersion, readGrid } from "./qr-grid.js";

// The 1:1:3:1:1 runs across a finder pattern, each within half a module of its share.
function looksLikeFinder(counts) {
  const total = counts[0] + counts[1] + counts[2] + counts[3] + counts[4];
  if (total < 7 || counts.some((count) => count === 0)) return false;
  const module = total / 7;
  const slack = module / 2;
  return (
    Math.abs(module - counts[0]) < slack &&
    Math.abs(module - counts[1]) < slack &&
    Math.abs(3 * module - counts[2]) < 3 * slack &&
    Math.abs(module - counts[3]) < slack &&
    Math.abs(module - counts[4]) < slack
  );
}

// The picture as dark (1) and light (0): a pixel is dark when it is darker than the mean around it.
function blackAndWhite({ width, height, data }) {
  const integral = new Float64Array((width + 1) * (height + 1));
  const gray = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    let row = 0;
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      const value = (data[i] * 77 + data[i + 1] * 150 + data[i + 2] * 29) >> 8;
      gray[y * width + x] = value;
      row += value;
      integral[(y + 1) * (width + 1) + x + 1] = integral[y * (width + 1) + x + 1] + row;
    }
  }
  const radius = Math.max(8, Math.round(Math.min(width, height) / 16));
  const dark = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    const top = Math.max(0, y - radius);
    const bottom = Math.min(height, y + radius + 1);
    for (let x = 0; x < width; x++) {
      const left = Math.max(0, x - radius);
      const right = Math.min(width, x + radius + 1);
      const sum =
        integral[bottom * (width + 1) + right] -
        integral[top * (width + 1) + right] -
        integral[bottom * (width + 1) + left] +
        integral[top * (width + 1) + left];
      const mean = sum / ((bottom - top) * (right - left));
      dark[y * width + x] = gray[y * width + x] < mean * 0.85 ? 1 : 0;
    }
  }
  return dark;
}

// The five runs across (x, y) along (stepX, stepY), the centre one dark: their lengths and where the centre run's
// middle is, or null when they are not a finder's.
function runsThrough(picture, x, y, stepX, stepY, longest) {
  const { dark, width, height } = picture;
  const at = (i) => {
    const px = x + i * stepX;
    const py = y + i * stepY;
    return px >= 0 && py >= 0 && px < width && py < height ? dark[py * width + px] : -1;
  };
  if (at(0) !== 1) return null;
  const counts = [0, 0, 1, 0, 0];
  let i = -1;
  for (const [run, colour] of [
    [2, 1],
    [1, 0],
    [0, 1],
  ]) {
    while (at(i) === colour && counts[run] <= longest) {
      counts[run]++;
      i--;
    }
  }
  const start = i + 1;
  i = 1;
  for (const [run, colour] of [
    [2, 1],
    [3, 0],
    [4, 1],
  ]) {
    while (at(i) === colour && counts[run] <= longest) {
      counts[run]++;
      i++;
    }
  }
  if (!looksLikeFinder(counts)) return null;
  return { counts, middle: start + counts[0] + counts[1] + counts[2] / 2 };
}

// The finder patterns' centres ({ x, y, module, hits }), from runs along every row, checked down and across.
function findFinders(picture) {
  const { dark, width, height } = picture;
  const found = [];
  // (x, y) in the picture's continuous coordinates: pixel p covers [p, p + 1)
  const confirm = (x, y, rowTotal) => {
    const down = runsThrough(picture, Math.floor(x), Math.floor(y), 0, 1, rowTotal);
    if (!down) return;
    const centreY = Math.floor(y) + down.middle;
    const across = runsThrough(picture, Math.floor(x), Math.floor(centreY), 1, 0, rowTotal);
    if (!across) return;
    const centreX = Math.floor(x) + across.middle;
    const total = across.counts.reduce((a, b) => a + b) + down.counts.reduce((a, b) => a + b);
    const module = total / 14;
    if (Math.abs(total / 2 - rowTotal) > rowTotal * 0.4) return;
    const near = found.find((f) => Math.abs(f.x - centreX) <= module && Math.abs(f.y - centreY) <= module);
    if (near) {
      near.x = (near.x * near.hits + centreX) / (near.hits + 1);
      near.y = (near.y * near.hits + centreY) / (near.hits + 1);
      near.module = (near.module * near.hits + module) / (near.hits + 1);
      near.hits++;
    } else {
      found.push({ x: centreX, y: centreY, module, hits: 1 });
    }
  };
  for (let y = 0; y < height; y++) {
    const counts = [0, 0, 0, 0, 0];
    let state = 0;
    for (let x = 0; x <= width; x++) {
      const isDark = x < width && dark[y * width + x] === 1;
      if (isDark) {
        if (state % 2 === 1) state++;
        counts[state]++;
      } else if (state % 2 === 0) {
        if (state === 4) {
          if (looksLikeFinder(counts)) {
            const total = counts.reduce((a, b) => a + b);
            confirm(x - counts[4] - counts[3] - counts[2] / 2, y + 0.5, total);
          }
          counts.splice(0, 2);
          counts.push(1, 0);
          state = 3;
        } else {
          state++;
          counts[state]++;
        }
      } else {
        counts[state]++;
      }
    }
  }
  return found;
}

const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
// Three finders as top left, top right and bottom left: the top left faces the longest side, and the other two
// follow the code's own turn.
function ordered([a, b, c]) {
  const sides = [
    [distance(b, c), a, b, c],
    [distance(a, c), b, a, c],
    [distance(a, b), c, a, b],
  ].sort((first, second) => second[0] - first[0]);
  let [, topLeft, one, other] = sides[0];
  if ((other.x - topLeft.x) * (one.y - topLeft.y) - (other.y - topLeft.y) * (one.x - topLeft.x) < 0) {
    [one, other] = [other, one];
  }
  return { topLeft, topRight: other, bottomLeft: one };
}
// The triples of finders worth trying, the likeliest first: alike in size, at a right angle, two equal sides.
function triples(finders) {
  const candidates = finders
    .filter((finder) => finder.hits >= 2 || finders.length <= 3)
    .sort((a, b) => b.hits - a.hits)
    .slice(0, 6);
  const result = [];
  for (let i = 0; i < candidates.length; i++) {
    for (let j = i + 1; j < candidates.length; j++) {
      for (let k = j + 1; k < candidates.length; k++) {
        const three = [candidates[i], candidates[j], candidates[k]];
        const sizes = three.map((finder) => finder.module);
        if (Math.max(...sizes) > 1.5 * Math.min(...sizes)) continue;
        const sides = [distance(three[0], three[1]), distance(three[1], three[2]), distance(three[0], three[2])].sort(
          (a, b) => a - b,
        );
        const squareness =
          Math.abs(sides[0] - sides[1]) / sides[1] +
          Math.abs(sides[2] ** 2 - sides[0] ** 2 - sides[1] ** 2) / sides[2] ** 2;
        if (squareness < 0.5) result.push({ three, squareness });
      }
    }
  }
  return result.sort((a, b) => a.squareness - b.squareness).map(({ three }) => ordered(three));
}

// A perspective transform (a 3x3 matrix, by rows) taking the unit square's corners to a quadrilateral's.
function squareTo([leftX, topY, rightX, rightY, farX, farY, lowX, lowY]) {
  const dx3 = leftX - rightX + farX - lowX;
  const dy3 = topY - rightY + farY - lowY;
  if (dx3 === 0 && dy3 === 0)
    return [rightX - leftX, farX - rightX, leftX, rightY - topY, farY - rightY, topY, 0, 0, 1];
  const dx1 = rightX - farX;
  const dx2 = lowX - farX;
  const dy1 = rightY - farY;
  const dy2 = lowY - farY;
  const denominator = dx1 * dy2 - dx2 * dy1;
  const g = (dx3 * dy2 - dx2 * dy3) / denominator;
  const h = (dx1 * dy3 - dx3 * dy1) / denominator;
  return [
    rightX - leftX + g * rightX,
    lowX - leftX + h * lowX,
    leftX,
    rightY - topY + g * rightY,
    lowY - topY + h * lowY,
    topY,
    g,
    h,
    1,
  ];
}
function adjoint([a, b, c, d, e, f, g, h, i]) {
  return [
    e * i - f * h,
    c * h - b * i,
    b * f - c * e,
    f * g - d * i,
    a * i - c * g,
    c * d - a * f,
    d * h - e * g,
    b * g - a * h,
    a * e - b * d,
  ];
}
function product(m, n) {
  const result = [];
  for (let row = 0; row < 3; row++) {
    for (let column = 0; column < 3; column++) {
      result.push(m[row * 3] * n[column] + m[row * 3 + 1] * n[3 + column] + m[row * 3 + 2] * n[6 + column]);
    }
  }
  return result;
}
// The transform taking the quadrilateral `from` to the quadrilateral `to` (each four points as x0, y0, … x3, y3).
const between = (from, to) => product(squareTo(to), adjoint(squareTo(from)));
const apply = (m, x, y) => {
  const w = m[6] * x + m[7] * y + m[8];
  return [(m[0] * x + m[1] * y + m[2]) / w, (m[3] * x + m[4] * y + m[5]) / w];
};

// The best match of the alignment pattern near (x, y), within `reach` pixels, its 5x5 modules along `across` and
// `down` times `scale`: { x, y, matches } (of 25), or null.
function bestAlignment(picture, x, y, across, down, reach, scale) {
  const { dark, width, height } = picture;
  let best = null;
  for (let offsetY = -reach; offsetY <= reach; offsetY++) {
    for (let offsetX = -reach; offsetX <= reach; offsetX++) {
      let matches = 0;
      for (let row = -2; row <= 2; row++) {
        for (let column = -2; column <= 2; column++) {
          const px = Math.floor(x + offsetX + scale * (column * across.x + row * down.x));
          const py = Math.floor(y + offsetY + scale * (column * across.y + row * down.y));
          if (px < 0 || py < 0 || px >= width || py >= height) continue;
          if (dark[py * width + px] === (Math.max(Math.abs(row), Math.abs(column)) !== 1 ? 1 : 0)) matches++;
        }
      }
      if (!best || matches > best.matches) best = { matches, x: x + offsetX, y: y + offsetY };
    }
  }
  return best;
}

// Where the code's fourth corner may be, likeliest first, each { x, y, module }: the alignment pattern's centre
// (module size - 6.5) wherever a match was found, nearer and better first, then the corner the three finders make as a
// parallelogram (module size - 3.5). Seen at an angle, the far corner is off the parallelogram and its modules have
// another size, so matches are looked for further out and a little smaller and larger; the error correction then
// tells the right one.
function corners(picture, finders, size) {
  const { topLeft, topRight, bottomLeft } = finders;
  const parallelogram = { x: topRight.x - topLeft.x + bottomLeft.x, y: topRight.y - topLeft.y + bottomLeft.y };
  const result = [];
  if (size > 21) {
    const between3 = size - 7;
    const share = 1 - 3 / between3;
    const across = { x: (topRight.x - topLeft.x) / between3, y: (topRight.y - topLeft.y) / between3 };
    const down = { x: (bottomLeft.x - topLeft.x) / between3, y: (bottomLeft.y - topLeft.y) / between3 };
    const guess = {
      x: topLeft.x + share * (parallelogram.x - topLeft.x),
      y: topLeft.y + share * (parallelogram.y - topLeft.y),
    };
    const module = Math.hypot(across.x, across.y);
    for (const reach of [4, 8, 12]) {
      for (const scale of [1, 1.2, 0.85]) {
        const match = bestAlignment(picture, guess.x, guess.y, across, down, Math.ceil(reach * module), scale);
        const known = match && result.some((corner) => Math.hypot(corner.x - match.x, corner.y - match.y) < module);
        if (match && match.matches >= 21 && !known) result.push({ x: match.x, y: match.y, module: size - 6.5 });
      }
    }
  }
  result.push({ ...parallelogram, module: size - 3.5 });
  return result.slice(0, 6);
}

// The square of `size` modules the finders and `corner` frame, sampled; null when part of it is outside the picture.
function sample(picture, { topLeft, topRight, bottomLeft }, size, corner) {
  const transform = between(
    [3.5, 3.5, size - 3.5, 3.5, corner.module, corner.module, 3.5, size - 3.5],
    [topLeft.x, topLeft.y, topRight.x, topRight.y, corner.x, corner.y, bottomLeft.x, bottomLeft.y],
  );
  const { dark, width, height } = picture;
  const modules = [];
  for (let y = 0; y < size; y++) {
    const row = [];
    for (let x = 0; x < size; x++) {
      const [px, py] = apply(transform, x + 0.5, y + 0.5);
      const ix = Math.floor(px);
      const iy = Math.floor(py);
      if (ix < 0 || iy < 0 || ix >= width || iy >= height) return null;
      row.push(dark[iy * width + ix] === 1);
    }
    modules.push(row);
  }
  return modules;
}

// The text of the square of `size` modules the finders frame, trying each likely corner; null when none reads. A
// square whose version information names another size is read again at that size, once.
function readFramed(picture, finders, size, resized = false) {
  for (const corner of corners(picture, finders, size)) {
    const modules = sample(picture, finders, size, corner);
    if (!modules) continue;
    const named = size >= 45 ? gridVersion(modules) : null;
    if (named && named * 4 + 17 !== size && !resized) return readFramed(picture, finders, named * 4 + 17, true);
    const text = readGrid(modules);
    if (text !== null) return text;
  }
  return null;
}

// The text of the QR code in `image` ({ width, height, data }, RGBA as getImageData gives it), or null when it holds
// none the app can read.
export function readQrCode(image) {
  const picture = { dark: blackAndWhite(image), width: image.width, height: image.height };
  for (const finders of triples(findFinders(picture)).slice(0, 4)) {
    const module = (finders.topLeft.module + finders.topRight.module + finders.bottomLeft.module) / 3;
    const across = Math.round(distance(finders.topLeft, finders.topRight) / module);
    const down = Math.round(distance(finders.topLeft, finders.bottomLeft) / module);
    const estimate = Math.round(((across + down) / 2 + 7 - 17) / 4);
    for (const version of [estimate, estimate - 1, estimate + 1]) {
      if (version < 1 || version > 25) continue;
      const text = readFramed(picture, finders, version * 4 + 17);
      if (text !== null) return text;
    }
  }
  return null;
}
