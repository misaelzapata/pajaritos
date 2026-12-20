// The sound privacy hold for a watching run.
export function shouldMuteSound({ nowAt, runStartedAt, lastPersonFreeLookAt, personGuardEndsAt }) {
  return lastPersonFreeLookAt < runStartedAt || nowAt < personGuardEndsAt + 1000;
}
