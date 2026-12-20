// «Seguimiento» on a visit's video: its route and the bird drawn over the picture as it plays, as Multivista draws it.
// Draw on the presented frame when available. Seeking hides the previous bird until the new picture is ready.
import { $ } from "../core/dom.js";
import { displayLocale, t } from "../i18n/i18n.js";
import { containedPicture } from "../core/geometry.js";
import { trackLooks } from "../track/track-path.js";
import { routeLooks } from "../track/visit-looks.js";
import { paintTrack, trackCanvasContext, trackLayout } from "../track/track-paint.js";
import { paintTrackMarker, trackMarkerAt } from "../track/track-marker.js";

const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
const layoutCache = {},
  marker = {},
  picture = {};
let looks = null,
  words = null,
  isOn = false,
  scheduled = null,
  presentedTime = null,
  generation = 0,
  layoutChanged = true;

// Measure only when the video or its container changes. Offsets may include sub-pixel layout.
function measurePicture(video) {
  const area = video.parentElement.getBoundingClientRect(),
    bounds = video.getBoundingClientRect();
  containedPicture(video.videoWidth, video.videoHeight, bounds.width, bounds.height, picture);
  picture.left += bounds.left - area.left;
  picture.top += bounds.top - area.top;
  picture.areaWidth = area.width;
  picture.areaHeight = area.height;
  layoutChanged = false;
}
function resizePicture() {
  layoutChanged = true;
  paintVisitTrack();
}
function paintVisitTrack() {
  const canvas = $("visit-track"),
    video = $("visit-video");
  if (!isOn || !looks || video.seeking) return;
  if (usesVideoClock(video) && !video.paused && !video.ended && presentedTime === null) return;
  if (layoutChanged) measurePicture(video);
  if (!picture.width || !picture.height || !picture.areaWidth || !picture.areaHeight) {
    canvas.hidden = true;
    return;
  }
  const context = trackCanvasContext(canvas, picture.areaWidth, picture.areaHeight);
  const width = picture.width,
    height = picture.height,
    now = presentedTime ?? video.currentTime ?? 0;
  if (canvas.hidden) canvas.hidden = false;
  context.save();
  context.translate(picture.left, picture.top);
  context.beginPath();
  context.rect(0, 0, width, height);
  context.clip();
  trackMarkerAt(marker, looks, now, width, height, words, context);
  const bird = marker.box ? marker : null,
    layout = trackLayout(layoutCache, looks, width, height, context, bird, t("track.arrived"));
  paintTrack(context, layout, now, bird);
  paintTrackMarker(context, marker, width, height);
  context.restore();
}
function usesVideoClock(video) {
  return !reducedMotion.matches && video.requestVideoFrameCallback && video.cancelVideoFrameCallback;
}
function startAnimation() {
  const video = $("visit-video");
  if (scheduled !== null || !isOn || video.paused || video.ended || video.seeking || reducedMotion.matches) return;
  const run = generation;
  const draw = (time, metadata) => {
    if (run !== generation) return;
    scheduled = null;
    presentedTime = metadata?.mediaTime ?? null;
    paintVisitTrack();
    schedule();
  };
  function schedule() {
    if (video.paused || video.ended || video.seeking || !isOn) return;
    scheduled = usesVideoClock(video) ? video.requestVideoFrameCallback(draw) : requestAnimationFrame(draw);
  }
  schedule();
}
function cancelAnimation() {
  generation++;
  if (scheduled === null) return;
  const video = $("visit-video");
  if (video.requestVideoFrameCallback && video.cancelVideoFrameCallback) video.cancelVideoFrameCallback(scheduled);
  else cancelAnimationFrame(scheduled);
  scheduled = null;
}
function clearPicture() {
  cancelAnimation();
  layoutChanged = true;
  presentedTime = null;
  $("visit-track").hidden = true;
}
function showTrackButton() {
  const button = $("video-track");
  button.classList.toggle("is-on", isOn);
  button.setAttribute("aria-pressed", String(isOn));
  if (!isOn) clearPicture();
}

// A visit opens with its route off; the button shows only when the visit kept looks to draw.
export function resetVisitTrack(visit, visitName) {
  looks = routeLooks(visit.looks, displayLocale());
  words = {
    name: visitName,
    unnamed: t("track.unnamed"),
    distance: (text) => t("track.distance", { d: text }),
  };
  isOn = false;
  $("video-track").hidden = !trackLooks(looks).length;
  showTrackButton();
}
export function initVisitTrack() {
  const video = $("visit-video");
  $("video-track").onclick = () => {
    isOn = !isOn;
    showTrackButton();
    if (isOn) {
      paintVisitTrack();
      startAnimation();
    }
  };
  video.addEventListener("play", startAnimation);
  for (const eventName of ["pause", "ended"]) {
    video.addEventListener(eventName, () => {
      cancelAnimation();
      paintVisitTrack();
    });
  }
  for (const eventName of ["seeking", "emptied"]) video.addEventListener(eventName, clearPicture);
  video.addEventListener("seeked", () => {
    presentedTime = null;
    paintVisitTrack();
    startAnimation();
  });
  video.addEventListener("timeupdate", () => {
    if (scheduled === null) paintVisitTrack();
  });
  video.addEventListener("loadedmetadata", resizePicture);
  video.addEventListener("resize", resizePicture);
  reducedMotion.addEventListener("change", () => {
    cancelAnimation();
    presentedTime = null;
    paintVisitTrack();
    startAnimation();
  });
  const size = new ResizeObserver(resizePicture);
  size.observe(video);
  size.observe(video.parentElement);
}
