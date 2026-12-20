// Watch control for ignoring a spot that caused a false privacy alert.
import { $ } from "../core/dom.js";
import { log } from "../core/log.js";
import { cameraOrientation, frameHeight, frameWidth } from "../camera/frame.js";
import { ignoredSpots, replaceIgnoredSpotsForOrientation } from "./marked-spots.js";
import { blockers, noteBlockersUntil, resetBlockers } from "./people-guard.js";
import { renderIgnoredSpots } from "../screens/settings-panel.js";
import { storeSettings } from "../state/settings.js";
import { showStatus } from "../ui/status.js";
export function initMarkedSpotControls() {
  function handleNobodyHereClick() {
    const recentBlockers = blockers.filter((blocker) => Date.now() - blocker.t < 4000),
      orientation = cameraOrientation();
    if (!recentBlockers.length) return;
    replaceIgnoredSpotsForOrientation(
      orientation,
      [
        ...(ignoredSpots[orientation] || []),
        ...recentBlockers.map((blocker) => ({
          x: blocker.x / frameWidth(),
          y: blocker.y / frameHeight(),
          w: blocker.w / frameWidth(),
          h: blocker.h / frameHeight(),
        })),
      ].slice(-8),
    );
    noteBlockersUntil(0);
    resetBlockers();
    storeSettings();
    renderIgnoredSpots();
    $("nobody-here").hidden = true;
    showStatus("status.doneThatPartOfThePictureWonTStop");
    log(
      "nobody-here mark: ignoring " +
        recentBlockers
          .map(
            (blocker) =>
              `${blocker.name} at ${Math.round(blocker.x)},${Math.round(blocker.y)} (${Math.round(
                blocker.w,
              )}x${Math.round(blocker.h)})`,
          )
          .join(", "),
    );
  }
  $("nobody-here").onclick = handleNobodyHereClick;
}
