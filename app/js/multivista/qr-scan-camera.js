// A QR-only camera capture; the watching camera and its settings are never changed here.
export function stopQrCamera(stream) {
  stream?.getTracks().forEach((track) => track.stop());
}

export async function openQrCamera(video, signal, onLateGrant) {
  if (signal.aborted) return null;
  let stream = null;
  const request = navigator.mediaDevices.getUserMedia({
    audio: false,
    video: {
      facingMode: { ideal: "environment" },
      width: { ideal: 1920 },
      height: { ideal: 1080 },
      resizeMode: { ideal: "none" },
    },
  });
  // Permission prompts cannot be cancelled. Release a late grant after the view has already closed.
  const granted = request.then((capture) => {
    stream = capture;
    if (signal.aborted) {
      stopQrCamera(capture);
      Promise.resolve(onLateGrant?.()).catch(() => {});
    }
    return signal.aborted ? null : capture;
  });
  let cancelOpening;
  const cancelled = new Promise((resolve) => {
    cancelOpening = () => {
      stopQrCamera(stream);
      resolve(null);
    };
    signal.addEventListener("abort", cancelOpening, { once: true });
  });
  try {
    const capture = await Promise.race([granted, cancelled]);
    if (!capture || signal.aborted) return null;
    const track = capture.getVideoTracks()[0];
    let capabilities = {};
    try {
      capabilities = track.getCapabilities?.() || {};
    } catch (error) {}
    const settings = [];
    if (capabilities.focusMode?.includes("continuous")) settings.push({ focusMode: "continuous" });
    if (capabilities.zoom) settings.push({ zoom: Math.max(capabilities.zoom.min, Math.min(1, capabilities.zoom.max)) });
    // Optional controls vary by camera. A refusal must not prevent scanning.
    if (settings.length) await track.applyConstraints({ advanced: settings }).catch(() => {});
    if (signal.aborted) return null;
    video.srcObject = capture;
    await Promise.race([video.play(), cancelled]);
    return signal.aborted ? null : capture;
  } catch (error) {
    stopQrCamera(stream);
    throw error;
  } finally {
    signal.removeEventListener("abort", cancelOpening);
  }
}
