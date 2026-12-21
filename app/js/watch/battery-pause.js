// The confirming finder's extra looks wait while a watching phone's battery runs down: the idle photo re-check, the
// near-miss check and the loads of that finder they ask for. A charger can be too weak for the watch's load, so a level
// that falls while «charging» counts as running down too. Watching, recording and the confirmation of a visit by a
// finder already loaded go on; the visits recorded meanwhile are re-checked once the battery recovers.
import { battery } from "../core/device.js";
import { log } from "../core/log.js";
import { watching } from "../state/activity.js";

// Levels come in whole percents and a charger near its limit holds one for minutes or wavers by one, so a fall counts
// from two points under the highest level since the checks last ran, and a recovery from three points over the lowest
// level since they stopped: the checks neither stop on a waver nor start again on one.
export const BATTERY_FALL_POINTS = 2,
  BATTERY_RISE_POINTS = 3;
// A trend not looked at for this long belongs to an earlier watch: it starts again from the current level.
export const BATTERY_TREND_STALE_MS = 10 * 60e3;

// The trend after one more reading: { paused, high, low, at }. state is the previous trend, or null for none.
export function nextBatteryTrend(state, { percent, charging, now }) {
  const previous =
    state && now - state.at <= BATTERY_TREND_STALE_MS ? state : { paused: false, high: percent, low: percent };
  if (previous.paused) {
    const low = Math.min(previous.low, percent);
    return charging && percent >= low + BATTERY_RISE_POINTS
      ? { paused: false, high: percent, low, at: now }
      : { paused: true, high: previous.high, low, at: now };
  }
  const high = Math.max(previous.high, percent);
  return !charging || percent <= high - BATTERY_FALL_POINTS
    ? { paused: true, high, low: percent, at: now }
    : { paused: false, high, low: previous.low, at: now };
}

const CHECKS = "photo re-check and near-miss check";
let trend = null;

// Whether those checks wait now. A phone that is not watching, or that gives no battery reading, never waits: its idle
// re-check is how a backlog of visits gets done.
export function checksPausedForBattery() {
  if (!watching || !battery) return false;
  const percent = Math.round(battery.level * 100),
    charging = battery.charging !== false,
    wasPaused = !!trend?.paused;
  trend = nextBatteryTrend(trend, { percent, charging, now: Date.now() });
  if (trend.paused !== wasPaused) {
    const power = `${percent}%, ${charging ? "charging" : "not charging"}`;
    log(trend.paused ? `${CHECKS} paused: battery falling (${power})` : `${CHECKS} resumed (${power})`);
  }
  return trend.paused;
}
