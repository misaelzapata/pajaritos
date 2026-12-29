// Recorders that keep no data, and the way back to recordings that keep their video.
import { log } from "../core/log.js";
import { lookRunning } from "../detection/look-lock.js";
import { recording } from "../state/activity.js";
import { dropRecordingSound } from "./sound-stream.js";
import { showSoundRecordingFailed } from "./sound-setting.js";
import {
  isPrerollUsable,
  markVisitForDiscard,
  nextPartRecorder,
  outOfSpace,
  prepareNextPart,
  prerollRecorders,
  releaseNextPart,
  releasePrerolls,
  resetRecorders,
  splitVisit,
  visitRecorder,
} from "./recorder.js";

// Every recorder starts with a one-second timeslice, so a working one hands over data within about two seconds
// (Safari needs about 1.2 s for its first frames). Six seconds without a byte is a recorder that will keep nothing.
export const SILENT_RECORDER_MS = 6000;

// WebKit's writer starts only once both tracks have delivered a sample: a recorder whose sound track has ended
// before its first byte never writes.
export function isSilentRecorder(recorder, nowAt) {
  return (
    !!recorder &&
    recorder.state === "recording" &&
    !recorder.clip.closed &&
    !recorder.clip.bytes &&
    (nowAt - recorder.clip.started >= SILENT_RECORDER_MS || recorder.audioTrack?.readyState === "ended")
  );
}

function runningRecorders() {
  return [...prerollRecorders, nextPartRecorder, recording && visitRecorder].filter(
    (recorder) => recorder && recorder.state === "recording",
  );
}

// Sound is to blame when the failed recorder carried it and no other recorder with sound is writing. The run then
// records without sound: a video without sound is kept, a video waiting for sound is not.
function dropSoundIfToBlame(failedRecorder) {
  if (!failedRecorder?.audioTrack) return false;
  const soundWrites = runningRecorders().some(
    (recorder) => recorder !== failedRecorder && recorder.audioTrack && recorder.clip.bytes > 0,
  );
  if (soundWrites || !dropRecordingSound()) return false;
  showSoundRecordingFailed();
  return true;
}

// After a recording came back without its video. A storage failure does not implicate the recorder's tracks.
export function recoverRecorders(failedRecorder, result) {
  if (!result.startsWith("store ")) dropSoundIfToBlame(failedRecorder);
  resetRecorders();
}

// The visit goes on in a fresh recorder. The silent one is let go without a report: it holds no video to lose.
function continueVisitOnNewRecorder(silentRecorder) {
  releaseNextPart();
  prepareNextPart();
  if (!nextPartRecorder || !isPrerollUsable(nextPartRecorder) || outOfSpace) {
    releaseNextPart();
    return false;
  }
  markVisitForDiscard(silentRecorder.clip);
  splitVisit(false);
  return true;
}

// Runs on every watch tick. A look in progress owns the visit until it ends (see tick), so a silent visit recorder
// waits for it.
export function checkRecorders(nowAt) {
  const silentRecorder = runningRecorders().find(
    (recorder) => isSilentRecorder(recorder, nowAt) && !(recorder === visitRecorder && lookRunning),
  );
  if (!silentRecorder) return;
  const role =
    silentRecorder === visitRecorder ? "visit" : silentRecorder === nextPartRecorder ? "next part" : "standby";
  log(
    `recorder: no data in ${Math.round((nowAt - silentRecorder.clip.started) / 1000)} s · ${role} · video ${
      silentRecorder.videoTrack?.id || "-"
    } · audio ${silentRecorder.audioTrack ? `${silentRecorder.audioTrack.id} ${silentRecorder.audioTrack.readyState}` : "-"}`,
  );
  if (dropSoundIfToBlame(silentRecorder)) releasePrerolls();
  if (role === "visit") {
    const continued = continueVisitOnNewRecorder(silentRecorder);
    log(continued ? "recorder: the visit goes on in a new recorder" : "recorder: no new recorder for the visit");
  } else if (role === "next part") releaseNextPart();
  else releasePrerolls();
}
