// Open the computer connection independently of the viewer's layout and artwork.
import { initComputerPageMode } from "../../js/core/env.js";
import { readDirectLink, withoutDirectLink } from "../../js/multivista/direct-link.js";
import { sessionTransport, signIn, storedSession } from "./computer-session.js";

const WORKER_WAIT_MS = 10000;
const now = () => globalThis.performance?.now?.();

// A phone worker can control the first navigation. Only the viewer's own worker can relay engine requests.
export function startWorker(worker, script) {
  return new Promise((resolve) => {
    const finish = (ready) => {
      clearTimeout(timer);
      worker.removeEventListener("controllerchange", check);
      resolve(ready);
    };
    const check = () => {
      if (worker.controller?.scriptURL === script) finish(true);
    };
    const timer = setTimeout(() => finish(false), WORKER_WAIT_MS);
    worker.addEventListener("controllerchange", check);
    // A returning tab already has its relay. Checking the registration can continue in the background.
    check();
    try {
      worker.register(script).then(check, () => finish(false));
    } catch (error) {
      finish(false);
    }
  });
}

async function openSession(link, kept, controlled, observe) {
  if (link?.kind === "computer") {
    const signedIn = await signIn(link, undefined, controlled, observe());
    if (signedIn.session) return signedIn;
    // A link opened again can reuse this browser's session for the same computer only.
    if (kept?.home.fingerprint !== link.fingerprint)
      return { notice: signedIn.reason === "unreachable" ? "unreachable" : "codeSpent" };
  }
  return { session: kept, transport: sessionTransport(kept, observe()) };
}

async function connect(link, observe) {
  const kept = storedSession();
  if (link?.kind !== "computer" && !kept) return { notice: "none" };
  if (!navigator.serviceWorker) return { notice: "unreachable" };
  const script = new URL("sw.js", location.href).href;
  const controlled = startWorker(navigator.serviceWorker, script);
  const result = await openSession(link, kept, controlled, observe);
  if (result.notice) return result;
  if ((await controlled) && navigator.serviceWorker.controller?.scriptURL === script) return result;
  result.transport.close();
  return { notice: "unreachable", retrySession: result.session };
}

let opening;
// The first packet and the completed page share one attempt, even if both reach it in the same turn.
export function prepareMultivista() {
  if (opening) return opening;
  const modulesAt = now();
  initComputerPageMode();
  const link = readDirectLink(location.hash || "");
  if (location.hash)
    history.replaceState(history.state, "", location.pathname + location.search + withoutDirectLink(location.hash));
  let generation = 0;
  let changed;
  let current;
  let channel;
  // Sign-in can fall back to a kept session. Late transitions of the first transport
  // do not belong to the second one. A fast opening may also precede the first paint.
  function observe() {
    const id = ++generation;
    let connectingAt;
    current = undefined;
    channel = undefined;
    return (state) => {
      if (id !== generation) return;
      // Remember the actual opening even when the UI attaches after the channel is ready.
      if (state === "connected") channel = { connectingAt, openedAt: now() };
      connectingAt = state === "connecting" ? now() : undefined;
      current = state;
      changed?.(state, channel);
    };
  }
  opening = {
    modulesAt,
    signingIn: link?.kind === "computer",
    listen(callback) {
      changed = callback;
      if (current) changed?.(current, channel);
    },
  };
  // An unexpected failure still offers the retry that a kept session allows.
  opening.result = connect(link, observe).catch(() => ({ notice: "unreachable", retrySession: storedSession() }));
  return opening;
}

// Only elapsed times cross into the local console. Older transports can omit a state entirely.
function viewerData(began, modulesAt, channel, home) {
  const dataAt = now();
  if (!Number.isFinite(dataAt)) return;
  const { connectingAt, openedAt } = channel;
  if (channel.replacement) {
    if (Number.isFinite(openedAt) && dataAt >= openedAt)
      console.info(`viewer: channel replaced, first data ${Math.round(dataAt - openedAt)} ms after it opened`);
    return;
  }
  const parts = [];
  if (Number.isFinite(began) && began >= 0) {
    parts.push(`document ${Math.round(began)} ms`);
    if (Number.isFinite(modulesAt) && modulesAt >= began) parts.push(`modules ${Math.round(modulesAt - began)} ms`);
  }
  if (Number.isFinite(connectingAt) && Number.isFinite(openedAt) && openedAt >= connectingAt)
    parts.push(`channel ${Math.round(openedAt - connectingAt)} ms`);
  parts.push(`first data ${Math.round(dataAt)} ms`);
  const summary = "viewer: " + parts.join(" · ");
  if (!home) {
    console.info(summary);
    return;
  }
  return () => {
    const paintedAt = now();
    if (Number.isFinite(paintedAt) && paintedAt >= dataAt)
      console.info(`${summary} · home painted ${Math.round(paintedAt)} ms`);
  };
}

// Relay permission and channel health are different. A replacement must not sign out a
// browser, and opening a channel must not hide an error until status really answers.
export function followConnection(opening, transport, { relay, feedback, began }) {
  let live = true;
  let failed = false;
  let reached = false;
  let sequence = 0;
  let retrying = false;
  let channel = {};
  function unavailable() {
    if (!live) return;
    failed = true;
    feedback?.failed(retry);
  }
  async function retry() {
    if (!live || retrying || !relay.connected) return;
    retrying = true;
    const before = sequence;
    try {
      if (transport.retryNow) await transport.retryNow();
      else await transport.prepare?.();
      if (!live || !relay.connected || sequence !== before) return;
      relay.waiting = false;
      relay.refresh?.();
    } catch {
      unavailable();
    } finally {
      retrying = false;
    }
  }
  relay.failed = unavailable;
  relay.answered = (home = false, requestedChannel) => {
    if (!live || !relay.connected || relay.waiting) return;
    if (requestedChannel !== undefined && requestedChannel !== sequence) return;
    failed = false;
    feedback?.hide();
    if (!channel) return;
    if (!channel.answered) {
      channel.answered = true;
      if (relay.debugEnabled?.() === true) channel.paint = viewerData(began, opening.modulesAt, channel, home);
    }
    if (!channel.paint) return;
    if (!home || relay.debugEnabled?.() !== true) {
      channel.paint = null;
      return;
    }
    const answered = channel;
    return () => {
      if (!live || !relay.connected || relay.waiting || channel !== answered || relay.debugEnabled?.() !== true) return;
      answered.paint?.();
      answered.paint = null;
    };
  };
  opening.listen?.((state, times) => {
    if (!live) return;
    if (state === "connected") {
      const replacing = reached || relay.waiting;
      channel = { ...times, replacement: reached };
      reached = true;
      relay.channelSequence = ++sequence;
      relay.waiting = false;
      // The first authorized poll belongs to relay.ready. A pending healthy request
      // could already be waiting on this same channel.
      if (relay.connected && replacing) relay.refresh?.();
      return;
    }
    channel = null;
    if (state === "connecting") {
      if (reached && !failed) feedback?.reconnecting();
      return;
    }
    relay.waiting = true;
    relay.interrupted?.();
    if (state === "closed" && !failed) feedback?.reconnecting();
    else unavailable();
  });
  return () => {
    live = false;
    opening.listen?.(null);
    feedback?.stop();
  };
}
