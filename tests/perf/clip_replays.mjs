// Replay recorded visits through two copies of the app (clip_replay.mjs) and compare how often each looks at an empty
// yard and when each would start recording a bird.
// Run with:
//   node tests/perf/clip_replays.mjs --visits <Multivista videos folder> --empty <empty stretches file> --out <work folder>
//        --old <app> --new <app> [--log <start lines file>:<last date YYYYMMDD>]... [--warmup 60]
//        [--sampling area|neighbor] [--noise levels] [--lead seconds] [--only idle|visits]
// --sampling neighbor reads one pixel per grid cell instead of averaging the cell, and --noise adds that much random
// noise to every cell: both bring a stored video closer to a live camera read on the page. --lead counts a bird as
// present that long before the engine first saw it (see clip_replay.mjs).
// The empty stretches file lists, one per line and tab-separated, «camera kind» (iPhone or Android), a clip's name and
// a stretch of it, in seconds, that a person checked has no bird: the home engine's .track misses small and hidden
// sparrows, so its gaps are not proof of an empty yard. Each stretch is watched as the empty yard, back and forth, for
// the idle measure. A stretch at the start of a visit's video, before its bird, is the yard that visit's phone watched
// before the bird came: the visit is replayed after watching it, with the engine's .track (two looks a second) as the
// finder. The start lines file holds the phones' «video starts» lines and the lines just after midnight (grep -a on
// the Multivista log), to show when the phone itself started each visit.
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const options = { log: [], warmup: 60, sampling: "area", noise: 0, lead: 0, only: "" };
const argv = process.argv.slice(2);
for (let index = 0; index < argv.length; index += 2) {
  const key = argv[index].replace(/^--/, "");
  if (key === "log") options.log.push(argv[index + 1]);
  else options[key] = argv[index + 1];
}
for (const required of ["visits", "empty", "out", "old", "new"])
  if (!options[required]) throw Error("missing --" + required);
const PICTURE_BYTES = 64 * 48 * 4;
// The phones' measured time per COCO-SSD look on a warm day (their «watch finder duty» lines).
const LOOK_MS = { iPhone: 170, Android: 650 };
const replayScript = fileURLToPath(new URL("./clip_replay.mjs", import.meta.url));
const variant = `${options.sampling}${options.noise ? ".noise" + options.noise : ""}${options.lead ? ".lead" + options.lead : ""}`;
for (const folder of ["pictures", "cases"]) mkdirSync(join(options.out, folder), { recursive: true });

const secondsOf = (clock) => clock.split(":").reduce((total, part) => total * 60 + Number(part), 0);

// Each «video starts» line's date: the log only writes the clock, so a day ends where the server's clock goes back by
// more than twelve hours, counted back from the file's last date. The line comes as the visit starts and names its
// seconds of pre-roll, so the clip began that much earlier.
function readStarts() {
  const starts = [];
  for (const spec of options.log) {
    const [file, lastDate] = spec.split(":");
    const lines = readFileSync(file, "utf8").split("\n").filter(Boolean);
    let rollovers = 0,
      previous = null;
    const days = lines.map((line) => {
      const server = secondsOf(line.slice(0, 8));
      if (previous !== null && server < previous - 43200) rollovers++;
      previous = server;
      return rollovers;
    });
    const last = Date.UTC(+lastDate.slice(0, 4), +lastDate.slice(4, 6) - 1, +lastDate.slice(6));
    const prerolls = [];
    lines.forEach((line, index) => {
      const date = new Date(last - (rollovers - days[index]) * 86400000).toISOString().slice(0, 10).replaceAll("-", "");
      const head = line.match(/^\d\d:\d\d:\d\d \[([^\]]+)\] (\d\d:\d\d:\d\d) (.*)$/);
      const preroll = head?.[3].match(/video starts · preroll ([\d.]+) s/);
      if (preroll) prerolls.push({ camera: head[1], date, at: secondsOf(head[2]), preroll: Number(preroll[1]) });
    });
    for (const entry of prerolls) starts.push({ ...entry, clipAt: entry.at - entry.preroll });
  }
  return starts;
}

function record(stem) {
  return JSON.parse(readFileSync(join(options.visits, stem + ".json"), "utf8"));
}
function engineBirds(stem) {
  try {
    const track = JSON.parse(readFileSync(join(options.visits, stem + ".track"), "utf8"));
    if (!("tracker" in track)) return null;
    return (track.birds || []).filter((bird) => bird.looks?.some((look) => look.box));
  } catch {
    return null;
  }
}

function decode(stem) {
  const video = join(options.visits, stem + ".mp4");
  const file = join(options.out, "pictures", `${stem}.${options.sampling}.rgba`);
  if (!existsSync(file))
    execFileSync("ffmpeg", [
      "-v", "error", "-i", video, "-vf", `fps=4,scale=64:48:flags=${options.sampling}`,
      "-f", "rawvideo", "-pix_fmt", "rgba", "-y", file,
    ]);
  const [width, height] = execFileSync(
    "ffprobe",
    ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height", "-of", "csv=p=0", video],
    { encoding: "utf8" },
  )
    .trim()
    .split(",")
    .map(Number);
  return { file, width, height, count: readFileSync(file).length / PICTURE_BYTES };
}

