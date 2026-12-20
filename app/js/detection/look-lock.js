// Look ownership and detection locking.
export let lookRunning = false,
  lastLookAt = 0;
export let modelCallsThisTick = 0;

// Record whether motion started the current look and when it began.
export let lookStartedByMotion = false,
  lookStartedAt = 0;
export function beginEndCheckLook() {
  return (lookRunning = true);
}
export function beginLoopLook() {
  return (lookRunning = true);
}
export function countModelCall() {
  return modelCallsThisTick++;
}
export function endLook() {
  return (lookRunning = false);
}
export function noteLastLookAt(value) {
  return (lastLookAt = value);
}
export function noteLookStartedAt(value) {
  return (lookStartedAt = value);
}
export function noteLookStartedByMotion(value) {
  return (lookStartedByMotion = value);
}
export function replaceModelCallCount() {
  return (modelCallsThisTick = 0);
}
