// Device capability checks and their display.
import { $, RUNTIME_DOM_NAMES } from "../core/dom.js";
import { recordingMimeType } from "../core/device.js";
import { log } from "../core/log.js";
import japanese from "../../locales/ja-display.js";
import * as messages from "../i18n/i18n.js";
import { showText } from "../i18n/text-bindings.js";
import { finderName } from "../i18n/finder-text.js";
import * as format from "../i18n/format.js";
import {
  cameraConstraints,
  cameraErrorMessage,
  cameraStream,
  checkCameraCapabilities,
  isCameraRunning,
  maxFrameRate,
} from "../camera/camera.js";

import { regionalModelError, loadSpeciesModel, speciesModel } from "../species/species-model.js";
import { listCountry } from "../species/regions.js";
import { countryMessage } from "../country/names.js";
import { currentCountry } from "../country/selection.js";
import { measureFinder, testSelectedFinder } from "./finder-check.js";
import { recording, watching } from "../state/activity.js";
import { updateIfIdle } from "../shell/update.js";
import { FULL_HD_BITS_PER_SECOND, bytesPerMinute } from "../recording/bitrate.js";
// The room for videos: an hour of visits is comfortable, under a quarter of an hour fills up within a busy day.
const ROOMY_MINUTES = 60,
  TIGHT_MINUTES = 15;
