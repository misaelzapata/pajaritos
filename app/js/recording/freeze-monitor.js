// Camera freeze measurements and recovery state.
import { IS_MULTIVISTA } from "../core/env.js";
import { stepsBetween } from "../core/steps.js";
import { log } from "../core/log.js";
import { normalizeRecorderEvent } from "../storage/data-migration.js";
import { isRecorderRunning, recording, watching } from "../state/activity.js";
import { cameraTrack, cameraVideo } from "../camera/camera.js";
import { signsSince } from "../detection/bird-track.js";
import { mp4FrameTimes } from "../video/mp4.js";
// Freeze monitoring retains three signals for a few minutes: page tasks over 80 ms during recording, live-camera
// gaps with few intermediate frames, and per-visit MP4 frame-duration gaps. Long animation frames identify the
// script. Diagnostic mode logs the first two with stepsBetween. Store task and preview intervals as start time
// (Date.now), duration in milliseconds, plus long animation frames.
const longTasks = [],
  previewGaps = [],
  longFrames = [];
// when a recorder started or was let go (standbys, parts): a visit's line lists those during its video, so a gap that
// falls on one shows (a starting encoder holds camera frames: see maintainPrerolls)
const recorderEvents = [];
export function noteRecorderEvent(eventKind) {
  recorderEvents.push([Date.now(), normalizeRecorderEvent(eventKind)]);
  while (recorderEvents.length && Date.now() - recorderEvents[0][0] > 600e3) recorderEvents.shift();
}
let longTaskLoggedAt = 0,
  frozenLoggedAt = 0;
// Report the longest script and source file from a long animation frame overlapping startedAt..endedAt.
// Include forced layout time when it reaches five milliseconds.
function longestScript(startedAt, endedAt) {
  let longestEntry = null;
  for (const animationFrame of longFrames)
    if (animationFrame.startTime <= endedAt && animationFrame.startTime + animationFrame.duration >= startedAt)
      for (const scriptEntry of animationFrame.scripts || [])
        if (!longestEntry || scriptEntry.duration > longestEntry.duration) longestEntry = scriptEntry;
  const forcedLayoutText =
    longestEntry && longestEntry.forcedStyleAndLayoutDuration >= 5
      ? ` · forced layout ${Math.round(longestEntry.forcedStyleAndLayoutDuration)} ms`
      : "";
  return longestEntry
    ? ` · ${longestEntry.sourceFunctionName || longestEntry.invoker || "?"} ${Math.round(longestEntry.duration)} ms${
        longestEntry.sourceURL ? " (" + longestEntry.sourceURL.split("/").pop().split("?")[0] + ")" : ""
      }${forcedLayoutText}`
    : "";
}
function noteLongTask(startedAt, durationMs) {
  if (durationMs <= 80 || !isRecorderRunning()) return;
  longTasks.push([Date.now() - (performance.now() - startedAt), durationMs]);
  while (longTasks.length && Date.now() - longTasks[0][0] > 600e3) longTasks.shift();
  if (!IS_MULTIVISTA || Date.now() - longTaskLoggedAt < 1000) return;
  longTaskLoggedAt = Date.now();
  // (its frame's scripts come a moment later)
  setTimeout(
    () =>
      log(
        `long task ${Math.round(durationMs)} ms · ${stepsBetween(
          startedAt,
          startedAt + durationMs,
        )}${longestScript(startedAt, startedAt + durationMs)}`,
      ),
    500,
  );
}
export function initFreezeMonitor() {
  try {
    const supportedEntryTypes = PerformanceObserver.supportedEntryTypes || [];
    if (supportedEntryTypes.includes("longtask"))
      new PerformanceObserver((entryList) => {
        for (const performanceEntry of entryList.getEntries())
          noteLongTask(performanceEntry.startTime, performanceEntry.duration);
      }).observe({ type: "longtask" });
    if (supportedEntryTypes.includes("long-animation-frame"))
      new PerformanceObserver((entryList) => {
        for (const performanceEntry of entryList.getEntries()) {
          longFrames.push(performanceEntry);
          if (longFrames.length > 30) longFrames.shift();
          if (!supportedEntryTypes.includes("longtask") && performanceEntry.blockingDuration > 30)
            noteLongTask(performanceEntry.startTime, performanceEntry.blockingDuration + 50);
        }
      }).observe({ type: "long-animation-frame" });
  } catch (error) {}
}
let previousFrame = null,
  frameCallbackPending = false;
