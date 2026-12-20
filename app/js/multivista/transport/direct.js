// The direct transport: requests to the home computer over the direct mode's data channel, as frames.
// One channel carries every request, each on a stream of its own. It opens on demand. direct-recovery.js
// checks that it still answers and replaces it after a dropped connection. Requests on a lost channel fail
// as window.fetch fails when the network is gone.
import { IS_COMPUTER_PAGE, IS_JOINING_DIRECTLY, IS_MULTIVISTA } from "../../core/env.js";
import { openChannel } from "./direct-session.js";
import { createDirectRecovery } from "./direct-recovery.js";
import { KIND, MAX_PAYLOAD, PROTOCOL, decodeFrame, encodeFrame, encodeJSONFrame, payloadJSON } from "./frames.js";

// A send waits while the channel has more than QUEUE_HIGH bytes queued, until it is back under QUEUE_LOW.
const QUEUE_HIGH = 1024 * 1024;
const QUEUE_LOW = 256 * 1024;
// A request body is read from its Blob this much at a time, then sent in frames.
const BODY_PIECE = 1024 * 1024;
// How long the computer has to say hello once the channel opened.
const HELLO_WITHIN_MS = 10000;
// The statuses whose answers have no body.
const NULL_BODY_STATUSES = [204, 205, 304];

const networkError = (why) => new TypeError("Failed to fetch: " + why);

// A request as frames carry it: its head and its body (bytes or a Blob), from what window.fetch takes, with the
// transport's own `extraHeaders`.
function requestOf(path, init, extraHeaders) {
  const headers = new Headers(init.headers);
  for (const [name, value] of Object.entries(extraHeaders)) headers.set(name, value);
  let body = init.body ?? null;
  if (typeof body === "string") {
    if (!headers.has("content-type")) headers.set("content-type", "text/plain;charset=UTF-8");
    body = new TextEncoder().encode(body);
  } else if (body instanceof Blob) {
    if (!headers.has("content-type") && body.type) headers.set("content-type", body.type);
  } else if (body instanceof ArrayBuffer) {
    body = new Uint8Array(body);
  } else if (ArrayBuffer.isView(body)) {
    body = new Uint8Array(body.buffer, body.byteOffset, body.byteLength);
  } else if (body !== null) {
    throw new TypeError("The direct transport sends text, a Blob or bytes");
  }
  const target = new URL(path, "http://home.invalid/");
  const head = {
    method: (init.method || "GET").toUpperCase(),
    target: target.pathname + target.search,
    headers: [...headers],
    length: body ? (body instanceof Blob ? body.size : body.byteLength) : 0,
  };
  return { head, body, timing: init.uploadTiming };
}

// Waits until the channel can take more, or fails when it closed.
async function writable(live, stream, timing) {
  let queued = live.channel.bufferedAmount;
  const stalled = timing && queued > QUEUE_HIGH && !live.closed;
  const start = stalled ? performance.now() : 0;
  while (!live.closed && live.channel.bufferedAmount > QUEUE_HIGH && live.streams.has(stream)) {
    await new Promise((resolve) => {
      live.drained = resolve;
      setTimeout(resolve, 250);
    });
    const remaining = live.channel.bufferedAmount;
    if (remaining < queued) live.lastDrainedAt = Date.now();
    queued = remaining;
  }
  if (stalled) {
    timing.stalls++;
    timing.stallMs += performance.now() - start;
  }
  if (live.closed) throw networkError("the channel closed");
}
async function sendBody(live, stream, body, timing) {
  if (timing) Object.assign(timing, { blobMs: 0, stalls: 0, stallMs: 0 });
  for (let offset = 0; offset < (body.size ?? body.byteLength); offset += BODY_PIECE) {
    const readAt = timing && body instanceof Blob ? performance.now() : 0;
    const piece =
      body instanceof Blob
        ? new Uint8Array(await body.slice(offset, offset + BODY_PIECE).arrayBuffer())
        : body.subarray(offset, offset + BODY_PIECE);
    if (timing && body instanceof Blob) timing.blobMs += performance.now() - readAt;
    for (let start = 0; start < piece.byteLength; start += MAX_PAYLOAD) {
      await writable(live, stream, timing);
      // An abort or early refusal may have retired this stream during a Blob read or a queue stall.
      if (!live.streams.has(stream)) return;
      live.channel.send(encodeFrame(KIND.body, stream, piece.subarray(start, start + MAX_PAYLOAD)));
    }
  }
}

