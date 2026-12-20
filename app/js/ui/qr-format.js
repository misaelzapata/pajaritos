// The QR code's own structure (ISO/IEC 18004), which the app's writer and reader share: versions 1 to 25, the four
// error correction levels, the function patterns, the masks, and where each data bit and each format bit goes.

export const LAST_VERSION = 25;
// The levels' two bits in the format information.
export const LEVEL_BITS = { L: 1, M: 0, Q: 3, H: 2 };
// Error correction codewords per block, and blocks, by level and version (the standard's table 9).
const ECC_PER_BLOCK = {
  L: [0, 7, 10, 15, 20, 26, 18, 20, 24, 30, 18, 20, 24, 26, 30, 22, 24, 28, 30, 28, 28, 28, 28, 30, 30, 26],
  M: [0, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24, 28, 28, 26, 26, 26, 26, 28, 28, 28, 28],
  Q: [0, 13, 22, 18, 26, 18, 24, 18, 22, 20, 24, 28, 26, 24, 20, 30, 24, 28, 28, 26, 30, 28, 30, 30, 30, 30],
  H: [0, 17, 28, 22, 16, 22, 28, 26, 26, 24, 28, 24, 28, 22, 24, 24, 30, 28, 28, 26, 28, 30, 24, 30, 30, 30],
};
const BLOCKS = {
  L: [0, 1, 1, 1, 1, 1, 2, 2, 2, 2, 4, 4, 4, 4, 4, 6, 6, 6, 6, 7, 8, 8, 9, 9, 10, 12],
  M: [0, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10, 10, 11, 13, 14, 16, 17, 17, 18, 20, 21],
  Q: [0, 1, 1, 2, 2, 4, 4, 6, 6, 8, 8, 8, 10, 12, 16, 12, 17, 16, 18, 21, 20, 23, 23, 25, 27, 29],
  H: [0, 1, 1, 2, 4, 4, 4, 5, 6, 8, 8, 11, 11, 16, 16, 18, 16, 19, 21, 25, 25, 25, 34, 30, 32, 35],
};
// The format information is written under this mask, so that it is never all light.
const FORMAT_MASK = 0x5412;
export const MASKS = [
  (x, y) => (x + y) % 2 === 0,
  (x, y) => y % 2 === 0,
  (x) => x % 3 === 0,
  (x, y) => (x + y) % 3 === 0,
  (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0,
  (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
  (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0,
  (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
];

// The modules of a version that carry data and error correction bits.
export function rawDataModules(version) {
  let modules = (16 * version + 128) * version + 64;
  if (version >= 2) {
    const alignments = Math.floor(version / 7) + 2;
    modules -= (25 * alignments - 10) * alignments - 55;
    if (version >= 7) modules -= 36;
  }
  return modules;
}
// How a version's codewords are cut at a level: { blocks, eccLength, shortBlocks, shortData }, where the first
// `shortBlocks` blocks hold `shortData` data codewords and the others one more.
export function blockLayout(version, level) {
  const blocks = BLOCKS[level][version];
  const eccLength = ECC_PER_BLOCK[level][version];
  const total = Math.floor(rawDataModules(version) / 8);
  return {
    blocks,
    eccLength,
    shortBlocks: blocks - (total % blocks),
    shortData: Math.floor(total / blocks) - eccLength,
  };
}
export function dataCodewords(version, level) {
  return Math.floor(rawDataModules(version) / 8) - ECC_PER_BLOCK[level][version] * BLOCKS[level][version];
}
// The centres of the alignment patterns along each axis.
function alignmentCentres(version) {
  if (version === 1) return [];
  const count = Math.floor(version / 7) + 2;
  const step = Math.ceil((version * 4 + 4) / (count * 2 - 2)) * 2;
  const centres = [6];
  for (let position = version * 4 + 10; centres.length < count; position -= step) centres.splice(1, 0, position);
  return centres;
}
// Multiplication in GF(2^8) modulo x^8 + x^4 + x^3 + x^2 + 1, the field of the error correction codewords.
export function multiply(x, y) {
  let product = 0;
  for (let bit = 7; bit >= 0; bit--) {
    product = (product << 1) ^ ((product >>> 7) * 0x11d);
    product ^= ((y >>> bit) & 1) * x;
  }
  return product;
}
// The format information of a level and a mask: 15 bits, error-corrected and masked.
export function formatBits(level, mask) {
  const data = (LEVEL_BITS[level] << 3) | mask;
  let remainder = data;
  for (let i = 0; i < 10; i++) remainder = (remainder << 1) ^ ((remainder >>> 9) * 0x537);
  return ((data << 10) | remainder) ^ FORMAT_MASK;
}
// The version information of versions 7 and up: 18 bits, error-corrected.
export function versionBits(version) {
  let remainder = version;
  for (let i = 0; i < 12; i++) remainder = (remainder << 1) ^ ((remainder >>> 11) * 0x1f25);
  return (version << 12) | remainder;
}
// Where the format information's 15 bits go, bit 0 first: its two copies, each as [x, y] modules.
export function formatPositions(size) {
  const first = [];
  const second = [];
  for (let i = 0; i <= 5; i++) first.push([8, i]);
  first.push([8, 7], [8, 8], [7, 8]);
  for (let i = 9; i < 15; i++) first.push([14 - i, 8]);
  for (let i = 0; i < 8; i++) second.push([size - 1 - i, 8]);
  for (let i = 8; i < 15; i++) second.push([8, size - 15 + i]);
  return [first, second];
}
// Where the version information's 18 bits go, bit 0 first: its two copies.
export function versionPositions(size) {
  const first = [];
  const second = [];
  for (let i = 0; i < 18; i++) {
    const a = size - 11 + (i % 3);
    const b = Math.floor(i / 3);
    first.push([a, b]);
    second.push([b, a]);
  }
  return [first, second];
}

// A version's square with its function patterns drawn: finders, timing, alignment patterns, the dark module and the
// version information. `reserved` marks every function module, the format information's included (left light).
export function functionPatterns(version) {
  const size = version * 4 + 17;
  const modules = Array.from({ length: size }, () => new Array(size).fill(false));
  const reserved = Array.from({ length: size }, () => new Array(size).fill(false));
  const set = (x, y, dark) => {
    modules[y][x] = dark;
    reserved[y][x] = true;
  };
  for (let i = 0; i < size; i++) {
    set(6, i, i % 2 === 0);
    set(i, 6, i % 2 === 0);
  }
  for (const [centreX, centreY] of [
    [3, 3],
    [size - 4, 3],
    [3, size - 4],
  ]) {
    for (let offsetY = -4; offsetY <= 4; offsetY++) {
      for (let offsetX = -4; offsetX <= 4; offsetX++) {
        const distance = Math.max(Math.abs(offsetX), Math.abs(offsetY));
        const x = centreX + offsetX;
        const y = centreY + offsetY;
        if (x >= 0 && x < size && y >= 0 && y < size) set(x, y, distance !== 2 && distance !== 4);
      }
    }
  }
  const centres = alignmentCentres(version);
  const last = centres.length - 1;
  centres.forEach((centreX, i) =>
    centres.forEach((centreY, j) => {
      if ((i === 0 && j === 0) || (i === 0 && j === last) || (i === last && j === 0)) return;
      for (let offsetY = -2; offsetY <= 2; offsetY++) {
        for (let offsetX = -2; offsetX <= 2; offsetX++) {
          set(centreX + offsetX, centreY + offsetY, Math.max(Math.abs(offsetX), Math.abs(offsetY)) !== 1);
        }
      }
    }),
  );
  for (const copy of formatPositions(size)) copy.forEach(([x, y]) => set(x, y, false));
  set(8, size - 8, true);
  if (version >= 7) {
    const bits = versionBits(version);
    for (const copy of versionPositions(size)) copy.forEach(([x, y], i) => set(x, y, ((bits >>> i) & 1) === 1));
  }
  return { size, modules, reserved };
}
// The data modules in the order the codewords' bits fill them: two-module columns zigzagging from the bottom right,
// around the function modules.
export function dataModuleOrder(size, reserved) {
  const order = [];
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let step = 0; step < size; step++) {
      for (let j = 0; j < 2; j++) {
        const x = right - j;
        const y = ((right + 1) & 2) === 0 ? size - 1 - step : step;
        if (!reserved[y][x]) order.push([x, y]);
      }
    }
  }
  return order;
}
