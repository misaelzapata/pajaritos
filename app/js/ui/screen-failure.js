// Keep the previous tab usable and give the person a way to dismiss a failed screen.
import { debugEnabled } from "../core/flags.js";
import { errorReason } from "../core/error-reason.js";
import { logError } from "../core/error-report.js";
import { has, msg } from "../i18n/i18n.js";
import { hideToast, showToast } from "./status.js";

export function screenFailureMessage(screen, error) {
  if (!debugEnabled) return msg("status.couldNotOpenScreen");
  logError("screen " + screen + " could not open", error);
  // A tab from the preceding release can still supply the old dictionary during an update.
  if (!has("status.couldNotOpenScreenBecause")) return msg("status.couldNotOpenScreen");
  return msg("status.couldNotOpenScreenBecause", { reason: errorReason(error) });
}

export function reportScreenFailure(screen, error) {
  showToast(screenFailureMessage(screen, error), "watch.close", hideToast);
}
