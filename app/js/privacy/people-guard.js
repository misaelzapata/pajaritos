// People and pet checks that prevent recording.
import { $ } from "../core/dom.js";
import { IS_MULTIVISTA } from "../core/env.js";
export let blockersUntil = 0,
  blockers = [];
// guardEndsAt tracks the last blocking sighting deadline. nobodySeenTimes and lastNobodySeenAt record starts of
// clear full-frame looks; outsideMotionTimes records person-sized motion outside the zone; fullLookStartedAt
// records an active full-frame look. These times verify preroll privacy coverage.
export let guardEndsAt = 0,
  nobodySeenTimes = [],
  lastNobodySeenAt = 0,
  outsideMotionTimes = [],
  fullLookStartedAt = 0;
// Sound uses person-only times so pets never extend the silence or delay the first clear look.
export let personGuardEndsAt = 0,
  lastPersonFreeLookAt = 0;
// The temporary Multivista privacy override ends at guardOffUntil and applies only in IS_MULTIVISTA mode.
export let guardOffUntil = 0;
let trialBlockerAt = 0;

// Only a new clip after an independently clean whole-picture look. Never
// carry footage from the blocked interval into or out of the home trial.
export function cleanTrialRestart(nowAt, startedAt = nowAt) {
  return (
    IS_MULTIVISTA &&
    nowAt < guardOffUntil &&
    trialBlockerAt > 0 &&
    startedAt > trialBlockerAt &&
    lastNobodySeenAt > trialBlockerAt &&
    lastNobodySeenAt <= nowAt &&
    nobodySeenTimes.at(-1) === lastNobodySeenAt
  );
}
export { GUARDED_CLASSES } from "./guarded-sighting.js";
// The skipPets setting defaults on; people remain guarded independently of this pet setting.
export function isPetGuardOn() {
  return $("setting-skip-pets").checked;
}
// what stopped it: a person, or only a pet
export function isBlockerAPerson() {
  return blockers.some((blocker) => blocker.name === "person");
}
export function isGuardActive() {
  return Date.now() < blockersUntil && !(IS_MULTIVISTA && Date.now() < guardOffUntil);
}

export function addBlocker(item) {
  return blockers.push(item);
}
export function noteBlockersUntil(value) {
  return (blockersUntil = value);
}
export function noteFullLookStartedAt(value) {
  return (fullLookStartedAt = value);
}
export function noteGuardEndsAt(isPerson = false) {
  const nowAt = Date.now();
  trialBlockerAt = IS_MULTIVISTA && nowAt < guardOffUntil ? nowAt : 0;
  guardEndsAt = nowAt + 2500;
  if (isPerson) personGuardEndsAt = guardEndsAt;
  return guardEndsAt;
}
export function notePersonFreeLookAt(value) {
  lastPersonFreeLookAt = value;
}
export function noteLastNobodySeenAt(value) {
  return (lastNobodySeenAt = value);
}
export function noteMotionOutsideZone(item) {
  return outsideMotionTimes.push(item);
}
export function noteNobodySeenAt(item) {
  return nobodySeenTimes.push(item);
}
export function replaceBlockers() {
  return (blockers = blockers.filter((blocker) => Date.now() - blocker.t < 1500));
}
export function resetBlockers() {
  return (blockers = []);
}
export function setGuardOffUntil(value) {
  if (value !== guardOffUntil) trialBlockerAt = 0;
  return (guardOffUntil = value);
}
export function trimNobodySeenTimes(value) {
  return (nobodySeenTimes = value);
}
export function trimOutsideMotionTimes(value) {
  return (outsideMotionTimes = value);
}
