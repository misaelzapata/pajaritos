// Diagnostic logging and performance measurements.
import { IS_JOINING_DIRECTLY, IS_JOINING_LOCALLY, IS_MULTIVISTA } from "./env.js";
import { debugEnabled } from "./flags.js";
import { batteryTag } from "./device.js";
import { PAGE_VERSION } from "./version.js";
import { wireClockTime } from "../i18n/format.js";
import { deviceName, multivistaFetch, pairingToken } from "../protocol/multivista.js";
import { rotation } from "../camera/frame.js";
import { trackDelivery } from "../multivista/report.js";
import { speciesModelParameter } from "../species/species-model.js";
import { workerVersionParameter } from "../shell/update.js";
import { reportedCameraIssue, watching } from "../state/activity.js";
export function clockMs() {
  return Math.round(globalThis.performance?.now?.() ?? 0);
}

// Only short phase summaries. Use the next existing delivery to the same paired computer.
let queuedFor = "";
const phases = [];

function timingRecipient() {
  return IS_MULTIVISTA && !IS_JOINING_DIRECTLY && !IS_JOINING_LOCALLY && debugEnabled ? pairingToken() : "";
}

export function startupTiming(line) {
  const recipient = timingRecipient();
  if (recipient !== queuedFor) phases.length = 0;
  queuedFor = recipient;
  if (!recipient || typeof line !== "string" || !/^[a-zA-Z0-9 ,:().·-]{1,220}$/.test(line)) return;
  if (phases.length === 6) phases.shift();
  phases.push(line);
}

// The home engine reads a visit's start report to the end of its line. Queued summaries wait for the next line.
const START_REPORT = /^▶ video starts/;

function takeTimings() {
  if (!phases.length) return "";
  const suffix = queuedFor === timingRecipient() ? " · " + phases.join(" · ") : "";
  queuedFor = "";
  phases.length = 0;
  return suffix;
}

export function log(line, reason = watching ? reportedCameraIssue() : "", startingInMs) {
  if (!IS_MULTIVISTA) return;
  try {
    trackDelivery(
      multivistaFetch(
        "_diag?version=" +
          PAGE_VERSION +
          workerVersionParameter() +
          speciesModelParameter() +
          "&battery=" +
          batteryTag() +
          "&rotation=" +
          rotation +
          (Number.isInteger(startingInMs) && startingInMs >= 0 && startingInMs <= 60000
            ? "&startingInMs=" + startingInMs
            : "") +
          (reason ? "&cameraIssue=" + encodeURIComponent(reason) : "") +
          "&deviceName=" +
          encodeURIComponent(deviceName),
        {
          method: "POST",
          body: wireClockTime(Date.now()) + " " + line + (START_REPORT.test(line) ? "" : takeTimings()),
          keepalive: true,
        },
      ),
    );
  } catch (error) {}
}
