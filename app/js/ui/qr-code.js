// QR codes for the computer's page: a text as a square of dark and light modules (ISO/IEC 18004).
// Byte mode (the text's UTF-8 bytes), error correction level M, versions 1 to 25: up to 997 bytes, far more than a
// join link. The method follows the standard: data and error correction codewords in blocks, interleaved, placed
// around the function patterns (qr-format.js), under the mask with the lowest penalty.
import {
  LAST_VERSION,
  MASKS,
  blockLayout,
  dataCodewords,
  dataModuleOrder,
  formatBits,
  formatPositions,
  functionPatterns,
  multiply,
} from "./qr-format.js";

const LEVEL = "M";

// The Reed-Solomon generator polynomial of `degree`, its leading term left out.
function generator(degree) {
  const coefficients = new Array(degree).fill(0);
  coefficients[degree - 1] = 1;
  let root = 1;
  for (let i = 0; i < degree; i++) {
    for (let j = 0; j < degree; j++) {
      coefficients[j] = multiply(coefficients[j], root);
      if (j + 1 < degree) coefficients[j] ^= coefficients[j + 1];
    }
    root = multiply(root, 2);
  }
  return coefficients;
}
function eccOf(data, divisor) {
  const remainder = divisor.map(() => 0);
  for (const byte of data) {
    const factor = byte ^ remainder.shift();
    remainder.push(0);
    divisor.forEach((coefficient, index) => (remainder[index] ^= multiply(coefficient, factor)));
  }
  return remainder;
}

// The codewords of `bytes` in `version`: data in byte mode, padded, in blocks with their ECC, interleaved.
function codewords(bytes, version) {
  const bits = [];
  const push = (value, length) => {
    for (let bit = length - 1; bit >= 0; bit--) bits.push((value >>> bit) & 1);
  };
  push(0b0100, 4);
  push(bytes.length, version < 10 ? 8 : 16);
  bytes.forEach((byte) => push(byte, 8));
  const capacity = dataCodewords(version, LEVEL) * 8;
  push(0, Math.min(4, capacity - bits.length));
  push(0, (8 - (bits.length % 8)) % 8);
  for (let pad = 0xec; bits.length < capacity; pad ^= 0xec ^ 0x11) push(pad, 8);
  const data = [];
  for (let i = 0; i < bits.length; i += 8) data.push(bits.slice(i, i + 8).reduce((byte, bit) => (byte << 1) | bit, 0));
  const { blocks, eccLength, shortBlocks, shortData } = blockLayout(version, LEVEL);
  const divisor = generator(eccLength);
  const dataBlocks = [];
  const eccBlocks = [];
  for (let block = 0, start = 0; block < blocks; block++) {
    const length = shortData + (block < shortBlocks ? 0 : 1);
    const part = data.slice(start, start + length);
    start += length;
    dataBlocks.push(part);
    eccBlocks.push(eccOf(part, divisor));
  }
  const result = [];
  for (let i = 0; i <= shortData; i++) dataBlocks.forEach((part) => i < part.length && result.push(part[i]));
  for (let i = 0; i < eccLength; i++) eccBlocks.forEach((part) => result.push(part[i]));
  return result;
}

// The standard's penalty of a masked square: runs, 2x2 blocks, finder-like patterns and the dark proportion.
function penalty(modules) {
  const size = modules.length;
  let score = 0;
  const lines = [];
  for (let i = 0; i < size; i++) {
    lines.push(modules[i]);
    lines.push(modules.map((row) => row[i]));
  }
  const finderLike = [/10111010000/g, /00001011101/g];
  for (const line of lines) {
    for (let start = 0, x = 1; x <= size; x++) {
      if (x === size || line[x] !== line[start]) {
        if (x - start >= 5) score += 3 + (x - start - 5);
        start = x;
      }
    }
    const text = line.map((dark) => (dark ? 1 : 0)).join("");
    for (const pattern of finderLike) score += 40 * (text.match(pattern) || []).length;
  }
  let dark = 0;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (modules[y][x]) dark++;
      const same = modules[y][x];
      if (
        x + 1 < size &&
        y + 1 < size &&
        modules[y][x + 1] === same &&
        modules[y + 1][x] === same &&
        modules[y + 1][x + 1] === same
      ) {
        score += 3;
      }
    }
  }
  score += 10 * Math.floor(Math.abs(dark * 20 - size * size * 10) / (size * size));
  return score;
}

// The QR code of `text`: { size, modules }, modules[y][x] true where dark; null for a text too long for version 25.
export function qrCode(text) {
  const bytes = [...new TextEncoder().encode(text)];
  let version = 1;
  while (
    version <= LAST_VERSION &&
    dataCodewords(version, LEVEL) * 8 < 4 + (version < 10 ? 8 : 16) + bytes.length * 8
  ) {
    version++;
  }
  if (version > LAST_VERSION) return null;
  const words = codewords(bytes, version);
  let best = null;
  for (let mask = 0; mask < MASKS.length; mask++) {
    const { size, modules, reserved } = functionPatterns(version);
    dataModuleOrder(size, reserved).forEach(([x, y], index) => {
      const dark = index < words.length * 8 && ((words[index >>> 3] >>> (7 - (index & 7))) & 1) === 1;
      modules[y][x] = dark !== MASKS[mask](x, y);
    });
    const bits = formatBits(LEVEL, mask);
    for (const copy of formatPositions(size)) copy.forEach(([x, y], i) => (modules[y][x] = ((bits >>> i) & 1) === 1));
    const score = penalty(modules);
    if (!best || score < best.score) best = { score, size, modules };
  }
  return { size: best.size, modules: best.modules };
}
