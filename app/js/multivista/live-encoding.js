// The size, frame rate and bit rate of the live picture sent to a viewer.
// They bound only the encoder of a live viewer's sender: the camera, the looks and the recordings keep their own size
// and rate. A debug tuning (state/tuning.js) may replace the single viewer's height and frame rate.
import { tunedNumber } from "../state/tuning.js";

// One phone shown alone: about 720p at 15 frames a second. One tile among several phones: 360p at 10.
const SINGLE = { heightPx: 720, frameRate: 15, bitrate: 1500000 };
const SPLIT = { heightPx: 360, frameRate: 10, bitrate: 500000 };

// The single viewer's numbers in effect, keyed as state/tuning-numbers.js names them.
export function liveNumbers() {
  return {
    liveHeightPx: tunedNumber("liveHeightPx") ?? SINGLE.heightPx,
    liveFrameRate: tunedNumber("liveFrameRate") ?? SINGLE.frameRate,
  };
}

// H.264 takes only even sizes: at an odd width or height the phone's browser leaves its hardware encoder for a
// software one, which costs far more battery (a 1920x1080 camera at 480 gives 853x480). The scale for `heightPx` is
// lowered, 2 px at a time, until both sides divided by it are even whole numbers however the browser rounds them.
function evenScale(sidePx, longPx, heightPx) {
  if (heightPx >= sidePx) return 1;
  const isEvenSide = (px) => Math.trunc(px) === Math.round(px) && Math.trunc(px) % 2 === 0;
  for (let height = heightPx - (heightPx % 2); height >= 2; height -= 2) {
    const scale = sidePx / height;
    if (isEvenSide(sidePx / scale) && isEvenSide(longPx / scale)) return scale;
  }
  return sidePx / heightPx;
}

// The encoding limits for a viewer's sender. `isSplit`: a tile among several phones, which keeps its smaller preset and
// never goes above the single viewer's numbers. `sidePx` and `longPx`: the camera track's short and long sides; the
// picture is only ever scaled down from them. The bit rate follows the pixels a second asked for, from its preset's, so
// a smaller or slower picture is not given the bits of the larger one; untuned, every preset keeps its own.
export function liveEncoding(isSplit, sidePx, longPx, { liveHeightPx, liveFrameRate } = liveNumbers()) {
  const preset = isSplit ? SPLIT : SINGLE;
  const heightPx = isSplit ? Math.min(SPLIT.heightPx, liveHeightPx) : liveHeightPx;
  const frameRate = isSplit ? Math.min(SPLIT.frameRate, liveFrameRate) : liveFrameRate;
  const pixelShare = (heightPx / preset.heightPx) ** 2 * (frameRate / preset.frameRate);
  return {
    maxBitrate: Math.round(preset.bitrate * pixelShare),
    maxFramerate: frameRate,
    scaleResolutionDownBy: evenScale(sidePx, longPx, heightPx),
  };
}
