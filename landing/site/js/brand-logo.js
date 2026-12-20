// The full logo A in the header, drawn by the pixel rule.
// Its pole is pixel art: the logo is drawn at exactly 400n × 140n device pixels with nearest-neighbour sampling, from a
// whole device pixel, so each art pixel stays an even block. n is 1 from a device-pixel ratio of 2 and 2 from 4. Below
// 2 no whole n keeps the logo near its size, so the word alone, which the page shows without this script, stays.
const ART_WIDTH = 400;
const ART_HEIGHT = 140;
const RENDITIONS = [
  { scale: 2, fromRatio: 4, file: "/img/brand/wordmark-a-2x.webp" },
  { scale: 1, fromRatio: 2, file: "/img/brand/wordmark-a.webp" },
];
// The clear space around the logo, in art pixels; the artwork already holds it on its top, left and bottom.
const CLEAR_SPACE = 12;

const logo = document.getElementById("brand-logo");
const frame = logo.querySelector(".full-logo-frame");
const image = frame.querySelector(".full-logo");
let resolutionQuery = null;

// Layout sizes are rounded to 1/64 of a CSS pixel, so a size such as 400/3 px would draw 399.98 device pixels and
// drop a row or a column of the art. The image is therefore laid out at its file's own size and scaled by exactly
// 1/ratio, inside a frame that only reserves its room on the page.
function drawLogo() {
  const ratio = devicePixelRatio || 1;
  const rendition = RENDITIONS.find((candidate) => ratio >= candidate.fromRatio);
  logo.classList.toggle("is-full", Boolean(rendition));
  if (!rendition) {
    image.removeAttribute("src");
    return;
  }
  const filePixels = (artPixels) => artPixels * rendition.scale;
  const cssPixels = (artPixels) => `${filePixels(artPixels) / ratio}px`;
  if (image.getAttribute("src") !== rendition.file) image.src = rendition.file;
  image.style.width = `${filePixels(ART_WIDTH)}px`;
  image.style.height = `${filePixels(ART_HEIGHT)}px`;
  frame.style.width = cssPixels(ART_WIDTH);
  frame.style.height = cssPixels(ART_HEIGHT);
  logo.style.setProperty("--logo-clear-space", cssPixels(CLEAR_SPACE));
  // A page position between device pixels would resample the art too: the image moves onto the device-pixel grid.
  // Positions are taken from the document's corner, which scrolling moves by whole device pixels.
  const bounds = frame.getBoundingClientRect();
  const gridOffset = (position) => (Math.round(position * ratio) - position * ratio) / ratio;
  const left = gridOffset(bounds.left + scrollX);
  const top = gridOffset(bounds.top + scrollY);
  image.style.transform = `translate(${left}px, ${top}px) scale(${1 / ratio})`;
}

// Browser zoom and a move to another screen change the ratio, and with it n and the logo's size.
function followResolution() {
  resolutionQuery?.removeEventListener("change", redrawLogo);
  resolutionQuery = matchMedia(`(resolution: ${devicePixelRatio || 1}dppx)`);
  resolutionQuery.addEventListener("change", redrawLogo);
}

function redrawLogo() {
  drawLogo();
  followResolution();
}

redrawLogo();
addEventListener("resize", drawLogo);