function handleVideoFrame(nowAt, frameMetadata) {
  frameCallbackPending = false;
  if (!watching || document.visibilityState !== "visible" || !(recording || signsSince)) {
    previousFrame = null;
    return;
  }
  const frameAt = frameMetadata.captureTime || frameMetadata.mediaTime * 1000,
    presentedFrames = frameMetadata.presentedFrames;
  if (
    previousFrame &&
    previousFrame.s === cameraVideo.srcObject &&
    frameAt - previousFrame.t > 150 &&
    frameAt - previousFrame.t < 5000 &&
    presentedFrames - previousFrame.n <= 2 &&
    isRecorderRunning()
  ) {
    const gapMs = frameAt - previousFrame.t;
    previewGaps.push([Date.now() - gapMs, gapMs]);
    while (previewGaps.length && Date.now() - previewGaps[0][0] > 600e3) previewGaps.shift();
    if (IS_MULTIVISTA && Date.now() - frozenLoggedAt > 1000) {
      frozenLoggedAt = Date.now();
      log(`still image ${Math.round(gapMs)} ms · ${stepsBetween(nowAt - gapMs - 50, nowAt)}`);
    }
  }
  previousFrame = { t: frameAt, n: presentedFrames, s: cameraVideo.srcObject };
  watchFrames();
}
export function watchFrames() {
  if (!frameCallbackPending && cameraVideo.requestVideoFrameCallback) {
    frameCallbackPending = true;
    cameraVideo.requestVideoFrameCallback(handleVideoFrame);
  }
}
// the camera's frame counts (Chrome): every one it made, and those that reached the page
export function cameraFrameStats() {
  try {
    const activeTrack = cameraTrack(),
      trackStats = activeTrack && activeTrack.stats;
    return trackStats && trackStats.totalFrames != null
      ? { t: trackStats.totalFrames, e: trackStats.deliveredFrames }
      : null;
  } catch (error) {
    return null;
  }
}

