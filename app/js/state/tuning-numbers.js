// The numbers a debug tuning may change, and the ranges that hold them.
// Shared by the phone (state/tuning.js) and the home computer's tool that writes them (tools/multivista/
// phone_tuning.mjs), so both hold them to the same ranges. Each is written as a person types it, a percentage or
// seconds; the label names it in the log and, with hyphens, on the tool's command line.
// COCO-SSD answers only boxes from 10 % up (detection/detect.js), so no bar goes lower.
export const TUNING_NUMBERS = [
  { key: "recordPercent", label: "record", unit: "%", min: 15, max: 90 },
  { key: "twoInARowPercent", label: "two in a row", unit: "%", min: 10, max: 90 },
  { key: "stillBirdPercent", label: "still bird", unit: "%", min: 30, max: 99 },
  { key: "nearMissFloorPercent", label: "near miss", unit: "%", min: 10, max: 50 },
  { key: "nearMissEverySeconds", label: "near miss every", unit: "s", min: 0.5, max: 60 },
  { key: "tunedBarPercent", label: "tuned bar", unit: "%", min: 10, max: 95 },
];

// The numbers of `raw` that are numbers, each held inside its range; any other key or value is left out.
export function readTuning(raw) {
  const tuning = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return tuning;
  for (const { key, min, max } of TUNING_NUMBERS) {
    const value = raw[key];
    if (typeof value === "number" && Number.isFinite(value)) tuning[key] = Math.min(max, Math.max(min, value));
  }
  return tuning;
}
