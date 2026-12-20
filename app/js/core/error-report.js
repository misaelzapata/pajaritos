// Screen and runtime failures share one bounded reporting path to the home computer.
import { IS_MULTIVISTA } from "./env.js";
import { debugEnabled } from "./flags.js";
import { log } from "./log.js";
import { errorReason, stackSummary } from "./error-reason.js";

const MAX_ERRORS_PER_MINUTE = 20;
let reports = 0;
let minuteStartedAt = 0;

export function logError(context, error) {
  if (!debugEnabled || !IS_MULTIVISTA) return;
  const now = Date.now();
  if (now - minuteStartedAt >= 60000 || now < minuteStartedAt) {
    minuteStartedAt = now;
    reports = 0;
  }
  if (reports >= MAX_ERRORS_PER_MINUTE) return;
  reports++;
  const stack = stackSummary(error);
  log(context + ": " + errorReason(error) + (stack ? " · " + stack : ""));
}
