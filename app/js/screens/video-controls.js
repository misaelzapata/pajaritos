// The visit video's own controls under the picture: play, time, timeline, speed, frame steps and full screen.
// The browser's controls put a play button over the bird and differ by browser; these sit under the picture:
// a large play and pause, the time, a timeline to drag, «Normal» / «Lento», a frame back
// and forward while paused (to find the sharpest moment), and full screen.
import { $ } from "../core/dom.js";
import { t } from "../i18n/i18n.js";

// The timeline's steps: finer than a frame of a one-minute video.
const TIMELINE_STEPS = 2000;
const DEFAULT_FRAMES_PER_SECOND = 30;
let framesPerSecond = DEFAULT_FRAMES_PER_SECOND,
  isDragging = false;

// A video's time as «m:ss».
export function playTimeText(seconds) {
  const whole = Number.isFinite(seconds) ? Math.max(0, Math.floor(seconds)) : 0;
  return Math.floor(whole / 60) + ":" + String(whole % 60).padStart(2, "0");
}
// Slow motion: a quarter of the speed for a video of 50 frames a second or more, else a half.
export function slowRate(fps) {
  return fps >= 50 ? 0.25 : 0.5;
}
export function frameSeconds(fps) {
  return 1 / Math.max(1, fps || DEFAULT_FRAMES_PER_SECOND);
}
// The timeline's place for a moment of the video, from 0 to TIMELINE_STEPS.
export function timelinePlace(currentTime, duration) {
  return duration > 0 && Number.isFinite(duration)
    ? Math.round(Math.min(1, Math.max(0, currentTime / duration)) * TIMELINE_STEPS)
    : 0;
}

function isPlaying(video) {
  return !video.paused && !video.ended;
}
function showPlayState() {
  const video = $("visit-video"),
    playing = isPlaying(video),
    playButton = $("video-play");
  playButton.classList.toggle("is-playing", playing);
  playButton.setAttribute("aria-label", t(playing ? "photo.pause" : "photo.play"));
  $("frame-back").disabled = $("frame-forward").disabled = playing || !video.duration;
}
function showTime() {
  const video = $("visit-video"),
    timeline = $("video-timeline");
  $("video-time").textContent = playTimeText(video.currentTime) + " / " + playTimeText(video.duration);
  if (!isDragging) timeline.value = timelinePlace(video.currentTime, video.duration);
}
export function setSlowPlayback(isSlow) {
  const video = $("visit-video");
  video.defaultPlaybackRate = video.playbackRate = isSlow ? slowRate(framesPerSecond) : 1;
  for (const [buttonId, isOn] of [
    ["speed-normal", !isSlow],
    ["speed-slow", isSlow],
  ]) {
    $(buttonId).classList.toggle("is-on", isOn);
    $(buttonId).setAttribute("aria-pressed", String(isOn));
  }
}
// A visit opens at normal speed, from its start. fps: the frames per second it was recorded at, or none.
export function resetVideoControls(fps) {
  framesPerSecond = fps || DEFAULT_FRAMES_PER_SECOND;
  isDragging = false;
  setSlowPlayback(false);
  showPlayState();
  showTime();
}
function togglePlay() {
  const video = $("visit-video");
  if (!video.currentSrc) return;
  if (isPlaying(video)) video.pause();
  else video.play().catch(() => {});
}
function stepFrame(direction) {
  const video = $("visit-video");
  if (!video.duration) return;
  video.pause();
  video.currentTime = Math.min(
    video.duration,
    Math.max(0, video.currentTime + direction * frameSeconds(framesPerSecond)),
  );
}
// The player whole (the picture and these controls) fills the screen; an iPhone shows its own player instead.
function toggleFullScreen() {
  const video = $("visit-video"),
    player = $("visit-player");
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  else if (document.fullscreenEnabled && player.requestFullscreen) player.requestFullscreen().catch(() => {});
  else if (video.webkitEnterFullscreen) video.webkitEnterFullscreen();
}
export function initVideoControls() {
  const video = $("visit-video"),
    timeline = $("video-timeline");
  timeline.max = TIMELINE_STEPS;
  $("video-play").onclick = togglePlay;
  video.addEventListener("click", togglePlay);
  for (const eventName of ["play", "pause", "ended", "emptied", "loadedmetadata", "durationchange"])
    video.addEventListener(eventName, () => {
      showPlayState();
      showTime();
    });
  for (const eventName of ["timeupdate", "seeked"]) video.addEventListener(eventName, showTime);
  timeline.addEventListener("input", () => {
    isDragging = true;
    if (video.duration) video.currentTime = (timeline.value / TIMELINE_STEPS) * video.duration;
    showTime();
  });
  timeline.addEventListener("change", () => {
    isDragging = false;
    showTime();
  });
  $("speed-normal").onclick = () => setSlowPlayback(false);
  $("speed-slow").onclick = () => setSlowPlayback(true);
  $("frame-back").onclick = () => stepFrame(-1);
  $("frame-forward").onclick = () => stepFrame(1);
  $("video-full-screen").hidden = !(document.fullscreenEnabled || "webkitEnterFullscreen" in video);
  $("video-full-screen").onclick = toggleFullScreen;
}