// One request on its stream: resolves to the Response once the answer's head came, whose body then arrives.
function exchange(live, { head, body, timing }, signal) {
  return new Promise((resolve, reject) => {
    const id = live.nextStream++;
    let bodyController = null;
    let answered = false;
    const finish = () => {
      live.streams.delete(id);
      signal?.removeEventListener("abort", abandon);
    };
    const stream = {
      answer(answerHead) {
        if (!answerHead || answered) return stream.fail(networkError("a broken answer"));
        answered = true;
        const withBody = !NULL_BODY_STATUSES.includes(answerHead.status);
        const responseBody = withBody
          ? new ReadableStream({ start: (controller) => (bodyController = controller) })
          : null;
        try {
          resolve(new Response(responseBody, { status: answerHead.status, headers: answerHead.headers }));
        } catch (error) {
          stream.fail(networkError("an answer the browser does not take"));
        }
      },
      body(bytes) {
        bodyController?.enqueue(bytes.slice());
      },
      end() {
        finish();
        if (!answered) reject(networkError("no answer"));
        bodyController?.close();
      },
      fail(error) {
        finish();
        if (!answered) reject(error);
        else bodyController?.error(error);
      },
    };
    function abandon() {
      if (!live.closed) live.channel.send(encodeFrame(KIND.reset, id));
      stream.fail(signal.reason ?? new DOMException("The request was aborted", "AbortError"));
    }
    if (signal?.aborted) return reject(signal.reason ?? new DOMException("The request was aborted", "AbortError"));
    signal?.addEventListener("abort", abandon);
    live.streams.set(id, stream);
    (async () => {
      live.channel.send(encodeJSONFrame(KIND.request, id, head));
      // A final short diagnostic must reach the send queue before pagehide closes the channel.
      if (
        body instanceof Uint8Array &&
        body.length > 0 &&
        body.length <= MAX_PAYLOAD &&
        live.channel.bufferedAmount <= QUEUE_HIGH
      )
        live.channel.send(encodeFrame(KIND.body, id, body));
      else if (body) await sendBody(live, id, body, timing);
      if (live.streams.has(id)) live.channel.send(encodeFrame(KIND.end, id));
    })().catch(() => stream.fail(networkError("the request could not be sent")));
  });
}

// A frame the computer sent: the hello, or its stream's next part.
function receive(live, data) {
  const frame = decodeFrame(data);
  if (!frame) return;
  live.lastReceivedAt = Date.now();
  live.receivedFrames++;
  if (frame.kind === KIND.hello && frame.stream === 0) return live.greeted(payloadJSON(frame));
  const stream = live.streams.get(frame.stream);
  if (!stream) return;
  if (frame.kind === KIND.answer) stream.answer(payloadJSON(frame));
  else if (frame.kind === KIND.body) stream.body(frame.payload);
  else if (frame.kind === KIND.end) stream.end();
  else if (frame.kind === KIND.reset) stream.fail(networkError("the home computer abandoned the request"));
}
// Every request on a channel that closed fails.
function lose(live) {
  if (live.closed) return;
  live.closed = true;
  live.drained?.();
  for (const stream of [...live.streams.values()]) stream.fail(networkError("the channel closed"));
  live.close();
}

// Round offsets from one monotonic origin so each part adds up to the whole. Only durations leave this attempt.
function reportTiming(onTiming, { startedAt, offerAt, iceAt }, openedAt) {
  const totalMs = Math.round(performance.now() - startedAt);
  const setupMs = Math.round(openedAt - startedAt);
  const sample = { totalMs, setupMs, helloMs: totalMs - setupMs };
  if (offerAt >= startedAt && offerAt <= openedAt) {
    sample.offerMs = Math.round(offerAt - startedAt);
    // Without an ICE event we only know the combined setup time. Data includes DTLS and SCTP.
    if (iceAt >= offerAt && iceAt <= openedAt) {
      const readyMs = Math.round(iceAt - startedAt);
      sample.iceMs = readyMs - sample.offerMs;
      sample.dataMs = setupMs - readyMs;
    }
  }
  // Diagnostics never hold up the first request or turn a working channel into a failed one.
  try {
    Promise.resolve(onTiming(sample)).catch(() => {});
  } catch (error) {}
}

