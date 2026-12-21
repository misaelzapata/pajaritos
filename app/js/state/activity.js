// Shared activity state and owner operations.
import { nextPartRecorder, prerollRecorders } from "../recording/recorder.js";
export let watching = false;
let onActivity;
export function observeActivity(listener) {
  onActivity = listener;
}
export let cameraIssue = "";
export function setCameraIssue(reason) {
  cameraIssue = reason;
}
// A failed recording must not pause detection or block live video.
export let recordingFailed = false;
export function setRecordingFailed(failed) {
  recordingFailed = failed;
}
export function reportedCameraIssue() {
  return cameraIssue || (recordingFailed ? "recorder" : "ok");
}
export let recording = false;
// When the last recording ended (Date.now()), for work that waits a while after one (photos/recheck-pacing.js).
export let recordingEndedAt = 0;
export function isRecorderRunning() {
  return recording || prerollRecorders.length > 0 || !!nextPartRecorder;
}
export let storingCount = 0;
// A stopped recording can still be using its detector for the last privacy checks.
let pendingFinderChange = null;
export function changeFinderWhenIdle(apply) {
  pendingFinderChange = apply;
  applyPendingFinderChange();
}
function applyPendingFinderChange() {
  if (recording || storingCount || !pendingFinderChange) return;
  const apply = pendingFinderChange;
  pendingFinderChange = null;
  apply();
}
export function beginStore() {
  return storingCount++;
}
export function endStore() {
  const previousCount = storingCount--;
  if (!storingCount && pendingFinderChange) queueMicrotask(applyPendingFinderChange);
  return previousCount;
}
// Work that has to give the phone back the moment a recording starts, such as the confirming finder's load (finder.js).
const recordingStartListeners = new Set();
export function onRecordingStart(listener) {
  recordingStartListeners.add(listener);
  return () => recordingStartListeners.delete(listener);
}
export function setRecording(value) {
  const changed = recording !== value;
  recording = value;
  if (changed) onActivity?.(value ? "recording-on" : "recording-off");
  if (changed && value) for (const listener of recordingStartListeners) listener();
  if (changed && !value) recordingEndedAt = Date.now();
  if (!recording && pendingFinderChange) queueMicrotask(applyPendingFinderChange);
  return recording;
}
export function setWatching(value) {
  const changed = watching !== value;
  watching = value;
  if (changed) onActivity?.(value ? "watch-on" : "watch-off");
  return watching;
}
