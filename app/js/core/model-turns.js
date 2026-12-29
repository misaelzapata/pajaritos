// Models are prepared one at a time.
//
// Preparing a model (compiling its GPU programs, or building its WebAssembly session in a worker) holds a phone's
// processor and memory for seconds. Two at once, such as the basic finder starting a watch while the visit-confirming
// finder or the species model gets ready, add their peaks together; on a phone that can stall the page or get it
// killed. Each preparation therefore waits for its turn, first come first served, and gives the turn back when it ends.

const waiting = [];
let holder = null;

function grantNext() {
  while (!holder && waiting.length) {
    holder = waiting.shift();
    holder.grant();
  }
}

// Resolves with release() once it is this preparation's turn; release() gives the turn back (a second call does
// nothing). An abort of signal while waiting leaves the line and rejects with the signal's reason; after the turn is
// given, the caller releases it as usual.
export function takeModelTurn(signal = null) {
  return new Promise((resolve, reject) => {
    const reason = () => signal.reason ?? new Error("aborted");
    if (signal?.aborted) {
      reject(reason());
      return;
    }
    const turn = {};
    const leaveLine = () => {
      const index = waiting.indexOf(turn);
      if (index >= 0) waiting.splice(index, 1);
      reject(reason());
    };
    turn.grant = () => {
      signal?.removeEventListener("abort", leaveLine);
      let isReleased = false;
      resolve(() => {
        if (isReleased) return;
        isReleased = true;
        if (holder === turn) holder = null;
        grantNext();
      });
    };
    signal?.addEventListener("abort", leaveLine, { once: true });
    waiting.push(turn);
    grantNext();
  });
}

// Runs prepare() in its own turn and returns its result.
export async function inModelTurn(prepare, signal = null) {
  const release = await takeModelTurn(signal);
  try {
    return await prepare();
  } finally {
    release();
  }
}
