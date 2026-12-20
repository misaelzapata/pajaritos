// The video bitrate of a visit, from the camera picture's size and frame rate.
// Below about 3 Mb/s a Full HD encoder spends its bits on the moving bird's outline and smooths the fine texture of
// its feathers away; 8 Mb/s keeps it. Other sizes get the same bits per pixel, so a smaller picture keeps the same
// detail, with a floor where the encoder's fixed costs (key frames, headers) would take a large share. Above 40 fps
// there are twice the frames, each closer to the one before, so the rate is 1.4 times higher rather than twice. The
// ceiling, twice Full HD's rate, keeps 4K above Full HD and a minute of it at 120 MB.
export const FULL_HD_PIXELS = 1920 * 1080,
  FULL_HD_BITS_PER_SECOND = 8e6,
  MIN_BITS_PER_SECOND = 2e6,
  MAX_BITS_PER_SECOND = 16e6,
  FAST_FPS = 40,
  FAST_FACTOR = 1.4;
export function videoBitsPerSecond(width, height, fps) {
  const wanted = ((FULL_HD_BITS_PER_SECOND * width * height) / FULL_HD_PIXELS) * (fps > FAST_FPS ? FAST_FACTOR : 1);
  return Math.round(Math.min(MAX_BITS_PER_SECOND, Math.max(MIN_BITS_PER_SECOND, wanted)));
}
// The bytes one minute of video takes at a rate: what a visit costs on the device and on the home computer.
export function bytesPerMinute(bitsPerSecond) {
  return (bitsPerSecond / 8) * 60;
}
