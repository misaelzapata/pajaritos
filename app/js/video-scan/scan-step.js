// Cancellation while waiting for video scan operations that have no signal API.
export function scanStep(action, signal) {
  signal?.throwIfAborted();
  if (!signal) return Promise.resolve().then(action);
  return new Promise((resolve, reject) => {
    const aborted = () => {
      signal.removeEventListener("abort", aborted);
      reject(signal.reason);
    };
    signal.addEventListener("abort", aborted, { once: true });
    Promise.resolve()
      .then(() => {
        signal.throwIfAborted();
        return action();
      })
      .then(resolve, reject)
      .finally(() => signal.removeEventListener("abort", aborted));
  });
}
