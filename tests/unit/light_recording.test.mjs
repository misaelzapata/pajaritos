// iPhone and iPad record with one finder look every two seconds and no live species looks; Android is unchanged.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import "./app_modules.mjs";

const { LIGHT_LOOK_INTERVAL_MS, isEndLookDue, isLightRecording, lightLookInterval, looksForSpeciesWhileRecording } =
  await import("../../app/js/recording/light-recording.js");

const loop = readFileSync(new URL("../../app/js/watch/watch-loop.js", import.meta.url), "utf8");

test("only an iOS device that is recording looks less", () => {
  assert.equal(isLightRecording(true, true), true);
  assert.equal(isLightRecording(false, true), false);
  assert.equal(isLightRecording(true, false), false);
  assert.equal(isLightRecording(false, false), false);
});

test("a light recording looks every two seconds and keeps a slower pace", () => {
  assert.equal(LIGHT_LOOK_INTERVAL_MS, 2000);
  assert.deepEqual(
    [500, 1000, 1016, 1440, 3000].map((ms) => lightLookInterval(ms, true)),
    [2000, 2000, 2000, 2000, 3000],
  );
  assert.deepEqual(
    [500, 1000, 1016, 1440, 3000].map((ms) => lightLookInterval(ms, false)),
    [500, 1000, 1016, 1440, 3000],
  );
});

test("species looks pause while recording on iOS only", () => {
  assert.equal(looksForSpeciesWhileRecording(true), false);
  assert.equal(looksForSpeciesWhileRecording(false), true);
  assert.match(loop, /recording &&\s*looksForSpeciesWhileRecording\(\) &&\s*birdBox &&/);
});

test("the loop paces every recording look, privacy check included, through the light interval", () => {
  assert.match(loop, /const lookIntervalMs = lightLookInterval\(paceIntervalMs, lightRecording\);/);
  assert.match(loop, /trackingInterval\(lookIntervalMs, lookMs, recording && birdPresent\)/);
  assert.match(loop, /const privacyInterval = !recording && motion\.birdBox \? 500 : lookIntervalMs;/);
  assert.match(loop, /const ordinaryLookDue = \(elapsed > trackingGap \|\| endLookDue\) && finderDuty\.ready\(\);/);
  assert.match(loop, /if \(lastLookAt > recordingEndsAt \|\| Date\.now\(\) > recordingEndsAt \+ RECORD_AFTER_LAST_SEEN_MS\)/);
});

// Replay the loop's pacing and its end rule on a 250 ms tick: a look starts when the interval has passed (or the end
// look is due), a look that sees the bird moves the last sighting, and the visit ends after a look that starts past
// the post-roll finds nothing.
function replayVisit({ ios, intervalMs, postrollMs, birdLeavesAt, lookMs = 130 }) {
  const lightRecording = isLightRecording(true, ios);
  const lookIntervalMs = lightLookInterval(intervalMs, lightRecording);
  let lastLookAt = 0,
    lastSeenAt = 0,
    looks = 0;
  for (let nowAt = 0; nowAt <= 120000; nowAt += 250) {
    const endLookDue = isEndLookDue(lightRecording, nowAt, lastLookAt, lastSeenAt, postrollMs);
    if (nowAt - lastLookAt > lookIntervalMs || endLookDue || nowAt === 0) {
      lastLookAt = nowAt;
      looks++;
      if (nowAt < birdLeavesAt) lastSeenAt = nowAt + lookMs;
    }
    if (lastLookAt > lastSeenAt + postrollMs) return { endedAt: nowAt, looks, lastSeenAt };
  }
  return null;
}

