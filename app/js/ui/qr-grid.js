// Reading a QR code's square of modules back to its text: its format and version information, its data codewords,
// corrected by their error correction codewords, and its byte, numeric and alphanumeric segments.
import {
  LAST_VERSION,
  LEVEL_BITS,
  MASKS,
  blockLayout,
  dataModuleOrder,
  formatBits,
  formatPositions,
  functionPatterns,
  rawDataModules,
  versionBits,
  versionPositions,
} from "./qr-format.js";

const ALPHANUMERIC = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:";
// A format or version information read with more wrong bits than this is not taken.
const MOST_WRONG_BITS = 3;

const bitCount = (value) => {
  let count = 0;
  for (; value; value &= value - 1) count++;
  return count;
};
// The bits a copy of an information holds, bit 0 first.
const bitsAt = (modules, positions) =>
  positions.reduce((value, [x, y], i) => value | ((modules[y][x] ? 1 : 0) << i), 0);
// Of `codes` ({ bits, value }), the value whose bits differ least from one of the copies read, within MOST_WRONG_BITS.
function nearest(codes, copies) {
  let best = null;
  for (const code of codes) {
    for (const read of copies) {
      const wrong = bitCount(code.bits ^ read);
      if (wrong <= MOST_WRONG_BITS && (!best || wrong < best.wrong)) best = { wrong, value: code.value };
    }
  }
  return best && best.value;
}
// The valid format and version informations, made at the first read.
let formats = null;
let versions = null;
const allFormats = () =>
  (formats ||= Object.keys(LEVEL_BITS).flatMap((level) =>
    MASKS.map((_, mask) => ({ bits: formatBits(level, mask), value: { level, mask } })),
  ));
const allVersions = () =>
  (versions ||= Array.from({ length: LAST_VERSION - 6 }, (_, i) => ({ bits: versionBits(i + 7), value: i + 7 })));

// The version a square's version information names (versions 7 and up), or null when it names none.
export function gridVersion(modules) {
  const size = modules.length;
  if (size < 45) return null;
  return nearest(
    allVersions(),
    versionPositions(size).map((positions) => bitsAt(modules, positions)),
  );
}

// GF(2^8) by logarithms, for the error correction: the powers of 2 and their logarithms, made at the first read.
let field = null;
function powersAndLogarithms() {
  if (field) return field;
  field = { EXP: new Uint8Array(512), LOG: new Uint8Array(256) };
  for (let i = 0, x = 1; i < 255; i++) {
    field.EXP[i] = field.EXP[i + 255] = x;
    field.LOG[x] = i;
    x = (x << 1) ^ (x & 0x80 ? 0x11d : 0);
  }
  return field;
}
const times = (a, b) => {
  const { EXP, LOG } = powersAndLogarithms();
  return a && b ? EXP[LOG[a] + LOG[b]] : 0;
};
const over = (a, b) => {
  const { EXP, LOG } = powersAndLogarithms();
  return a ? EXP[(LOG[a] + 255 - LOG[b]) % 255] : 0;
};
// The value of the polynomial `coefficients` (lowest degree first) at x.
const valueAt = (coefficients, x) => coefficients.reduceRight((sum, coefficient) => times(sum, x) ^ coefficient, 0);

// Corrects one block in place (its data codewords then its `eccLength` ECC codewords, the first one the highest
// power); false when it has more errors than its codewords can correct.
function correctBlock(block, eccLength) {
  const { EXP } = powersAndLogarithms();
  const n = block.length;
  const syndromes = [];
  for (let j = 0; j < eccLength; j++) {
    syndromes.push(block.reduce((sum, codeword) => times(sum, EXP[j]) ^ codeword, 0));
  }
  if (syndromes.every((syndrome) => syndrome === 0)) return true;
  // Berlekamp-Massey: the error locator
  let locator = [1];
  let previous = [1];
  let length = 0;
  let shift = 1;
  let lastDiscrepancy = 1;
  for (let i = 0; i < eccLength; i++) {
    let discrepancy = syndromes[i];
    for (let j = 1; j <= length; j++) discrepancy ^= times(locator[j] || 0, syndromes[i - j]);
    if (discrepancy === 0) {
      shift++;
      continue;
    }
    const factor = over(discrepancy, lastDiscrepancy);
    const next = locator.slice();
    previous.forEach((coefficient, j) => (next[j + shift] = (next[j + shift] || 0) ^ times(factor, coefficient)));
    if (2 * length <= i) {
      previous = locator;
      length = i + 1 - length;
      lastDiscrepancy = discrepancy;
      shift = 1;
    } else {
      shift++;
    }
    locator = next;
  }
  if (2 * length > eccLength) return false;
  // Chien: the positions whose inverse is a root; Forney: the error at each
  const evaluator = [];
  for (let i = 0; i < eccLength; i++) {
    let sum = 0;
    for (let j = 0; j <= Math.min(i, locator.length - 1); j++) sum ^= times(locator[j], syndromes[i - j]);
    evaluator.push(sum);
  }
  const derivative = locator.map((coefficient, j) => (j % 2 === 1 ? coefficient : 0)).slice(1);
  let found = 0;
  for (let index = 0; index < n; index++) {
    const power = n - 1 - index;
    const inverse = EXP[(255 - power) % 255];
    if (valueAt(locator, inverse) !== 0) continue;
    const denominator = valueAt(derivative, inverse);
    if (denominator === 0) return false;
    block[index] ^= times(EXP[power], over(valueAt(evaluator, inverse), denominator));
    found++;
  }
  return found === length;
}

