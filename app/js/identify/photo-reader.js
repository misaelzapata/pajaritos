// A picked photo read at a bounded size, whatever its size: a work copy and a detail copy.
// The work copy (at most 1600 px) is what the finder looks at and the screen shows; the detail copy (at most 8192 px
// and 13 MP) is where a bird's square is cut from to name it, so a crop never asks for the whole picture at full size.
// Chromium decodes a big JPEG drawn small at a fraction of its size (a 200 MP photo to a 1600 px copy takes about
// 50 MB); createImageBitmap with a size decodes the whole picture first, so it is not used. Any other picture, and
// any picture in another engine, is decoded whole, about 4 bytes a pixel: those stop at 100 MP (about 400 MB).
import { IS_IOS, USER_AGENT } from "../core/device.js";

export const WORK_SIDE_PX = 1600;
const DETAIL_SIDE_PX = 8192,
  DETAIL_PIXELS = 13e6,
  MOST_PIXELS_DECODED_SMALL = 250e6,
  MOST_PIXELS_DECODED_WHOLE = 100e6;
// A picture whose sample is more than this share fully transparent was only partly read (a cut file).
const MOST_TRANSPARENT_SHARE = 0.25,
  SAMPLE_SIDE_PX = 32;

// width x height scaled down (never up) to at most maxSide on its longer side and maxPixels in all.
export function boundedSize(width, height, maxSide, maxPixels) {
  const scale = Math.min(1, maxSide / Math.max(width, height), Math.sqrt(maxPixels / (width * height)));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)), scale };
}

// The most pixels a picture may have: more for a JPEG in Chromium, which decodes it small.
export function mostPixels(isJpeg, isChromium) {
  return isJpeg && isChromium ? MOST_PIXELS_DECODED_SMALL : MOST_PIXELS_DECODED_WHOLE;
}

// A JPEG by its first bytes: some pickers hand over a photo with no type.
async function isJpegFile(file) {
  try {
    const start = new Uint8Array(await file.slice(0, 3).arrayBuffer());
    return start[0] === 0xff && start[1] === 0xd8 && start[2] === 0xff;
  } catch (error) {
    return false;
  }
}

// Whether RGBA samples are mostly fully transparent: what a browser draws for the part of a cut file it could not read.
export function isMostlyEmpty(rgba) {
  let transparent = 0;
  for (let index = 3; index < rgba.length; index += 4) if (rgba[index] === 0) transparent++;
  return transparent > (rgba.length / 4) * MOST_TRANSPARENT_SHARE;
}

function readError(reason) {
  const error = new Error(reason);
  error.reason = reason;
  return error;
}

function loadImage(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file),
      image = new Image();
    image.onload = () => {
      URL.revokeObjectURL(url);
      resolve(image);
    };
    image.onerror = () => {
      URL.revokeObjectURL(url);
      reject(readError("unreadable"));
    };
    image.src = url;
  });
}

function drawSmaller(source, size) {
  const canvas = document.createElement("canvas");
  canvas.width = size.width;
  canvas.height = size.height;
  canvas.getContext("2d").drawImage(source, 0, 0, size.width, size.height);
  return canvas;
}

function wasReadWhole(canvas) {
  const sample = document.createElement("canvas");
  sample.width = sample.height = SAMPLE_SIDE_PX;
  const context = sample.getContext("2d", { willReadFrequently: true });
  context.drawImage(canvas, 0, 0, SAMPLE_SIDE_PX, SAMPLE_SIDE_PX);
  const isEmpty = isMostlyEmpty(context.getImageData(0, 0, SAMPLE_SIDE_PX, SAMPLE_SIDE_PX).data);
  sample.width = sample.height = 0;
  return !isEmpty;
}

// A canvas is let go by giving it no pixels: Safari counts every canvas's pixels until it is collected.
export function releaseCanvas(canvas) {
  if (canvas instanceof HTMLCanvasElement) canvas.width = canvas.height = 0;
}

// source: a picked File, or a canvas (a desktop camera's picture). Resolves to { width, height: the photo as shown
// (after its EXIF rotation), work, detail, workScale, detailScale: copy pixels per photo pixel, release() }, or
// rejects with error.reason "unreadable" or "tooLarge".
export async function readPhoto(source) {
  const image = source instanceof Blob ? await loadImage(source) : source;
  const width = image.naturalWidth || image.width,
    height = image.naturalHeight || image.height;
  if (!width || !height) throw readError("unreadable");
  const isChromium = !IS_IOS && /\b(?:Chrome|Chromium|HeadlessChrome)\//.test(USER_AGENT),
    isJpeg = source instanceof Blob && (await isJpegFile(source));
  if (width * height > mostPixels(isJpeg, isChromium)) throw readError("tooLarge");
  // The detail copy is drawn first and the work copy from it: one decode of the photo, at the detail size.
  const detailSize = boundedSize(width, height, DETAIL_SIDE_PX, DETAIL_PIXELS),
    detail = detailSize.scale < 1 ? drawSmaller(image, detailSize) : image,
    workSize = boundedSize(width, height, WORK_SIDE_PX, Infinity),
    work = drawSmaller(detail, workSize);
  const release = () => {
    releaseCanvas(work);
    if (detail !== source) releaseCanvas(detail);
  };
  if (!wasReadWhole(work)) {
    release();
    throw readError("unreadable");
  }
  return { width, height, work, detail, workScale: workSize.scale, detailScale: detailSize.scale, release };
}
