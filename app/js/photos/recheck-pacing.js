// How often a phone's idle photo re-check may run. A re-check needs the confirming finder, whose load costs a phone 10
// to 17 s of full work and which is let go 90 s after its last look (finder.js); a backlog taken one visit at a time
// loads it again and again. So a phone takes a few visits in a row with one load, lets the finder go, and rests. While
// it watches, it also waits a while after each recording and leaves visits older than a few hours to a later time
// when it is not watching, or to the paired computer. Computers are not paced.
export const PHONE_BATCH_VISITS = 3,
  PHONE_REST_WATCHING_MS = 10 * 60e3,
  PHONE_REST_IDLE_MS = 2 * 60e3,
  PHONE_QUIET_AFTER_RECORDING_MS = 2 * 60e3,
  PHONE_RECENT_VISITS_MS = 6 * 3600e3,
  RECHECKED_VISITS_MS = 3 * 86400e3;

let batchCount = 0,
  restUntil = 0;

// Why a phone's re-check waits now, or "" when it may start.
export function phoneRecheckWait({ now, watching, recordingEndedAt }) {
  if (now < restUntil) return "resting";
  if (watching && now - recordingEndedAt < PHONE_QUIET_AFTER_RECORDING_MS) return "just recorded";
  return "";
}

// The oldest recording time a visit can have to be re-checked now.
export function oldestRecheckedVisit({ now, isPhone, watching }) {
  return now - (isPhone && watching ? PHONE_RECENT_VISITS_MS : RECHECKED_VISITS_MS);
}

// Counts one finished re-check on a phone. Returns the rest in ms when it ends a batch, else 0.
export function notePhoneRecheckDone({ now, watching }) {
  if (++batchCount < PHONE_BATCH_VISITS) return 0;
  batchCount = 0;
  const restMs = watching ? PHONE_REST_WATCHING_MS : PHONE_REST_IDLE_MS;
  restUntil = now + restMs;
  return restMs;
}
