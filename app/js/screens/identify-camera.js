// Taking the photo to identify: the phone's own camera, or on a computer a preview of the webcam with a shutter.
import { $ } from "../core/dom.js";
import { IS_MOBILE } from "../core/device.js";
import {
  cameraErrorMessage,
  cameraStream,
  isCameraRunning,
  renderCameraOptions,
  requestCameraStream,
} from "../camera/camera.js";
import { updateIfIdle } from "../shell/update.js";

let previewStream = null,
  ownsPreviewStream = false,
  previewRequest = 0;

export function closeIdentifyCamera() {
  // Leaving Photo also cancels a permission prompt that has not yet produced a stream.
  previewRequest++;
  const wasVisible = !$("identify-camera").hidden;
  $("identify-shoot").disabled = false;
  $("identify-shutter").disabled = true;
  $("identify-camera").hidden = true;
  $("identify-preview").srcObject = null;
  if (ownsPreviewStream && previewStream) previewStream.getTracks().forEach((previewTrack) => previewTrack.stop());
  previewStream = null;
  ownsPreviewStream = false;
  if (wasVisible) updateIfIdle();
}

// onPhoto(canvas) gets the picture the shutter took; onError(messageId, values) says why the webcam did not open.
export function initIdentifyCamera(onPhoto, onError) {
  $("identify-choose").onclick = () => {
    closeIdentifyCamera();
    $("identify-file").click();
  };
  document.addEventListener("visibilitychange", () => {
    if (document.hidden && $("identify-shoot").disabled) closeIdentifyCamera();
  });
  window.addEventListener("pagehide", closeIdentifyCamera);
  $("identify-shoot").onclick = async () => {
    // Mobile photo capture opens the system camera.
    if (IS_MOBILE) {
      $("identify-camera-file").click();
      return;
    }
    if ($("identify-shoot").disabled) return;
    const request = ++previewRequest;
    $("identify-shoot").disabled = true;
    $("identify-shutter").disabled = true;
    // Desktop capture borrows Watch's active stream, or owns a temporary preview.
    try {
      if (isCameraRunning()) {
        previewStream = cameraStream;
        ownsPreviewStream = false;
      } else {
        const stream = await requestCameraStream();
        if (request !== previewRequest) {
          stream.getTracks().forEach((track) => track.stop());
          return;
        }
        previewStream = stream;
        ownsPreviewStream = true;
        stream.getVideoTracks().forEach((track) =>
          track.addEventListener(
            "ended",
            () => {
              if (request === previewRequest) closeIdentifyCamera();
            },
            { once: true },
          ),
        );
        renderCameraOptions();
      }
      $("identify-preview").srcObject = previewStream;
      $("identify-camera").hidden = false;
      await $("identify-preview").play();
      if (request === previewRequest) $("identify-shutter").disabled = false;
    } catch (cameraError) {
      if (request !== previewRequest) return;
      closeIdentifyCamera();
      onError("photo.youCanAlsoUsePickPhoto", { e: cameraErrorMessage(cameraError) });
    }
  };
  $("identify-cancel").onclick = closeIdentifyCamera;
  $("identify-shutter").onclick = () => {
    if (!previewStream || $("identify-shutter").disabled) return;
    const previewElement = $("identify-preview"),
      captureCanvas = document.createElement("canvas");
    captureCanvas.width = previewElement.videoWidth || 1280;
    captureCanvas.height = previewElement.videoHeight || 720;
    captureCanvas.getContext("2d").drawImage(previewElement, 0, 0, captureCanvas.width, captureCanvas.height);
    closeIdentifyCamera();
    onPhoto(captureCanvas);
  };
}
