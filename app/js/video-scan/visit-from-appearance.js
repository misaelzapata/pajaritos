// Recorded-visit persistence for one private video appearance.
import { addVisit, markMemoryOnly, storeVisit, visits, wasVisitDeleted } from "../storage/visit-store.js";
import { beginStore, endStore, storingCount } from "../state/activity.js";
import { makeSpaceForRecording } from "../visits/free-space.js";
import { videoForStorage } from "../video/strip-metadata.js";
import { isVisitListed } from "../visits/visit-info.js";
import { addToHistory } from "../visits/history.js";
import { autoSaveVisit } from "../export/save-folder.js";
import { confirmVisitFromPhotos, prepareVisitConfirmation } from "../photos/photo-recheck.js";
import { renderVisits } from "../screens/visits-list.js";
import { uploadVisit } from "../multivista/uploads.js";
import { updateIfIdle } from "../shell/update.js";
import { clipOfStretch } from "./stretch-clip.js";

export async function storeAppearanceVisit(file, appearance, filmedAtMs, { signal } = {}) {
  signal?.throwIfAborted();
  beginStore();
  try {
    if (!(await makeSpaceForRecording()))
      throw Object.assign(new Error("No room for a video visit"), { code: "storage" });
    signal?.throwIfAborted();
    const { blob, mimeType } = await clipOfStretch(file, appearance.startSeconds, appearance.endSeconds, { signal });
    const stored = await videoForStorage([blob], mimeType, 0);
    signal?.throwIfAborted();
    // A deleted timestamp still blocks writes from the old visit for the rest of this session.
    let recordedAt = Math.round(filmedAtMs + appearance.startSeconds * 1000);
    while (
      wasVisitDeleted(recordedAt) ||
      visits.some((visit) => String(visit.id) === String(recordedAt) || visit.recordedAt === recordedAt)
    )
      recordedAt += 1;
    const visit = {
      id: recordedAt,
      recordedAt,
      durationSeconds: Math.round(appearance.endSeconds - appearance.startSeconds),
      blob: stored.blob,
      thumb: appearance.thumb,
      photo: appearance.photo,
      photoTakenAt: Math.round(filmedAtMs + (appearance.photoTimeSeconds ?? appearance.startSeconds) * 1000),
      photoSharpness: appearance.sharpness,
      photos: [],
      confidence: appearance.species ? appearance.species.confidence : 0,
      species: appearance.species,
      speciesCandidates: appearance.speciesCandidates || [],
      otherSpecies: appearance.otherSpecies || [],
      photoName: null,
      distanceMeters: null,
      maxBirds: appearance.maxBirds,
      fps: 30,
      birdBox: appearance.birdBox,
      suspectCoverPlace: null,
      looks: [],
      rotationDegrees: 0,
      rotationFixed: true,
      extras: [],
      saved: false,
      metadataStripped: stored.metadataStripped,
      freezeStats: null,
      source: "video",
      videoStartSeconds: appearance.startSeconds,
    };
    const confirmationPending = prepareVisitConfirmation(visit);
    addVisit(visit);
    const visitStorePromise = storeVisit(visit);
    if (isVisitListed(visit)) {
      addToHistory(visit);
      autoSaveVisit(visit);
    }
    renderVisits();
    (confirmationPending ? visitStorePromise.then(() => confirmVisitFromPhotos(visit)) : Promise.resolve())
      .catch(() => {})
      .then(() => {
        if (visits.includes(visit)) return uploadVisit(visit);
      });
    if ((await visitStorePromise) === false && visits.includes(visit)) {
      markMemoryOnly(String(visit.id));
      renderVisits();
    }
    // A committed visit stays saved even when cancellation arrives during the write.
    signal?.throwIfAborted();
    return visit;
  } finally {
    endStore();
    if (!storingCount) updateIfIdle();
  }
}
