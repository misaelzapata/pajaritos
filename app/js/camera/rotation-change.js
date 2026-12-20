// When the picture's rotation last changed. Most turns iOS makes are brief flips that turn back within one to three
// seconds; every change makes new standby recorders and new frame shapes, so for a short while after one the standbys
// stay off and a flip and its return cost one release, not two rounds of new encoders.
export const ROTATION_SETTLE_MS = 3000;
let rotationChangedAt = -Infinity;

export function noteRotationChange(nowAt = Date.now()) {
  rotationChangedAt = nowAt;
}

export function isRotationSettling(nowAt = Date.now()) {
  return nowAt - rotationChangedAt < ROTATION_SETTLE_MS;
}

export function forgetRotationChange() {
  rotationChangedAt = -Infinity;
}
