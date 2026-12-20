// The welcome's example card: real bird photos one at a time, each with its credit on the picture.
// Every few seconds the card cross-fades slowly to the next photo. Only the first photo loads with the welcome; each
// next one loads during the wait before it. The card keeps still while it cannot be seen, and with reduced motion it
// shows the first photo only.
import { msg } from "../i18n/i18n.js";
import { showText } from "../i18n/text-bindings.js";
import { EXAMPLE_PHOTOS } from "./example-photos.js";
const SHOW_EACH_MS = 6000;
let photoFrame = null,
  caption = null,
  pauseButton = null,
  generation = 0,
  paused = false,
  nextIndex = 0,
  slides = [],
  switchTimer = 0,
  isFrameOnScreen = true,
  frameObserver = null,
  reducedMotion = null;
function slideFor(index) {
  if (slides[index]) return slides[index];
  const photo = EXAMPLE_PHOTOS[index],
    slide = document.createElement("div"),
    image = document.createElement("img"),
    credit = document.createElement("span");
  slide.className = photo.keep ? `example-slide keeps-${photo.keep}` : "example-slide";
  image.alt = "";
  image.decoding = "async";
  image.src = photo.file;
  credit.className = photo.creditCorner ? `example-credit is-${photo.creditCorner}` : "example-credit";
  showText(credit, "welcome.examplePhotoCredit", { bird: msg(photo.bird), creator: photo.creator });
  slide.append(image, credit);
  photoFrame.append(slide);
  return (slides[index] = slide);
}
function showSlide(index) {
  if (caption) {
    const { bird, scientific, drawing, creator, creditCorner } = EXAMPLE_PHOTOS[index];
    caption.dataset.corner = creditCorner || "bottom-left";
    showText(caption.querySelector("#example-name"), bird);
    showText(caption.querySelector("#example-credit"), "welcome.photoBy", { creator });
    caption.querySelector("#example-scientific").textContent = scientific;
    caption.querySelector("#example-drawing").dataset.cell = String(drawing);
  }
  slides.forEach((slide, slideIndex) => {
    slide.classList.toggle("is-shown", slideIndex === index);
    slide.setAttribute("aria-hidden", String(slideIndex !== index));
  });
}
const mayMove = () => photoFrame && isFrameOnScreen && !document.hidden && !reducedMotion.matches && !paused;
function scheduleNextSlide() {
  clearTimeout(switchTimer);
  const current = ++generation;
  if (!mayMove()) return;
  slideFor(nextIndex);
  switchTimer = setTimeout(() => switchToSlide(nextIndex, current), SHOW_EACH_MS);
}
// A photo that cannot be read (offline before the app was saved) is passed over. A card stopped, hidden or asked to
// keep still while the photo was decoding stays as it is.
async function switchToSlide(index, current) {
  const isReadable = await slideFor(index)
    .querySelector("img")
    .decode()
    .then(
      () => true,
      () => false,
    );
  if (current !== generation || !mayMove()) return;
  if (isReadable) showSlide(index);
  nextIndex = (index + 1) % EXAMPLE_PHOTOS.length;
  scheduleNextSlide();
}
function followMotionPreference() {
  if (pauseButton) pauseButton.hidden = reducedMotion.matches;
  if (reducedMotion.matches) {
    clearTimeout(switchTimer);
    generation++;
    showSlide(0);
    nextIndex = 1;
  } else scheduleNextSlide();
}
// Starts the card in `frame`, the photo box, with the first photo.
export function startExampleRotation(frame, photoCaption = null) {
  if (photoFrame) stopExampleRotation();
  photoFrame = frame;
  caption = photoCaption;
  paused = false;
  nextIndex = 1;
  isFrameOnScreen = true;
  pauseButton = caption?.querySelector("#example-pause");
  if (pauseButton) {
    pauseButton.setAttribute("aria-pressed", "false");
    pauseButton.onclick = () => {
      paused = !paused;
      pauseButton.setAttribute("aria-pressed", String(paused));
      scheduleNextSlide();
    };
  }
  slides = [];
  slideFor(0);
  showSlide(0);
  reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
  reducedMotion.addEventListener("change", followMotionPreference);
  document.addEventListener("visibilitychange", scheduleNextSlide);
  if (typeof IntersectionObserver !== "undefined") {
    frameObserver = new IntersectionObserver(([entry]) => {
      if (entry.target !== photoFrame) return;
      isFrameOnScreen = entry.isIntersecting;
      scheduleNextSlide();
    });
    frameObserver.observe(frame);
  }
  followMotionPreference();
}
// Stops the card and lets its photos go.
export function stopExampleRotation() {
  if (!photoFrame) return;
  clearTimeout(switchTimer);
  reducedMotion.removeEventListener("change", followMotionPreference);
  document.removeEventListener("visibilitychange", scheduleNextSlide);
  generation++;
  frameObserver?.disconnect();
  frameObserver = null;
  if (pauseButton) pauseButton.onclick = null;
  pauseButton = null;
  caption = null;
  slides.forEach((slide) => slide.remove());
  slides = [];
  photoFrame = null;
}