// An open page can still supply older translation modules when it first loads Settings after an update.
function timingValue(ms) {
  return format.timingValue?.(ms) ?? Math.round(ms);
}
export let deviceTestRunning = false;
function setTesting(value) {
  deviceTestRunning = value;
  $("finder-device").disabled = value;
  $("device-test-start").disabled = value;
  $("finder-list").setAttribute("aria-busy", String(value));
}
async function testFinder() {
  if (deviceTestRunning) return;
  setTesting(true);
  try {
    await testSelectedFinder();
  } finally {
    setTesting(false);
    updateIfIdle();
  }
}
async function testDevice() {
  if (deviceTestRunning) return;
  if (watching || recording) {
    $("device-test-verdict").hidden = false;
    showText($("device-test-verdict"), "settings.finderBusy");
    return;
  }
  setTesting(true);
  try {
    await testDeviceOnce();
  } catch (caughtError) {
    const failureItem = document.createElement("li");
    failureItem.className = "is-failed";
    showText(failureItem, "settings.theTestStopped", {
      e: messages.technicalDetail?.(caughtError) ?? caughtError?.message ?? caughtError,
    });
    $("device-test-results").appendChild(failureItem);
  } finally {
    // Restores the capability-check button even if a check fails.
    setTesting(false);
    showText(RUNTIME_DOM_NAMES.deviceTestStart, "settings.testAgain");
    updateIfIdle();
  }
}
async function testDeviceOnce() {
  const { msg } = messages;
  const resultsList = $("device-test-results"),
    verdictElement = $("device-test-verdict");
  const appendResult = (className, text, values) => {
    const resultItem = document.createElement("li");
    resultItem.className = className;
    showText(resultItem, text, values);
    resultsList.appendChild(resultItem);
    return resultItem;
  };
  resultsList.innerHTML = "";
  resultsList.hidden = false;
  verdictElement.hidden = true;
  $("device-test-start").disabled = true;
  showText(RUNTIME_DOM_NAMES.deviceTestStart, "settings.testing");
  const testResults = {};
  // 1. camera
  let testStream = null;
  try {
    const cameraCount = (await navigator.mediaDevices.enumerateDevices()).filter(
      (cameraDevice) => cameraDevice.kind === "videoinput",
    ).length;
    testResults.camera = cameraCount > 0;
    let cameraDetails = "";
    // what the camera gives: opened for a moment if it isn't on
    if (cameraCount) {
      let testCameraTrack = isCameraRunning() ? cameraStream.getVideoTracks()[0] : null,
        cameraOpenError = null;
      if (!testCameraTrack) {
        try {
          testStream = await navigator.mediaDevices.getUserMedia({ video: cameraConstraints(), audio: false });
          testCameraTrack = testStream.getVideoTracks()[0];
        } catch (caughtError) {
          cameraOpenError = caughtError;
        }
      }
      // listed but it can't be opened (permission denied, busy): it can't observe
      if (!testCameraTrack) {
        testResults.camera = false;
        cameraDetails = cameraOpenError;
      }
      if (testCameraTrack) {
        checkCameraCapabilities(testCameraTrack);
        const trackSettings = testCameraTrack.getSettings();
        testResults.resolution = `${trackSettings.width}x${trackSettings.height}`;
        testResults.maxFps = maxFrameRate;
        cameraDetails = msg("deviceTest.cameraResolution", {
          width: trackSettings.width,
          height: trackSettings.height,
          rate: maxFrameRate
            ? msg("deviceTest.cameraRate", {
                fps: maxFrameRate,
                slow: maxFrameRate >= 50 ? msg("deviceTest.slowMotionAvailable") : "",
              })
            : "",
        });
      }
    }
    if (testResults.camera === false && cameraCount)
      appendResult("is-failed", "settings.cameraCouldnTOpenIt", { e: cameraErrorMessage(cameraDetails) });
    else
      appendResult(
        cameraCount ? "is-ok" : "is-failed",
        cameraCount ? "deviceTest.cameraAvailable" : "settings.cameraNoneFound",
        {
          count: cameraCount > 1 ? msg("deviceTest.cameraCount", { n: cameraCount }) : "",
          details: cameraDetails,
        },
      );
  } catch (caughtError) {
    testResults.camera = false;
    appendResult("is-failed", "settings.cameraThisBrowserWonTAllowIt");
  } finally {
    if (testStream) testStream.getTracks().forEach((testTrack) => testTrack.stop());
  }
  const mimeType = recordingMimeType();
  // 2. recording
  testResults.recording = mimeType !== null;
  appendResult(
    mimeType === null ? "is-failed" : "is-ok",
    mimeType === null
      ? "settings.recordVideoThisBrowserCanT"
      : mimeType.includes("mp4") || mimeType === ""
        ? "settings.recordVideoYesMp4"
        : "settings.recordVideoYesWebm",
  );
  // 3. the bird finder, timed
  const finderResult = appendResult("is-pending", "settings.birdFinderGettingReady");
  const measured = await measureFinder().catch(() => null);
  if (!measured) {
    finderResult.className = "is-failed";
    showText(finderResult, "settings.birdFinderCouldnTGetReady");
    testResults.finderId = false;
  } else {
    const { ms: finderTestMs, target: finder } = measured;
    const hasGpuBackend = finder.inWorker
      ? finder.backend === "webgl"
      : !!window.tf && /webgl|webgpu/.test(tf.getBackend());
    testResults.finderId = finder.id || "basic";
    testResults.finderMs = finderTestMs;
    testResults.gpu = hasGpuBackend;
    testResults.finderName = finder.name || "Rápido";
    // a downloaded finder: slower per look, but it finds many more birds
    if (finder.inputSize) {
      finderResult.className = finderTestMs < 500 ? "is-ok" : finderTestMs < 1500 ? "confidence-medium" : "is-failed";
      showText(finderResult, "settings.birdFinderPerLook", {
        b: finderName(finder.id || "basic"),
        ms: (code) => format.formatMs(finderTestMs, code),
      });
    } else {
      finderResult.className =
        finderTestMs < 150 && hasGpuBackend ? "is-ok" : finderTestMs < 500 ? "confidence-medium" : "is-failed";
      showText(
        finderResult,
        hasGpuBackend ? "settings.birdFinderMsPerLook" : "settings.birdFinderMsPerLookWithoutTheGraphicsChip",
        { n: timingValue(finderTestMs) },
      );
    }
  }
  // 4. species, timed
  const country = countryMessage(listCountry(currentCountry));
  if ($("setting-name-species").checked) {
    const speciesResult = appendResult("is-pending", "settings.namingSpeciesGettingReady");
    if (!speciesModel) await loadSpeciesModel().catch(() => {});
    if (!speciesModel) {
      speciesResult.className = "confidence-medium";
      showText(speciesResult, "settings.namingSpeciesCouldnTGetReadyItStillRecords");
    } else {
      await speciesModel.probs();
      const classificationStartedAt = performance.now();
      for (let classificationIndex = 0; classificationIndex < 3; classificationIndex++) await speciesModel.probs();
      const classificationMs = (performance.now() - classificationStartedAt) / 3;
      testResults.speciesMs = Math.round(classificationMs);
      testResults.model = speciesModel.name;
      speciesResult.className =
        classificationMs < 400 ? "is-ok" : classificationMs < 1500 ? "confidence-medium" : "is-failed";
      showText(
        speciesResult,
        speciesModel.kind === "tflite" ? "settings.namingSpeciesMsPerBirdKnowsBirdsOfThe" : "settings.namingLocalBirds",
        { n: timingValue(classificationMs), country },
      );
    }
    if (regionalModelError) {
      testResults.regionalModelError = regionalModelError;
      appendResult("confidence-medium", "settings.regionalListUnavailable", { country });
    }
  }
  // 5. memory and room (where the browser tells)
  if (navigator.deviceMemory) {
    const memory = navigator.deviceMemory;
    testResults.memory = memory;
    const room = memory >= 3 ? japanese.roomy : memory >= 2 ? japanese.limited : japanese.tight;
    appendResult(
      navigator.deviceMemory >= 3 ? "is-ok" : navigator.deviceMemory >= 2 ? "confidence-medium" : "is-failed",
      "settings.memoryGb",
      { n: (code) => (code === "ja" ? room : memory) },
    );
  }
  try {
    const storageEstimate = await navigator.storage.estimate();
    if (storageEstimate.quota) {
      const freeBytes = storageEstimate.quota - storageEstimate.usage,
        freeGigabytes = freeBytes / 1e9,
        freeMinutes = freeBytes / bytesPerMinute(FULL_HD_BITS_PER_SECOND);
      testResults.freeGB = Math.round(freeGigabytes * 10) / 10;
      // judged in minutes of Full HD visits at the recording rate, so the verdict follows the bitrate
      appendResult(
        freeMinutes >= ROOMY_MINUTES ? "is-ok" : freeMinutes >= TIGHT_MINUTES ? "confidence-medium" : "is-failed",
        "settings.spaceForVideosGb",
        {
          n: (code) => {
            if (code === "ja") return Math.max(0, Math.floor(freeMinutes));
            return freeGigabytes >= 10
              ? Math.round(freeGigabytes)
              : freeGigabytes.toFixed(1).replace(".", code === "en" ? "." : ",");
          },
        },
      );
    }
  } catch (caughtError) {}
  const failureCount = resultsList.querySelectorAll(".is-failed").length,
    warningCount = resultsList.querySelectorAll(".confidence-medium").length;
  verdictElement.hidden = false;
  verdictElement.className = "verdict " + (failureCount ? "is-failed" : warningCount ? "confidence-medium" : "is-ok");
  const verdictId =
    testResults.camera === false || testResults.recording === false
      ? "settings.thisDeviceCanTWatchItSMissingThe"
      : testResults.finderId === false
        ? "settings.thisDeviceCouldnTGetTheBirdFinderReady"
        : failureCount
          ? "settings.itWorksButItStrugglesTurnOffSayWhich"
          : warningCount
            ? "settings.itWorksButItSSlowItMayMiss"
            : "settings.thisDeviceWorksItCanWatchAndRecognizeBirds";
  showText(verdictElement, verdictId);
  log("device test · " + JSON.stringify(testResults) + " · verdict " + verdictId);
  $("device-test-start").disabled = false;
  showText(RUNTIME_DOM_NAMES.deviceTestStart, "settings.testAgain");
}
export function initDeviceTest() {
  $("device-test-start").onclick = testDevice;
  $("finder-device").onclick = testFinder;
}