function run(app, replayCase, name) {
  const casePath = join(options.out, "cases", `${name}.${variant}.json`);
  writeFileSync(casePath, JSON.stringify(replayCase));
  const result = spawnSync(process.execPath, [replayScript, casePath, app], { encoding: "utf8" });
  if (result.status !== 0) throw Error(casePath + ": " + result.stderr.slice(-2000));
  return JSON.parse(result.stdout);
}

const empties = readFileSync(options.empty, "utf8")
  .split("\n")
  .filter(Boolean)
  .map((line) => {
    const [platform, stem, from, to] = line.split("\t");
    const pictures = decode(stem);
    const file = join(options.out, "pictures", `${stem}.${from}-${to}.${options.sampling}.rgba`);
    const first = Math.ceil(Number(from) * 4),
      last = Math.min(pictures.count, Math.floor(Number(to) * 4));
    writeFileSync(file, readFileSync(pictures.file).subarray(first * PICTURE_BYTES, last * PICTURE_BYTES));
    return { platform, stem, camera: record(stem).cam, from, to, file, width: pictures.width, height: pictures.height };
  });

const rows = [];
// The empty yard alone: watched for the warm-up, then once more as the clip.
for (const empty of options.only === "visits" ? [] : empties) {
  const replayCase = {
    frames: empty.file,
    warmupFrames: empty.file,
    warmupSeconds: Number(options.warmup),
    birds: [],
    platform: empty.platform,
    lookMs: LOOK_MS[empty.platform],
    width: empty.width,
    height: empty.height,
    noise: Number(options.noise),
  };
  const name = `${empty.stem}.${empty.from}-${empty.to}.idle`;
  const before = run(options.old, replayCase, name),
    after = run(options.new, replayCase, name);
  rows.push({ kind: "idle", stem: empty.stem, camera: empty.camera, stretch: `${empty.from}-${empty.to}`, before, after });
  console.error(`${name} ${empty.camera} idle · ${before.idleLooksPerMinute}/min → ${after.idleLooksPerMinute}/min`);
}

// Every visit whose own video starts with a checked empty stretch, after watching that stretch.
const starts = readStarts();
for (const empty of options.only === "idle" ? [] : empties) {
  const birds = engineBirds(empty.stem);
  const first = birds?.length && Math.min(...birds.flatMap((bird) => bird.looks.filter((look) => look.box).map((look) => look.t)));
  if (!first || Number(empty.from) !== 0 || Number(empty.to) > first) continue;
  const visit = record(empty.stem);
  const pictures = decode(empty.stem);
  const live = starts.find(
    (start) =>
      start.camera === visit.cam &&
      start.date === empty.stem.slice(0, 8) &&
      Math.abs(start.clipAt - secondsOf(visit.hora)) <= 1.5,
  );
  const replayCase = {
    frames: pictures.file,
    warmupFrames: empty.file,
    warmupSeconds: Number(options.warmup),
    birds,
    platform: empty.platform,
    lookMs: LOOK_MS[empty.platform],
    width: pictures.width,
    height: pictures.height,
    noise: Number(options.noise),
    lead: Number(options.lead),
  };
  const before = run(options.old, replayCase, empty.stem),
    after = run(options.new, replayCase, empty.stem);
  rows.push({
    kind: "visit",
    stem: empty.stem,
    camera: visit.cam,
    engineFirst: first * 1000,
    liveStart: live ? Math.round(live.preroll * 1000) : null,
    before,
    after,
  });
  console.error(`${empty.stem} ${visit.cam} visit · live ${live ? live.preroll : "?"} s · start ${before.firstStart} → ${after.firstStart}`);
}
const summary = join(options.out, `summary.${variant}${options.only ? "." + options.only : ""}.json`);
writeFileSync(summary, JSON.stringify(rows, null, 1));
console.log(summary);

// One line per camera: idle looks a minute (median, before → after) and how each visit's start moved.
const median = (values) => [...values].sort((first, second) => first - second)[values.length >> 1];
for (const camera of new Set(rows.map((row) => row.camera))) {
  const idle = rows.filter((row) => row.camera === camera && row.kind === "idle");
  const visits = rows.filter((row) => row.camera === camera && row.kind === "visit" && row.before.firstStart !== null);
  const moved = visits.map((row) => (row.after.firstStart === null ? Infinity : row.after.firstStart - row.before.firstStart));
  console.log(
    `${camera}: idle looks/min ${idle.length ? median(idle.map((row) => row.before.idleLooksPerMinute)) : "-"} → ` +
      `${idle.length ? median(idle.map((row) => row.after.idleLooksPerMinute)) : "-"} (${idle.length} stretches) · ` +
      `visits ${visits.length}: earlier ${moved.filter((ms) => ms < 0).length}, same ${moved.filter((ms) => ms === 0).length}, ` +
      `later ${moved.filter((ms) => ms > 0 && ms < Infinity).length} (worst ${Math.max(0, ...moved.filter((ms) => ms < Infinity))} ms), ` +
      `lost ${moved.filter((ms) => ms === Infinity).length}`,
  );
}
