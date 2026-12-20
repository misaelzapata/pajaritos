// Stored video rotation checks and repair.
import { log } from "../core/log.js";
import { changeVisit, rewriteVisitWithVideo, visits } from "../storage/visit-store.js";
import { dropFirstHeader, rotateMp4 } from "../video/mp4.js";
import { resetVideoState } from "./stored-video.js";
// Legacy rotated visits can lack the sensor quarter-turn. Restore it once, matching the Multivista correction.
export async function repairOldRotations() {
  let repairedCount = 0;
  for (const visit of visits.filter(
    (candidateVisit) => candidateVisit.rotationDegrees && !candidateVisit.rotationFixed && candidateVisit.blob,
  )) {
    // Safari can reject storing slices of database-backed Blobs with UnknownError. Copy checked bytes into memory
    // first, excluding duplicate headers with dropFirstHeader, and build the replacement from that copy.
    try {
      const bytes = dropFirstHeader(new Uint8Array(await visit.blob.arrayBuffer())),
        copiedBlob = new Blob([bytes], { type: visit.blob.type || "video/mp4" });
      const rotatedBlob = await rotateMp4(
        copiedBlob,
        (previousRotationDegrees) => (previousRotationDegrees + 90) % 360,
      );
      if (rotatedBlob === copiedBlob) continue;
      const repairedBlob = new Blob([await rotatedBlob.arrayBuffer()], { type: copiedBlob.type });
      changeVisit(visit, "blob", repairedBlob);
      changeVisit(visit, "rotationFixed", true);
      resetVideoState(String(visit.id));
      if ((await rewriteVisitWithVideo(visit)) !== false) repairedCount++;
    } catch (error) {
      log("turned video: could not repair (" + ((error && error.message) || error) + ")");
    }
  }
  if (repairedCount) log(`turned videos repaired: ${repairedCount}`);
}
