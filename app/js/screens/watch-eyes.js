// Watch-screen eye indicators and animation.
import { $ } from "../core/dom.js";
import { watching } from "../state/activity.js";
import { frameHeight, frameWidth } from "../camera/frame.js";
let eyes, pupils;
export function initWatchEyeElements() {
  eyes = $("eyes");
  pupils = eyes.querySelectorAll(".eye-pupil");
}
export let gazeUntil = 0;
// -1..1 across the camera picture
function gazeAt(normalizedX, normalizedY) {
  const offsetXPx = Math.max(-1, Math.min(1, normalizedX)) * 4.6,
    offsetYPx = Math.max(-1, Math.min(1, normalizedY)) * 5.6;
  pupils.forEach((pupil) => {
    pupil.style.transform = `translate(${offsetXPx.toFixed(1)}px, ${offsetYPx.toFixed(1)}px)`;
  });
}
export function gazeAtBox(box, durationMs) {
  gazeAt(((box.x + box.w / 2) / frameWidth()) * 2 - 1, ((box.y + box.h / 2) / frameHeight()) * 2 - 1);
  gazeUntil = Date.now() + durationMs;
}
export function showEyesAwake(isAwake) {
  eyes.classList.toggle("is-asleep", !isAwake);
  if (!isAwake) gazeAt(0, 0.4);
}
export function initWatchEyes() {
  // blink now and then; with nothing to look at, glance around
  setInterval(() => {
    if (document.hidden) return;
    if (Math.random() < 0.4) {
      eyes.classList.add("is-blinking");
      setTimeout(() => eyes.classList.remove("is-blinking"), 170);
    }
    if (watching && Date.now() > gazeUntil) gazeAt(Math.random() * 1.6 - 0.8, Math.random() * 0.9 - 0.5);
  }, 2300);
}
