// Bird tracking across detection frames.
export let lastSeenAt = 0;
export let birdPresent = false,
  weakHits = 0,
  lastBox = null,
  lastBoxUntil = 0,
  lookRegion = null;
export let nearMissBox = null,
  nearMissUntil = 0;
// Start time of motion or bird-like evidence for the pending bird decision.
export let signsSince = 0;

export function keepBox(value) {
  return (lastBox = value);
}
export function keepNearMiss(value) {
  return (nearMissBox = value);
}
export function noteBirdPresence(value) {
  return (birdPresent = value);
}
export function noteBoxExpiry(value) {
  return (lastBoxUntil = value);
}
export function noteLastSeenAt() {
  return (lastSeenAt = Date.now());
}
export function noteNearMissExpiry() {
  return (nearMissUntil = Date.now() + 1500);
}
export function noteSign(value) {
  return (signsSince = value);
}
export function replaceWeakHits(value) {
  return (weakHits = value);
}
export function resetBox() {
  return (lastBox = null);
}
export function resetLookRegion() {
  return (lookRegion = null);
}
export function resetSigns() {
  return (signsSince = 0);
}
export function resetWeakHits() {
  return (weakHits = 0);
}
export function setLookRegion(value) {
  return (lookRegion = value);
}
