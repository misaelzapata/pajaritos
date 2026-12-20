// Microphone ownership and the muted recording stream for one watching run.
import { log } from "../core/log.js";
import { lastPersonFreeLookAt, personGuardEndsAt } from "../privacy/people-guard.js";
import { shouldMuteSound } from "./sound-mute.js";

let sound = null;
const MICROPHONE_UNAVAILABLE = "sound: the microphone is not allowed; recording without sound";

export async function startRecordingSound(enabled, onPermissionDenied) {
  stopRecordingSound();
  if (!enabled) return;
  const run = { startedAt: Date.now(), muted: null };
  sound = run;
  let requestingMicrophone = false;
  try {
    const context = (run.context = new (window.AudioContext || window.webkitAudioContext)());
    // Resume inside the Start tap, before waiting for microphone permission.
    const audioReady = context.resume();
    audioReady.catch(() => {});
    run.gain = context.createGain();
    run.gain.gain.value = 0;
    run.destination = context.createMediaStreamDestination();
    requestingMicrophone = true;
    const microphone = await navigator.mediaDevices.getUserMedia({ audio: true });
    requestingMicrophone = false;
    if (sound !== run) {
      microphone.getTracks().forEach((track) => track.stop());
      return;
    }
    run.microphone = microphone;
    context.createMediaStreamSource(microphone).connect(run.gain).connect(run.destination);
    await audioReady;
    if (sound !== run) return;
    const track = microphone.getAudioTracks()[0];
    if (track?.readyState !== "live") throw new Error(MICROPHONE_UNAVAILABLE);
    run.track = track;
    track.addEventListener("ended", () => {
      if (sound !== run) return;
      setSoundMuted(true);
      log(MICROPHONE_UNAVAILABLE);
    });
    setSoundMuted(true);
  } catch (error) {
    if (sound !== run) return;
    stopRecordingSound();
    log(MICROPHONE_UNAVAILABLE);
    if (requestingMicrophone && error.name === "NotAllowedError") onPermissionDenied();
  }
}

function setSoundMuted(muted) {
  if (sound.muted === muted) return;
  sound.gain.gain.value = muted ? 0 : 1;
  sound.muted = muted;
  log(muted ? "sound: muted (a person may be near)" : "sound: on");
}

export function hasRecordingMicrophone() {
  return sound?.track?.readyState === "live";
}

export function needsSoundPrivacyLook() {
  return sound?.track?.readyState === "live" && lastPersonFreeLookAt < sound.startedAt;
}

// A new camera picture requires a fresh whole-frame privacy check before sound can resume.
export function pauseRecordingSound() {
  if (!sound) return;
  sound.startedAt = Date.now();
  setSoundMuted(true);
  sound.recordingStream = null;
  sound.renewDestination = true;
}

export function resumeRecordingSound() {
  if (!sound) return;
  // A live microphone does not mean its audio context has recovered from an interruption.
  sound.startedAt = Date.now();
  if (sound.context.state !== "running") sound.context.resume().catch(() => {});
}

export function updateRecordingSound() {
  if (sound?.track?.readyState !== "live") return;
  setSoundMuted(
    shouldMuteSound({ nowAt: Date.now(), runStartedAt: sound.startedAt, lastPersonFreeLookAt, personGuardEndsAt }),
  );
}

// Multivista's live view uses the video-only camera stream.
export function streamForRecording(cameraStream, video = cameraStream?.getVideoTracks()[0]) {
  if (!cameraStream || !hasRecordingMicrophone() || sound.context.state !== "running") return cameraStream;
  if (sound.renewDestination) {
    try {
      const destination = sound.context.createMediaStreamDestination();
      sound.gain.disconnect(sound.destination);
      sound.destination.stream.getTracks().forEach((track) => track.stop());
      sound.gain.connect(destination);
      sound.destination = destination;
      sound.renewDestination = false;
    } catch (error) {
      stopRecordingSound();
      log("sound: could not rebuild audio output, recording video only");
      return cameraStream;
    }
  }
  const outputs = sound.destination.stream.getAudioTracks();
  if (outputs[0]?.readyState !== "live") return cameraStream;
  if (!sound.recordingStream || sound.video !== video) {
    sound.video = video;
    sound.recordingStream = new MediaStream([video, ...outputs]);
  }
  return sound.recordingStream;
}

export function stopRecordingSound() {
  if (!sound) return;
  const run = sound;
  sound = null;
  run.microphone?.getTracks().forEach((track) => track.stop());
  run.destination?.stream.getTracks().forEach((track) => track.stop());
  run.context?.close().catch(() => {});
}
