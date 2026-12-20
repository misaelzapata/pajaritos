// Decode exactly the scanner's aiming square in the camera's original pixels.
import { readQrCode } from "../ui/qr-reader.js";

export function qrScanRegion(video, target) {
  const width = video.videoWidth;
  const height = video.videoHeight;
  const view = video.getBoundingClientRect();
  const aim = target.getBoundingClientRect();
  if (!width || !height || !view.width || !view.height || !aim.width || !aim.height) return null;
  const scale = Math.max(view.width / width, view.height / height);
  const size = Math.min(width, height, Math.round(Math.min(aim.width, aim.height) / scale));
  return { x: Math.floor((width - size) / 2), y: Math.floor((height - size) / 2), size };
}

export async function createQrReader() {
  let detector = null;
  try {
    const Detector = window.BarcodeDetector;
    if (Detector && (await Detector.getSupportedFormats()).includes("qr_code"))
      detector = new Detector({ formats: ["qr_code"] });
  } catch (error) {}
  let closed = false;
  const canvas = document.createElement("canvas");
  const context = canvas.getContext("2d", { willReadFrequently: true });
  return {
    async read(video, target) {
      if (closed || video.readyState < 2) return null;
      const region = qrScanRegion(video, target);
      if (!region) return null;
      if (canvas.width !== region.size) canvas.width = canvas.height = region.size;
      try {
        context.drawImage(video, region.x, region.y, region.size, region.size, 0, 0, region.size, region.size);
      } catch (error) {
        if (error.name === "InvalidStateError") return null;
        throw error;
      }
      if (detector) {
        try {
          return (await detector.detect(canvas))[0]?.rawValue ?? null;
        } catch (error) {
          if (closed) return null;
          detector = null;
        }
      }
      return readQrCode(context.getImageData(0, 0, region.size, region.size));
    },
    close() {
      closed = true;
      canvas.width = canvas.height = 0;
    },
  };
}
