// On-device video scanning into private bird appearances and their cover photos.
import { holdSpeciesModel } from "../species/model-update.js";
import { $ } from "../core/dom.js";
import { log } from "../core/log.js";
import { minScore, maxPartSeconds } from "../state/settings.js";
import { ensureModelsForPhoto, finder } from "../finder/finder.js";
import { isPetGuardOn } from "../privacy/people-guard.js";
import { squareAround } from "../camera/frame.js";
import { classifyRegion } from "../species/classify.js";
import { speciesLabels, speciesModel } from "../species/species-model.js";
import { openVideo } from "./frame-sampler.js";
import { findAppearances, APPEARANCE_RULES } from "./appearances.js";
import { appearanceSpecies } from "./appearance-species.js";
import { appearancePhoto, boxInPixels } from "./appearance-photo.js";
import { createFrameLook } from "./frame-look.js";
import { createScanRuns } from "./scan-runs.js";
import { scanStep } from "./scan-step.js";

export async function scanVideo(file, { signal, onProgress } = {}) {
  const startedAt = performance.now();
  let video;
  const doneWithModel = holdSpeciesModel();
  try {
    if (!(await scanStep(ensureModelsForPhoto, signal)))
      throw Object.assign(new Error("Video scan models unavailable"), { code: "models" });
    signal?.throwIfAborted();
    video = await openVideo(file, { signal });
    const scanSpeciesModel = speciesModel,
      finderName = finder.name || finder.id || "basic",
      postSeconds = +$("setting-postroll-seconds").value,
      rules = {
        ...APPEARANCE_RULES,
        sureBirdScore: minScore(),
        faintBirdScore: minScore() - 0.15,
        gapSeconds: postSeconds,
        postSeconds,
        maxSeconds: maxPartSeconds(),
        skipPets: isPetGuardOn(),
      },
      looks = [],
      runs = createScanRuns(rules, scanSpeciesModel?.clearConfidence);
    const frameLook = createFrameLook(rules.sureBirdScore, rules.skipPets, (error) => {
      // An unchecked frame cannot establish that a stretch is safe to keep.
      log("Video scan: finder failed");
      throw error;
    });
    for await (const frame of video.frames({ signal })) {
      const look = await frameLook(frame, signal);
      if (look.birdBox && look.birdScore >= rules.faintBirdScore && !look.person && !(rules.skipPets && look.pet))
        look.sharpness = frame.sharpnessOf(boxInPixels(look.birdBox, video.widthPx, video.heightPx));
      if (runs.add(look) && look.birdBox) {
        const box = boxInPixels(look.birdBox, frame.canvas.width, frame.canvas.height);
        look.predictions =
          (await scanStep(
            () =>
              classifyRegion(frame.canvas, squareAround(box, 1.25, 48, frame.canvas.width, frame.canvas.height), true),
            signal,
          )) || [];
        runs.classified(look.predictions);
      }
      looks.push(look);
      signal?.throwIfAborted();
      onProgress?.({
        fraction: (frame.index + 1) / frame.count,
        timeSeconds: frame.timeSeconds,
        durationSeconds: video.durationSeconds,
        appearancesSoFar: runs.count(frame.index + 1 === frame.count),
      });
    }
    const appearances = [];
    for (const appearance of findAppearances(looks, video.durationSeconds, rules)) {
      signal?.throwIfAborted();
      const appearanceLooks = appearance.lookIndices.map((index) => looks[index]);
      appearances.push({
        startSeconds: appearance.startSeconds,
        endSeconds: appearance.endSeconds,
        ...appearanceSpecies(
          appearanceLooks.filter((look) => look.predictions).map((look) => look.predictions),
          speciesLabels,
          scanSpeciesModel,
        ),
        maxBirds: Math.max(...appearanceLooks.map((look) => look.birdCount)),
        ...(await appearancePhoto(video, appearanceLooks, rules.sureBirdScore, signal)),
      });
    }
    signal?.throwIfAborted();
    const elapsedMs = performance.now() - startedAt;
    log(
      `Video scan: ${looks.length} frames, ${video.durationSeconds.toFixed(1)} seconds of video, ` +
        `${(elapsedMs / 1000).toFixed(1)} seconds taken, ${(elapsedMs / Math.max(1, looks.length)).toFixed(1)} ms per frame, ` +
        `${appearances.length} appearances, finder ${finderName}`,
    );
    return { durationSeconds: video.durationSeconds, appearances };
  } finally {
    doneWithModel();
    video?.close();
  }
}
