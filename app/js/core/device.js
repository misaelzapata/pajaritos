// Device names and device identity settings.
export let battery = null;
// Battery information is optional because browser support varies.
export function initBattery() {
  if (navigator.getBattery)
    navigator
      .getBattery()
      .then((batteryState) => {
        battery = batteryState;
      })
      .catch(() => {});
}
export function batteryTag() {
  return battery ? Math.round(battery.level * 100) + (battery.charging ? "c" : "") : "na";
}

export let USER_AGENT, IS_IOS;
export function initDevicePlatform() {
  USER_AGENT = navigator.userAgent;
  IS_IOS = /iPhone|iPad|iPod/.test(USER_AGENT) || (/Macintosh/.test(USER_AGENT) && navigator.maxTouchPoints > 1);
}
export let IS_MOBILE;
export function initMobilePlatform() {
  IS_MOBILE = IS_IOS || /Android/i.test(USER_AGENT);
}
export function recordingMimeType(withSound = false) {
  if (!window.MediaRecorder) return null;
  const aacMp4 = "video/mp4;codecs=avc1.420034,mp4a.40.2";
  if (withSound && MediaRecorder.isTypeSupported?.(aacMp4)) return aacMp4;
  return (
    ["video/mp4", "video/webm;codecs=vp8", "video/webm"].find(
      (mimeType) => MediaRecorder.isTypeSupported && MediaRecorder.isTypeSupported(mimeType),
    ) || ""
  );
}
