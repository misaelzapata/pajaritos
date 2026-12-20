// Scan the computer's join link in a separate camera view, then follow it in this app session.
import { cameraErrorMessage } from "../camera/camera.js";
import { showStatus } from "../ui/status.js";
import { joinCodeAction } from "./join-code.js";
import { scanCameraCode } from "./qr-scan-session.js";

export async function scanJoinCode(report = showStatus) {
  try {
    const action = await scanCameraCode(joinCodeAction, report);
    if (!action) return;
    if (action.go) return location.assign(action.go);
    history.replaceState(history.state, "", location.pathname + location.search + action.here);
    location.reload();
  } catch (error) {
    report(cameraErrorMessage(error));
  }
}