test("a light recording ends after the same post-roll, neither early nor late", () => {
  for (const postrollMs of [1000, 2000, 4000, 8000, 20000])
    for (const birdLeavesAt of [10000, 10100, 10900, 31000]) {
      const light = replayVisit({ ios: true, intervalMs: 1016, postrollMs, birdLeavesAt });
      const usual = replayVisit({ ios: false, intervalMs: 1016, postrollMs, birdLeavesAt });
      const goneForLight = light.endedAt - light.lastSeenAt,
        goneForUsual = usual.endedAt - usual.lastSeenAt;
      // never before the post-roll has passed since the last sighting
      assert.ok(goneForLight > postrollMs, `${postrollMs} ms post-roll ended early: ${goneForLight} ms`);
      // the end look comes as the post-roll runs out, so the tail stays within one tick of the usual one once a
      // look has missed; a post-roll shorter than the interval waits at most for the next look
      assert.ok(
        goneForLight <= Math.max(postrollMs + 250, LIGHT_LOOK_INTERVAL_MS + 250),
        `${postrollMs} ms post-roll ended late: ${goneForLight} ms`,
      );
      assert.ok(goneForLight - goneForUsual <= 1000, `${goneForLight} ms against ${goneForUsual} ms`);
    }
});

test("a light recording looks half as often while the bird stays", () => {
  const birdLeavesAt = 60000,
    postrollMs = 4000;
  const light = replayVisit({ ios: true, intervalMs: 1016, postrollMs, birdLeavesAt });
  const usual = replayVisit({ ios: false, intervalMs: 1016, postrollMs, birdLeavesAt });
  const lightPerSecond = light.looks / (light.endedAt / 1000),
    usualPerSecond = usual.looks / (usual.endedAt / 1000);
  assert.ok(lightPerSecond <= 0.5, `light ${lightPerSecond} looks/s`);
  assert.ok(usualPerSecond > 0.75, `usual ${usualPerSecond} looks/s`);
});

test("the end look waits for a miss and for the post-roll", () => {
  // the last look saw the bird: the full interval still applies
  assert.equal(isEndLookDue(true, 6000, 1000, 1130, 4000), false);
  // the last look missed, the post-roll has not run out
  assert.equal(isEndLookDue(true, 5000, 3000, 1130, 4000), false);
  // the last look missed and the post-roll has run out
  assert.equal(isEndLookDue(true, 5250, 3000, 1130, 4000), true);
  // a look already started past the post-roll: the visit ends there, no extra look
  assert.equal(isEndLookDue(true, 5500, 5250, 1130, 4000), false);
  // Android keeps its own pace
  assert.equal(isEndLookDue(false, 5250, 3000, 1130, 4000), false);
});

// A visit recorded without live species looks has no votes: it ends unnamed and the photo re-check names it.
test("a visit with no live species looks still ends with its line and is named from its photos", async () => {
  const verdictSource = readFileSync(new URL("../../app/js/species/visit-verdict.js", import.meta.url), "utf8");
  assert.match(verdictSource, /if \(!voteCount\) return null;/);
  const recorderSource = readFileSync(new URL("../../app/js/recording/recorder.js", import.meta.url), "utf8");
  assert.match(recorderSource, /■ video ends · \$\{Math\.round\(\(Date\.now\(\) - visitRecorder\.clip\.started\) \/ 1000\)\} s · \$\{/);
  assert.match(recorderSource, /speciesVerdict && speciesVerdict\.sure \? speciesVerdict\.es \|\| speciesVerdict\.en : "no sure species"/);

  const info = readFileSync(new URL("../../app/js/visits/visit-info.js", import.meta.url), "utf8")
    .replace("../species/checklist.js", new URL("../../app/js/species/checklist.js", import.meta.url).href)
    .replace("../i18n/format.js", new URL("../../app/js/i18n/format.js", import.meta.url).href)
    .replace(
      /import \{ displayNameList, englishSpeciesNames, rememberEnglishSpeciesName \} from [^;]+;/,
      "const displayNameList = names => names.join(); const englishSpeciesNames = new Map(); const rememberEnglishSpeciesName = () => {};",
    );
  const { visitName } = await import("data:text/javascript," + encodeURIComponent(info));
  const fromPhotos = { sci: "Passer domesticus", en: "House Sparrow", es: "Gorrión común", n: 2, p: 0.94, fromPhotos: true };
  assert.equal(visitName({ species: null, otherSpecies: [fromPhotos] }), "Gorrión común");
});
