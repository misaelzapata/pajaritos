// The status line while the app watches: recording a visit, or waiting for one.
// «Grabando una visita…» while a visit records, «Esperando una visita…» again once it ends; any other message (a warning,
// the battery, a camera that came back) stays until its own code changes it.
export const WAITING_STATUS = "status.watchingWaitingForBirds";
export const RECORDING_STATUS = "status.recordingAVisit";

// The status to show now, from the one shown and whether a visit is recording; null to leave it as it is.
export function watchStatusFor(shownStatus, recording) {
  if (recording && shownStatus === WAITING_STATUS) return RECORDING_STATUS;
  if (!recording && shownStatus === RECORDING_STATUS) return WAITING_STATUS;
  return null;
}
