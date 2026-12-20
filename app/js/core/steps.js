// Progress steps for long operations.
// The last 50 heavy-step timings distinguish inference, diagnostics and recorder work during a freeze.
const steps = [];
let stepCount = 0;
export function noteStep(stepName, startedAt) {
  steps[stepCount++ % 50] = { name: stepName, startedAt: startedAt, endedAt: performance.now() };
}
// Only steps lasting at least 2 ms enter the ring, so frequent loop work cannot displace inference and recorder events.
export function noteStepIfSlow(stepName, startedAt) {
  if (performance.now() - startedAt >= 2) noteStep(stepName, startedAt);
}
// Durations in milliseconds for steps overlapping the interval, measured with performance.now().
export function stepsBetween(startedAt, endedAt) {
  const overlappingSteps = steps
    .filter((step) => step && step.endedAt >= startedAt && step.startedAt <= endedAt)
    .sort((leftStep, rightStep) => leftStep.startedAt - rightStep.startedAt);
  return overlappingSteps.length
    ? overlappingSteps.map((step) => `${step.name} ${Math.round(step.endedAt - step.startedAt)}`).join(", ")
    : "none";
}
