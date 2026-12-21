// Home-server instructions and remote commands.
import { readEngineReply } from "../protocol/engine-wire.js";
import { IS_MULTIVISTA } from "../core/env.js";
import { log } from "../core/log.js";
import { wireClockTime } from "../i18n/format.js";
import { visits } from "../storage/visit-store.js";
import { dateStamp } from "../visits/visit-info.js";
import { isFinderDownloaded } from "../storage/finder-cache.js";
import { deviceName, multivistaFetch } from "../protocol/multivista.js";
import { storeSettings } from "../state/settings.js";
import { downloadFinder, finderCatalog } from "../finder/catalog.js";
import { selectFinder } from "../finder/finder.js";
import {
  appendIgnoredSpot,
  appendNotBirdSpot,
  ignoredSpots,
  notBirdSpots,
  replaceIgnoredSpotsForOrientation,
  replaceNotBirdSpotsForOrientation,
  resetIgnoredSpots,
  resetNotBirdSpots,
} from "../privacy/marked-spots.js";

import { guardOffUntil, noteBlockersUntil, resetBlockers, setGuardOffUntil } from "../privacy/people-guard.js";
import { setVisitConfirmation } from "../photos/photo-recheck.js";
import { renderLiveNotice } from "./live-view.js";
import { renderIgnoredSpots } from "../screens/settings-panel.js";
import { updateOnCommand } from "../shell/update.js";
import { applyTuning } from "../watch/watch-numbers.js";
function runCommands(commands) {
  let completedCommands = {};
  try {
    completedCommands = JSON.parse(localStorage.getItem("pajaritos-commands") || "{}");
  } catch (error) {
    return;
  }
  const isNewCommand = (commandKey) => +commands[commandKey] > (+completedCommands[commandKey] || 0);
  const noteCommandCompleted = (commandKey) => {
    completedCommands[commandKey] = +commands[commandKey];
    try {
      localStorage.setItem("pajaritos-commands", JSON.stringify(completedCommands));
      return true;
    } catch (error) {
      return false;
    }
  };
  if (isNewCommand("forgetMarks") && noteCommandCompleted("forgetMarks")) {
    resetIgnoredSpots();
    resetNotBirdSpots();
    storeSettings();
    renderIgnoredSpots();
    log("Multivista: marks cleared");
  }
  // The newest finder-<id> command wins. Accept non-basic commands only once their catalog entry is available.
  // Record completion before processing; download a missing finder before selecting it.
  const finderCommand = Object.keys(commands)
    .filter((commandKey) => /^finder-[a-z]+$/.test(commandKey) && isNewCommand(commandKey))
    .sort((leftCommand, rightCommand) => commands[rightCommand] - commands[leftCommand])[0];
  const finderId = finderCommand && finderCommand.slice(7),
    commandFinderEntry = finderId && finderCatalog.find((candidateEntry) => candidateEntry.id === finderId);
  if (finderCommand && (finderId === "basic" || commandFinderEntry) && noteCommandCompleted(finderCommand)) {
    if (finderId === "basic") {
      log("Multivista: use the basic finder");
      selectFinder("basic");
    } else {
      log(`Multivista: use finder ${commandFinderEntry.name}`);
      isFinderDownloaded(commandFinderEntry)
        .then((isDownloadedHere) => (isDownloadedHere ? selectFinder(finderId) : downloadFinder(commandFinderEntry)))
        .catch(() => downloadFinder(commandFinderEntry));
    }
  }
  if (isNewCommand("update") && noteCommandCompleted("update")) {
    log("update now: requested by Multivista");
    updateOnCommand();
  }
}
// Diagnostic mode receives remote commands and false bird/person marks from Multivista.
// Visits marked as false bird detections leave the visit list.
async function applyInstructions() {
  if (!IS_MULTIVISTA) return;
  try {
    const instructions = await readEngineReply(
      await multivistaFetch("_instructions?deviceName=" + encodeURIComponent(deviceName), { cache: "no-store" })
    );
    if (!IS_MULTIVISTA) return;
    let hasChanges = false;
    runCommands(instructions.commands || {});
    // The engines pass the phone's own entry through whole, so a debug tuning rides along with the commands.
    applyTuning(instructions.commands?.tuning);
    const instructionsGuardOffUntil = +instructions.guardOffUntil || 0;
    if (instructionsGuardOffUntil !== guardOffUntil) {
      setGuardOffUntil(instructionsGuardOffUntil);
      renderLiveNotice();
      log(
        instructionsGuardOffUntil > Date.now()
          ? `Multivista: records even when it sees people, until ${dateStamp(instructionsGuardOffUntil)} ${wireClockTime(
              instructionsGuardOffUntil,
            )}`
          : "test mode off: people and pets block recording again",
      );
    }
    for (const markedBox of instructions.boxes || []) {
      const orientation = markedBox.orientation === "portrait" ? "portrait" : "landscape";
      // A remote false-person mark follows the same path as a local false-person correction.
      if (markedBox.kind === "person") {
        const ignoredBoxes = ignoredSpots[orientation] || replaceIgnoredSpotsForOrientation(orientation, []);
        if (ignoredBoxes.some((previousMark) => previousMark.id === markedBox.id)) continue;
        appendIgnoredSpot(ignoredBoxes, {
          x: markedBox.x,
          y: markedBox.y,
          w: markedBox.w,
          h: markedBox.h,
          id: markedBox.id,
        });
        replaceIgnoredSpotsForOrientation(orientation, ignoredBoxes.slice(-8));
        hasChanges = true;
        noteBlockersUntil(0);
        resetBlockers();
        log("Multivista nobody-there mark: that spot no longer blocks");
        continue;
      }
      const markedBoxes = notBirdSpots[orientation] || replaceNotBirdSpotsForOrientation(orientation, []);
      if (markedBoxes.some((previousMark) => previousMark.id === markedBox.id)) continue;
      appendNotBirdSpot(markedBoxes, {
        x: markedBox.x,
        y: markedBox.y,
        w: markedBox.w,
        h: markedBox.h,
        id: markedBox.id,
      });
      replaceNotBirdSpotsForOrientation(orientation, markedBoxes.slice(-12));
      hasChanges = true;
      const matchingVisit = visits.find((storedVisit) => String(storedVisit.id) === String(markedBox.id));
      // Keep the record but hide it from the visit list through its confirmation state.
      if (matchingVisit) setVisitConfirmation(matchingVisit, true, { by: "person", bird: false });
      log("Multivista not-a-bird mark: that spot no longer records");
    }
    if (hasChanges) {
      storeSettings();
      renderIgnoredSpots();
    }
  } catch (error) {}
}
export function initInstructionPolling() {
  if (IS_MULTIVISTA) {
    setTimeout(applyInstructions, 4000);
    setInterval(applyInstructions, 15000);
  }
}
