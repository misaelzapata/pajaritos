// Cut only after the next encoder has had time to capture the same camera frames.
import { PART_BYTES, PART_SECONDS, maxPartSeconds } from "../state/settings.js";
import {
  finishVisit,
  nextPartRecorder,
  prepareNextPart,
  releaseNextPart,
  splitVisit,
  visitRecorder,
} from "./recorder.js";

const WARMUP_MS = 2000;
let retryAt = 0;

// The watch loop decides departure and finishes any pending look first. A busy finder can miss the
// entire warm-up window. Keep the current recorder running in that case, even past the requested cut.
export function continueRecording(elapsedSeconds, birdPresent) {
  const limit = maxPartSeconds(),
    bytes = visitRecorder.clip.bytes,
    now = Date.now();
  if (elapsedSeconds < limit - WARMUP_MS / 1000 && bytes <= PART_BYTES * 0.97) {
    if (nextPartRecorder !== null) releaseNextPart();
    return;
  }
  const atCapacity = bytes > PART_BYTES || elapsedSeconds >= PART_SECONDS;
  if (nextPartRecorder && nextPartRecorder.state !== "recording") releaseNextPart();
  if (!nextPartRecorder) {
    if (atCapacity) return finishVisit();
    if (nextPartRecorder === null || now >= retryAt) {
      prepareNextPart();
      retryAt = now + WARMUP_MS;
    }
    return;
  }
  // Leave a departing bird's tail on this clip. The memory cap still applies to every recording.
  if (!atCapacity && (!birdPresent || elapsedSeconds < limit || now - nextPartRecorder.clip.started < 1500)) return;
  splitVisit(limit !== PART_SECONDS);
}
