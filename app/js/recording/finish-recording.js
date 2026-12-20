// Visit completion, final photos and persistence.
import { log } from "../core/log.js";
import { addVisit, markMemoryOnly, storeVisit, visits } from "../storage/visit-store.js";
import { beginStore, endStore, storingCount } from "../state/activity.js";
import { videoForStorage } from "../video/strip-metadata.js";
import { isVisitListed } from "../visits/visit-info.js";
import { addToHistory } from "../visits/history.js";
import { autoSaveVisit } from "../export/save-folder.js";
import { pendingPhotos } from "../photos/visit-photos.js";
import { orderCoverCandidates } from "../photos/cover-choice.js";
import { frameHeight, frameWidth } from "../camera/frame.js";
import { inStillSpot } from "../detection/still-spots.js";
import { inNotBirdSpot } from "../privacy/marked-spots.js";
import { confirmVisitFromPhotos, prepareVisitConfirmation } from "../photos/photo-recheck.js";
import { freezeLogLine, measureFreeze } from "./freeze-monitor.js";
import { updateThrottle } from "./look-throttle.js";
import { noteVisitFreezeForSharpPhotos } from "../watch/sharp-photos-off.js";
import { markVisitCounted } from "./recorder.js";
import { waitForPrivacyLooks } from "./privacy-review.js";
import { uploadVisit } from "../multivista/uploads.js";
import { renderVisits } from "../screens/visits-list.js";
import { updateIfIdle } from "../shell/update.js";
// Count pending visit saves so updates wait until storage completes.
export async function storeRecording(recorder) {
  if (!recorder.clip.counted) {
    markVisitCounted(recorder);
    beginStore();
  }
  try {
    return await storeRecordingOnce(recorder);
  } finally {
    // The stopped recorder can outlive the save. The resulting visit Blob owns the video now.
    recorder.clip.visitStream?.cancel();
    recorder.clip.chunks.length = 0;
    endStore();
    if (!storingCount) updateIfIdle();
  }
}
// Only optional JPEG work gets a deadline. Never time out or catch a privacy decision.
async function finishPhotos(photos) {
  if (!photos.length) return;
  const scheduled = photos.some((photo) => photo.finishSoon);
  for (const photo of photos) photo.finishSoon?.();
  let timeout;
  try {
    await Promise.race([
      Promise.allSettled(photos),
      new Promise((resolve) => {
        timeout = setTimeout(resolve, scheduled ? 3500 : 3000);
      }),
    ]);
  } finally {
    clearTimeout(timeout);
  }
}