// Summarize freezeStats: n is the gap count; ms is total extra frozen time; maxMs is the longest gap. arrivalGapMs
// is the longest gap overlapping one second before to three seconds after arrival, or null for continuation parts.
// n150 counts gaps of at least 150 ms; outsideArrival150Count excludes arrival gaps. gaps retains the ten largest
// as [seconds, milliseconds]; source is mp4, preview or none. longTaskCount and longTaskMaxMs cover tasks over 80
// ms; cameraFrames gives total and delivered counts; duration is seconds; recorderEvents holds [seconds, event]
// pairs. MP4 gaps exceed max(100 ms, three usual frame durations).
export async function measureFreeze(visit, videoBlob) {
  const endedAt = visit.ended || Date.now(),
    frameTiming = await mp4FrameTimes(videoBlob).catch(() => null);
  let freezeGaps = [],
    timingSource = "none",
    usualFrameMs = 1000 / (visit.fps || 30),
    durationSeconds = (endedAt - visit.started) / 1000,
    arrivalSeconds = null,
    startDelaySeconds = 0;
  if (frameTiming && frameTiming.real && frameTiming.t.length > 10) {
    timingSource = "mp4";
    const frameTimesSeconds = frameTiming.t,
      frameDurationsMs = [];
    for (let frameIndex = 1; frameIndex < frameTimesSeconds.length; frameIndex++)
      frameDurationsMs.push((frameTimesSeconds[frameIndex] - frameTimesSeconds[frameIndex - 1]) * 1000);
    usualFrameMs =
      frameDurationsMs.slice().sort((leftDurationMs, rightDurationMs) => leftDurationMs - rightDurationMs)[
        frameDurationsMs.length >> 1
      ] || usualFrameMs;
    const gapThresholdMs = Math.max(100, 3 * usualFrameMs);
    frameDurationsMs.forEach((frameDurationMs, frameIndex) => {
      if (frameDurationMs > gapThresholdMs) freezeGaps.push([frameTimesSeconds[frameIndex], frameDurationMs]);
    });
    // the file starts with the recorder's first frame, a moment after it was started
    const videoDurationSeconds = frameTimesSeconds[frameTimesSeconds.length - 1] + usualFrameMs / 1000;
    startDelaySeconds = Math.min(1.5, Math.max(0, durationSeconds - videoDurationSeconds));
    if (visit.arrivedAt) arrivalSeconds = (visit.arrivedAt - visit.started) / 1000 - startDelaySeconds;
    durationSeconds = videoDurationSeconds;
  } else {
    if (frameTiming && !frameTiming.real) log("▣ mp4 without timestamps: measuring with the live image");
    if (cameraVideo.requestVideoFrameCallback) {
      timingSource = "preview";
      freezeGaps = previewGaps
        .filter(([gapAt]) => gapAt >= visit.started && gapAt <= endedAt)
        .map(([gapAt, gapMs]) => [(gapAt - visit.started) / 1000, gapMs]);
    }
    if (visit.arrivedAt) arrivalSeconds = (visit.arrivedAt - visit.started) / 1000;
  }
  const overlapsArrival = ([gapSeconds, gapMs]) =>
    arrivalSeconds != null && gapSeconds + gapMs / 1000 >= arrivalSeconds - 1 && gapSeconds <= arrivalSeconds + 3;
  const recordedTasks = longTasks.filter(([taskAt]) => taskAt >= visit.started && taskAt <= endedAt);
  const recordedEvents = recorderEvents
    .filter(([eventAt]) => eventAt >= visit.started && eventAt <= endedAt)
    .slice(0, 8)
    .map(([eventAt, eventKind]) => [
      Math.round(Math.max(0, (eventAt - visit.started) / 1000 - startDelaySeconds) * 10) / 10,
      eventKind,
    ]);
  return {
    n: freezeGaps.length,
    ms: Math.round(freezeGaps.reduce((totalMs, [, gapMs]) => totalMs + gapMs - usualFrameMs, 0)),
    maxMs: Math.round(Math.max(0, ...freezeGaps.map((gap) => gap[1]))),
    arrivalGapMs:
      arrivalSeconds == null
        ? null
        : Math.round(Math.max(0, ...freezeGaps.filter(overlapsArrival).map((gap) => gap[1]))),
    n150: freezeGaps.filter((gap) => gap[1] >= 150).length,
    outsideArrival150Count: freezeGaps.filter((gap) => gap[1] >= 150 && !overlapsArrival(gap)).length,
    gaps: freezeGaps
      .slice()
      .sort((leftGap, rightGap) => rightGap[1] - leftGap[1])
      .slice(0, 10)
      .sort((leftGap, rightGap) => leftGap[0] - rightGap[0])
      .map(([gapSeconds, gapMs]) => [Math.round(gapSeconds * 100) / 100, Math.round(gapMs)]),
    source: timingSource,
    longTaskCount: recordedTasks.length,
    longTaskMaxMs: Math.round(Math.max(0, ...recordedTasks.map((taskEntry) => taskEntry[1]))),
    cameraFrames:
      visit.stats0 && visit.stats1
        ? { total: visit.stats1.t - visit.stats0.t, delivered: visit.stats1.e - visit.stats0.e }
        : null,
    duration: Math.round(durationSeconds * 10) / 10,
    recorderEvents: recordedEvents,
  };
}
export function freezeLogLine(freezeStats) {
  return (
    `▣ freeze ${freezeStats.n} ${freezeStats.n === 1 ? "gap" : "gaps"}` +
    (freezeStats.n ? ` · ${(freezeStats.ms / 1000).toFixed(1)} s (max ${freezeStats.maxMs} ms)` : "") +
    (freezeStats.arrivalGapMs != null ? ` · arrival ${freezeStats.arrivalGapMs} ms` : "") +
    ` · ${freezeStats.source} · ${freezeStats.duration} s · long tasks ${freezeStats.longTaskCount}${
      freezeStats.longTaskCount ? ` (max ${freezeStats.longTaskMaxMs} ms)` : ""
    }` +
    (freezeStats.cameraFrames
      ? ` · camera ${freezeStats.cameraFrames.total - freezeStats.cameraFrames.delivered} of ${
          freezeStats.cameraFrames.total
        } frames not delivered`
      : "") +
    (freezeStats.gaps.length
      ? " · at " + freezeStats.gaps.map(([gapSeconds, gapMs]) => `${gapSeconds.toFixed(1)} s ${gapMs} ms`).join(", ")
      : "") +
    (freezeStats.recorderEvents && freezeStats.recorderEvents.length
      ? " · recorders " +
        freezeStats.recorderEvents
          .map(([eventSeconds, eventKind]) => `${eventSeconds.toFixed(1)} s ${normalizeRecorderEvent(eventKind)}`)
          .join(", ")
      : "")
  );
}
