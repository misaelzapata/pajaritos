// Checks that decide when a visit ends.
import { IS_MULTIVISTA } from "../core/env.js";
import { sleep } from "../core/timing.js";
import { log } from "../core/log.js";
import { showStatus } from "../ui/status.js";
import { recording } from "../state/activity.js";
import { isCameraRunning } from "../camera/camera.js";
import { frameHeight, frameWidth } from "../camera/frame.js";
import { finder, lookMs } from "../finder/finder.js";
import { guardOffUntil, isBlockerAPerson } from "../privacy/people-guard.js";
import {
  beginEndCheckLook,
  endLook,
  lookRunning,
  noteLookStartedAt,
  noteLookStartedByMotion,
} from "../detection/look-lock.js";

import { detectIn } from "../detection/detect.js";
import { discardVisit } from "./recorder.js";
import { beginPrivacyLook } from "./privacy-review.js";
export let endChecksWaiting = 0;
// checkAtEnd is an optional final privacy look, disabled by default. Periodic full-frame checks can miss a person
// or pet entering just before a visit ends. Before saving, inspect the final picture and discard it for a person or
// an enabled pet guard. A required check that cannot complete discards the recording before saving can proceed.
// Watching continues after this look. The temporary Multivista privacy override skips it, like the other guard
// checks.
export async function checkPrivacyAtEnd(visit) {
  if (IS_MULTIVISTA && Date.now() < guardOffUntil) return;
  const startedAt = Date.now(),
    timeoutMs = Math.min(5000, Math.max(1200, 3 * lookMs)),
    review = beginPrivacyLook([visit]),
    trialActive = () => IS_MULTIVISTA && Date.now() < guardOffUntil;
  let reviewed = false;
  const finishReview = (verified, blocked = false) => {
    if (reviewed) return;
    reviewed = true;
    review.finish({ verified, blocked });
  };
  const cannotVerify = () => {
    if (trialActive()) finishReview(true);
    else {
      finishReview(false);
      log(`end check: not verified in ${Date.now() - startedAt} ms, the video is not kept`);
    }
  };
  // the finder is free at once when the loop ended the visit; when something else did (a setting, the camera), after
  // the look running then (the loop waits meanwhile: endChecksWaiting)
  endChecksWaiting++;
  try {
    while (lookRunning || !finder || !isCameraRunning()) {
      if (trialActive()) {
        finishReview(true);
        return;
      }
      if (Date.now() - startedAt >= timeoutMs) {
        cannotVerify();
        return;
      }
      await sleep(30);
    }
  } catch (error) {
    cannotVerify();
    return;
  } finally {
    endChecksWaiting--;
  }
  beginEndCheckLook();
  noteLookStartedAt(Date.now());
  noteLookStartedByMotion(false);
  const outcome = {};
  const lookPromise = Promise.resolve()
    .then(() => detectIn({ x: 0, y: 0, w: frameWidth(), h: frameHeight() }, false, false, outcome))
    .then(() => {
      const elapsedMs = Date.now() - startedAt;
      if (trialActive()) {
        finishReview(true);
        return;
      }
      if (outcome.blocked === true) {
        finishReview(false, true);
        log(`end check: ${isBlockerAPerson() ? "person" : "pet"}, the video is not kept · ${elapsedMs} ms`);
        // The next part of a long visit started before the cut, so it contains the blocker too.
        if (recording) discardVisit();
        else
          showStatus(
            isBlockerAPerson() ? "status.aPersonShowedUpThatVideoWasnTSaved" : "status.aPetShowedUpThatVideoWasnTSaved",
          );
      } else if (outcome.completed !== true || elapsedMs >= timeoutMs) cannotVerify();
      else if (!reviewed) {
        finishReview(true);
        log(`end check: nobody · ${elapsedMs} ms`);
      }
    })
    .catch(cannotVerify)
    .finally(() => {
      // A save deadline never releases inference ownership while the finder is still running.
      endLook();
    });
  let timeout;
  try {
    await Promise.race([
      lookPromise,
      new Promise((resolve) => {
        timeout = setTimeout(
          () => {
            cannotVerify();
            resolve();
          },
          Math.max(0, timeoutMs - (Date.now() - startedAt)),
        );
      }),
    ]);
  } finally {
    clearTimeout(timeout);
  }
}