// Opens a channel with `open` and says hello in this protocol: the live channel, or a rejection whose `reason` is
// "unreachable" or "protocol".
async function connect(home, open, signal, onTiming) {
  const timing = onTiming && { startedAt: performance.now() };
  let opened;
  try {
    opened = await open(home, timing ? { signal, timing } : { signal });
    if (signal.aborted) {
      opened.close();
      throw signal.reason;
    }
  } catch (error) {
    if (signal.aborted) throw signal.reason;
    throw Object.assign(networkError("the home computer did not answer"), { reason: "unreachable" });
  }
  const openedAt = timing && performance.now();
  const { channel, close } = opened;
  const live = {
    channel,
    close,
    streams: new Map(),
    nextStream: 1,
    closed: false,
    drained: null,
    engine: "",
    lastReceivedAt: Date.now(),
    lastDrainedAt: 0,
    receivedFrames: 0,
  };
  let helloTimer;
  let rejectHello;
  const hello = new Promise((resolve, reject) => {
    live.greeted = resolve;
    rejectHello = reject;
    helloTimer = setTimeout(
      () => reject(Object.assign(networkError("the home computer said no hello"), { reason: "unreachable" })),
      HELLO_WITHIN_MS,
    );
  });
  const abort = () => {
    rejectHello(signal.reason);
    lose(live);
  };
  signal.addEventListener("abort", abort, { once: true });
  channel.bufferedAmountLowThreshold = QUEUE_LOW;
  channel.addEventListener("message", ({ data }) => receive(live, data));
  channel.addEventListener("close", () => {
    rejectHello(networkError("the channel closed"));
    lose(live);
  });
  channel.addEventListener("bufferedamountlow", () => {
    live.lastDrainedAt = Date.now();
    live.drained?.();
  });
  try {
    channel.send(encodeJSONFrame(KIND.hello, 0, { protocol: PROTOCOL }));
    const answer = await hello;
    if (!answer || answer.error || answer.protocol !== PROTOCOL) {
      throw Object.assign(networkError("the home computer speaks another protocol"), { reason: "protocol" });
    }
    live.engine = answer.engine || "";
    if (timing && !signal.aborted && !live.closed) reportTiming(onTiming, timing, openedAt);
    return live;
  } catch (error) {
    lose(live);
    throw error;
  } finally {
    clearTimeout(helloTimer);
    signal.removeEventListener("abort", abort);
  }
}

// The direct transport to the computer of `home` ({ address, udpPort, fingerprint }), opening its channel with `open`
// (direct-session.js; tests give their own), adding `headers` to every request (the computer's own page adds its
// admin credential), and telling `onState` how the channel is: "connecting", "connected", or why there is none,
// "unreachable", "protocol" or "closed".
export function createDirectTransport(
  home,
  { open = openChannel, headers = {}, onState = () => {}, onTiming, probeOnWake = false } = {},
) {
  const recovery = createDirectRecovery({
    connect: (signal) => connect(home, open, signal, onTiming),
    // A public app file is available on older engines too. HEAD avoids transferring its bytes or generating
    // unauthenticated pairing failures. Any completed response proves liveness without changing phone approval.
    probe: async (live, signal) => {
      const response = await exchange(live, requestOf("/icons/favicon.ico", { method: "HEAD" }, {}), signal);
      await response.arrayBuffer();
    },
    retire: lose,
    onState,
    probeOnWake,
  });
  // Enforce home-network mode here too, as every function that talks to the home computer does.
  function requireHome() {
    if (!IS_MULTIVISTA && !IS_JOINING_DIRECTLY && !IS_COMPUTER_PAGE) throw new Error("Home-network mode required");
  }
  // A returning viewer can start the handshake while its page and service worker are loading.
  async function prepare() {
    requireHome();
    await recovery.get();
  }
  async function retryNow() {
    requireHome();
    await recovery.retryNow();
  }
  async function directFetch(path, init = {}) {
    requireHome();
    const request = requestOf(path, init, headers);
    const live = init.keepalive && recovery.connected();
    return exchange(live || (await recovery.get()), request, init.signal);
  }
  // Closes the channel; the next request opens another.
  return { kind: "direct", fetch: directFetch, prepare, retryNow, close: recovery.close };
}