// The text of the data codewords of a version: its segments in order, until the terminator.
function textOf(data, version) {
  let position = 0;
  const read = (length) => {
    let value = 0;
    for (let i = 0; i < length; i++, position++)
      value = (value << 1) | ((data[position >>> 3] >>> (7 - (position & 7))) & 1);
    return value;
  };
  const sizeClass = version < 10 ? 0 : version < 27 ? 1 : 2;
  const pieces = [];
  while (data.length * 8 - position >= 4) {
    const mode = read(4);
    if (mode === 0) break;
    if (mode === 0b0100) {
      const count = read([8, 16, 16][sizeClass]);
      if (data.length * 8 - position < count * 8) return null;
      const bytes = new Uint8Array(count);
      for (let i = 0; i < count; i++) bytes[i] = read(8);
      pieces.push(new TextDecoder().decode(bytes));
    } else if (mode === 0b0001) {
      let count = read([10, 12, 14][sizeClass]);
      let digits = "";
      for (; count >= 3; count -= 3) digits += String(read(10)).padStart(3, "0");
      if (count === 2) digits += String(read(7)).padStart(2, "0");
      if (count === 1) digits += String(read(4));
      pieces.push(digits);
    } else if (mode === 0b0010) {
      let count = read([9, 11, 13][sizeClass]);
      let characters = "";
      for (; count >= 2; count -= 2) {
        const pair = read(11);
        characters += ALPHANUMERIC[Math.floor(pair / 45)] + ALPHANUMERIC[pair % 45];
      }
      if (count === 1) characters += ALPHANUMERIC[read(6)];
      pieces.push(characters);
    } else if (mode === 0b0111) {
      // an ECI designator: the bytes are read as UTF-8 whatever it says
      if (read(1)) read(read(1) ? 14 : 7);
      else read(7);
    } else {
      return null;
    }
  }
  return pieces.join("");
}

// The text a square of modules (modules[y][x], true where dark) holds, or null when it cannot be read.
export function readGrid(modules) {
  const size = modules.length;
  const version = (size - 17) / 4;
  if (!Number.isInteger(version) || version < 1 || version > LAST_VERSION) return null;
  if (version >= 7 && gridVersion(modules) !== version) return null;
  const format = nearest(
    allFormats(),
    formatPositions(size).map((positions) => bitsAt(modules, positions)),
  );
  if (!format) return null;
  const { reserved } = functionPatterns(version);
  const order = dataModuleOrder(size, reserved);
  const codewords = new Uint8Array(Math.floor(rawDataModules(version) / 8));
  order.forEach(([x, y], index) => {
    if (index >= codewords.length * 8) return;
    if (modules[y][x] !== MASKS[format.mask](x, y)) codewords[index >>> 3] |= 0x80 >>> (index & 7);
  });
  const { blocks, eccLength, shortBlocks, shortData } = blockLayout(version, format.level);
  const parts = Array.from({ length: blocks }, (_, block) => new Array(shortData + (block < shortBlocks ? 0 : 1)));
  let next = 0;
  for (let i = 0; i <= shortData; i++) parts.forEach((part) => i < part.length && (part[i] = codewords[next++]));
  const eccParts = parts.map(() => []);
  for (let i = 0; i < eccLength; i++) eccParts.forEach((part) => part.push(codewords[next++]));
  const data = [];
  for (let block = 0; block < blocks; block++) {
    const whole = parts[block].concat(eccParts[block]);
    if (!correctBlock(whole, eccLength)) return null;
    data.push(...whole.slice(0, parts[block].length));
  }
  return textOf(data, version);
}