async function storeRecordingOnce(recorder) {
  const recordingSession = recorder.clip;
  if (recordingSession.discard) return;
  // photos still encoding
  const photoEncodePromises = [recordingSession, ...(recordingSession.extras || [])]
    .map((photoSource) => pendingPhotos.get(photoSource))
    .concat((recordingSession.candidatePhotos || []).map((candidatePhoto) => candidatePhoto.promise))
    .filter(Boolean);
  // Looks already started for these bytes still own their privacy decision after stop or wake. The optional final
  // check participates too; storage, export and upload must wait for both.
  const [, , privacyVerified] = await Promise.all([
    finishPhotos(photoEncodePromises),
    recordingSession.review,
    waitForPrivacyLooks(recordingSession),
  ]);
  // a look that ended meanwhile saw a person (see tick)
  if (!privacyVerified || recordingSession.discard) return;
  if (!recordingSession.chunks.some((chunk) => chunk.size > 0)) return "empty data";
  // The cover is the best photo taken where a bird can be: a photo of a spot learned meanwhile as still, or marked
  // not a bird, goes last (cover-choice.js). The same picture twice, should it ever happen, is kept once, its
  // better-scored copy: identical crops of one frame give identical thumbnails.
  const coverOrder = orderCoverCandidates(
    [
      {
        photo: recordingSession.photo,
        thumb: recordingSession.thumb,
        t: recordingSession.started,
        birdScore: recordingSession.birdScore,
        sharpness: recordingSession.sharpness,
        box: recordingSession.photoBox || null,
      },
      ...(recordingSession.candidatePhotos || []),
    ]
      .filter((candidatePhoto) => candidatePhoto.photo || candidatePhoto.thumb)
      .map((candidate) => ({
        ...candidate,
        suspect: !!candidate.box && (inStillSpot(candidate.box) || inNotBirdSpot(candidate.box)),
      })),
  );
  const candidatePhotos = coverOrder.filter(
    (candidatePhoto, photoIndex, allPhotos) =>
      !candidatePhoto.thumb ||
      allPhotos.findIndex((otherPhoto) => otherPhoto.thumb === candidatePhoto.thumb) === photoIndex,
  );
  const coverPhoto = candidatePhotos[0] || {},
    // where the cover's doubtful "bird" was, as fractions of the frame: the idle re-check looks for the bird in the
    // whole video instead (see video-cover.js)
    suspectCoverPlace = coverPhoto.suspect
      ? {
          x: coverPhoto.box.x / frameWidth(),
          y: coverPhoto.box.y / frameHeight(),
          w: coverPhoto.box.w / frameWidth(),
          h: coverPhoto.box.h / frameHeight(),
        }
      : null,
    additionalPhotos = candidatePhotos.slice(1, 4).map(({ photo, thumb, t, sharpness, suspect }) => ({
      photo,
      thumb,
      t,
      sharpness,
      suspect,
    }));
  if (suspectCoverPlace)
    log("cover: every photo is of a still spot or one marked not a bird; the re-check looks in the video");
  const mimeType = recorder.mimeType || "video/mp4",
    rawVideoBlob = new Blob(recordingSession.chunks, { type: mimeType });
  let freezeStats = null;
  try {
    freezeStats = await measureFreeze(recordingSession, rawVideoBlob);
  } catch (caughtError) {
    console.warn("freeze measure:", caughtError);
  }
  // without metadata, and turned back if it was filmed while iOS had turned the picture; made of whole pieces of the
  // recording only, which WebKit stores right (see videoForStorage)
  const { blob: storedVideoBlob, metadataStripped: isMetadataStripped } = await videoForStorage(
    recordingSession.chunks,
    mimeType,
    recordingSession.rotationDegrees,
  );
  if (!storedVideoBlob?.size) return "empty data";
  const visit = {
    id: recordingSession.started,
    ...(recordingSession.previousClipId ? { previousClipId: recordingSession.previousClipId } : {}),
    recordedAt: recordingSession.started,
    durationSeconds: Math.round(((recordingSession.ended || Date.now()) - recordingSession.started) / 1000),
    blob: storedVideoBlob,
    // Choose the best arrival or candidate cover (addCandidatePhoto); keep up to three others in photos.
    thumb: coverPhoto.thumb || recordingSession.thumb,
    photo: coverPhoto.thumb ? coverPhoto.photo : coverPhoto.photo || recordingSession.photo,
    photoTakenAt: coverPhoto.t,
    photoSharpness: coverPhoto.sharpness,
    photoSuspect: coverPhoto.suspect,
    photos: additionalPhotos,
    confidence: recordingSession.confidence,
    species: recordingSession.species,
    pendingBirdList: recordingSession.pendingBirdList,
    speciesCandidates: recordingSession.speciesCandidates || [],
    otherSpecies: recordingSession.otherSpecies || [],
    photoName: recordingSession.photoName || null,
    distanceMeters: recordingSession.distanceMeters || null,
    maxBirds: recordingSession.maxBirds || 1,
    fps: recordingSession.fps || null,
    audioTracks: recordingSession.audioTracks || 0,
    birdBox: recordingSession.birdBox || null,
    suspectCoverPlace,
    looks: recordingSession.looks || [],
    rotationDegrees: recordingSession.rotationDegrees || 0,
    rotationFixed: true,
    extras: (recordingSession.extras || []).map(({ i: sourceIndex, ...extraPhoto }) => extraPhoto),
    saved: false,
    // saved: false means the visit has not been copied out of the app.
    metadataStripped: isMetadataStripped,
    // its video was really cleaned (not when the switch keeps the data, or cleaning failed)
    freezeStats: freezeStats,
  };
  // how much of its video froze (see measureFreeze)
  if (recordingSession.discard) return;
  if (freezeStats) {
    log(freezeLogLine(freezeStats));
    updateThrottle(freezeStats, recordingSession.finderId);
    noteVisitFreezeForSharpPhotos(freezeStats);
  }
  // (the two-step finder: a visit that waits for the second finder is stored folded, and sent once its place is known)
  const confirmationPending = prepareVisitConfirmation(visit);
  addVisit(visit);
  const visitStorePromise = storeVisit(visit).catch(() => false);
  if (isVisitListed(visit)) {
    addToHistory(visit);
    autoSaveVisit(visit);
  }
  renderVisits();
  const stream = recordingSession.visitStream;
  recordingSession.visitStream = null;
  (confirmationPending ? visitStorePromise.then(() => confirmVisitFromPhotos(visit)) : Promise.resolve())
    .catch(() => {})
    .then(() =>
      visits.includes(visit) ? uploadVisit(visit, stream, recordingSession.ended, recordingSession) : stream?.cancel(),
    );
  const storeResult = await visitStorePromise;
  if (storeResult !== false) {
    log(`stored visit · ${storedVideoBlob.size} B · audio tracks ${visit.audioTracks}`);
    return "stored";
  }
  if (visits.includes(visit)) {
    markMemoryOnly(String(visit.id));
    renderVisits();
    return "store aborted";
  }
}
