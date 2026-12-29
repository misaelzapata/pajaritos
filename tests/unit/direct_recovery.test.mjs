// Regression coverage for an engine restart that leaves the browser's data channel apparently open, and for waking
// during an opening attempt or retry backoff. A controllable clock keeps the checks independent of wall-clock waits.
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import "./app_modules.mjs";
import { installBrowserFixture } from "./browser_fixture.mjs";

installBrowserFixture();
const env = await import("../../app/js/core/env.js");
const { initJoining } = await import("../../app/js/multivista/joining.js");
const { storeDirectHome } = await import("../../app/js/multivista/direct-home.js");
const { createDirectTransport } = await import("../../app/js/multivista/transport/direct.js");
const { openChannel } = await import("../../app/js/multivista/transport/direct-session.js");
const protocol = await import("../../app/js/protocol/multivista.js");
const { useTransport } = await import("../../app/js/multivista/transport/transport.js");
const { SAME_ORIGIN_TRANSPORT } = await import("../../app/js/multivista/transport/same-origin.js");
const { KIND, decodeFrame, encodeFrame, encodeJSONFrame, payloadJSON } =
  await import("../../app/js/multivista/transport/frames.js");
const HOME = { address: "192.168.1.37", udpPort: 8793, fingerprint: "x".repeat(43) };
const settle = async () => {
  for (let step = 0; step < 20; step++) await Promise.resolve();
};

class BrowserEvents extends EventTarget {
  listeners = new Map();
  addEventListener(type, callback, options) {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type).add(callback);
    super.addEventListener(type, callback, options);
  }
  removeEventListener(type, callback, options) {
    this.listeners.get(type)?.delete(callback);
    super.removeEventListener(type, callback, options);
  }
  get listenerCount() {
    return [...this.listeners.values()].reduce((total, listeners) => total + listeners.size, 0);
  }
}

function clock(t) {
  let now = 100_000;
  let next = 1;
  const timers = new Map();
  t.mock.method(Date, "now", () => now);
  t.mock.method(globalThis, "setTimeout", (callback, delay = 0) => {
    const id = next++;
    timers.set(id, { at: now + Math.max(0, delay), callback });
    return id;
  });
  t.mock.method(globalThis, "clearTimeout", (id) => timers.delete(id));
  return {
    timers,
    async tick(milliseconds) {
      const end = now + milliseconds;
      for (;;) {
        const [id, timer] = [...timers].sort((left, right) => left[1].at - right[1].at)[0] || [];
        if (!timer || timer.at > end) break;
        now = timer.at;
        timers.delete(id);
        timer.callback();
        await settle();
      }
      now = end;
      await settle();
    },
  };
}

class EngineChannel extends EventTarget {
  constructor() {
    super();
    Object.assign(this, {
      alive: true,
      closed: false,
      bufferedAmount: 0,
      requests: new Map(),
      probes: [],
      pendingProbes: [],
    });
  }
  reply(data) {
    queueMicrotask(() => this.dispatchEvent(new MessageEvent("message", { data: data.buffer })));
  }
  send(data) {
    if (this.closed) throw new Error("The channel is closed");
    if (!this.alive) return;
    const frame = decodeFrame(data);
    if (frame.kind === KIND.hello) return this.reply(encodeJSONFrame(KIND.hello, 0, { protocol: 1 }));
    if (frame.kind === KIND.request) this.requests.set(frame.stream, payloadJSON(frame));
    if (frame.kind !== KIND.end) return;
    const request = this.requests.get(frame.stream);
    if (request.target === "/held") return;
    if (request.target === "/icons/favicon.ico") {
      this.probes.push(request);
      if (this.probeMode === "reset") return this.reply(encodeFrame(KIND.reset, frame.stream));
      if (this.probeMode === "hold") return this.pendingProbes.push(frame.stream);
    }
    const status =
      request.target === "/icons/favicon.ico" ? (this.probeStatus ?? 200) : request.target === "/revoked" ? 401 : 204;
    this.reply(encodeJSONFrame(KIND.answer, frame.stream, { status, headers: [] }));
    this.reply(encodeFrame(KIND.end, frame.stream));
  }
  releaseProbes() {
    this.probeMode = "";
    for (const stream of this.pendingProbes.splice(0)) {
      this.reply(encodeJSONFrame(KIND.answer, stream, { status: this.probeStatus ?? 200, headers: [] }));
      this.reply(encodeFrame(KIND.end, stream));
    }
  }
  close() {
    if (this.closed) return;
    this.closed = true;
    this.dispatchEvent(new Event("close"));
  }
}

let page;
let browser;
beforeEach(() => {
  installBrowserFixture();
  page = new BrowserEvents();
  page.visibilityState = "visible";
  browser = new BrowserEvents();
  globalThis.document = page;
  globalThis.window = browser;
  location.hostname = "pajaritos.local";
  location.search = "?diag";
  location.hash = "";
  env.initPrivateHost();
  env.initMultivistaMode();
});

function standIn(t, options = {}) {
  const channels = [];
  const states = [];
  const transport = createDirectTransport(HOME, {
    headers: { "X-Pajaritos-Admin": "private-admin-credential" },
    onState: (state) => states.push(state),
    probeOnWake: options.probeOnWake,
    open:
      options.open ||
      (async () => {
        const channel = new EngineChannel();
        channels.push(channel);
        return { channel, close: () => channel.close() };
      }),
  });
  t.after(() => transport.close());
  return { transport, channels, states };
}

test("an engine restart with an apparently open channel releases held polls and reconnects without another request", async (t) => {
  const time = clock(t);
  const { transport, channels } = standIn(t);
  await transport.fetch("/ready");
  const held = assert.rejects(transport.fetch("/held"), /channel closed/);
  await settle();
  channels[0].alive = false;
  await time.tick(7100);
  await held;
  assert.equal(channels[0].closed, true, "the stale peer was closed");
  assert.equal(channels.length, 2, "the connection was replaced without a reload or a caller retry");
  assert.equal((await transport.fetch("/ready")).status, 204);
});

test("a slow probe and foreground changes keep an active computer request alive", async (t) => {
  const time = clock(t);
  const { transport, channels } = standIn(t);
  await transport.fetch("/ready");
  const channel = channels[0];
  channel.probeMode = "hold";
  const held = transport.fetch("/held").catch(() => null);
  await time.tick(5500);
  assert.equal(channel.closed, false, "a short engine stall is recoverable");
  for (let i = 0; i < 3; i++) {
    page.visibilityState = "hidden";
    page.dispatchEvent(new Event("visibilitychange"));
    page.visibilityState = "visible";
    page.dispatchEvent(new Event("visibilitychange"));
    browser.dispatchEvent(new Event("online"));
    await time.tick(50);
  }
  channel.releaseProbes();
  const [stream] = [...channel.requests].find(([, request]) => request.target === "/held");
  channel.reply(encodeJSONFrame(KIND.answer, stream, { status: 204, headers: [] }));
  channel.reply(encodeFrame(KIND.end, stream));
  assert.equal((await held)?.status, 204);
  assert.equal(channels.length, 1);
});

test("an idle connection uses a public legacy-compatible HEAD without pairing-check 401 noise", async (t) => {
  const time = clock(t);
  localStorage.setItem("pajaritos-pairing-token", "kept-token");
  const { transport, channels } = standIn(t);
  await transport.fetch("/ready");
  await time.tick(60000);
  assert.equal(channels.length, 1);
  const requests = [...channels[0].requests.values()];
  assert.equal(requests.filter(({ target }) => target.startsWith("/_pairing/check")).length, 0);
  assert.ok(channels[0].probes.length > 1);
  assert.equal(requests.length, channels[0].probes.length + 1, "one application request and only idle probes");
  assert.equal(channels[0].probes[0].method, "HEAD");
  assert.equal(channels[0].probes[0].target, "/icons/favicon.ico");
  assert.deepEqual(channels[0].probes[0].headers, [], "the transport does not put credentials in its liveness probe");
  assert.equal(localStorage.getItem("pajaritos-pairing-token"), "kept-token");
});

for (const status of [401, 404, 405]) {
  test(`a legacy ${status} health response cannot revoke a phone whose authenticated requests work`, async (t) => {
    const time = clock(t);
    const { transport, channels } = standIn(t);
    let refused = 0;
    useTransport(transport);
    protocol.storePairingToken("existing-old-engine-token");
    protocol.onTokenRefused(() => {
      refused++;
    });
    t.after(() => {
      protocol.onTokenRefused(() => {});
      useTransport(SAME_ORIGIN_TRANSPORT);
    });
    assert.equal((await protocol.multivistaFetch("/ready")).status, 204);
    channels[0].probeStatus = status;
    page.visibilityState = "hidden";
    page.dispatchEvent(new Event("visibilitychange"));
    await time.tick(6000);
    assert.equal((await protocol.multivistaFetch("/ready")).status, 204);
    assert.equal(channels.length, 1);
    assert.ok(channels[0].probes.length > 0);
    assert.equal(refused, 0, "a transport health reply never enters authenticated pairing policy");
    assert.equal(protocol.pairingToken(), "existing-old-engine-token");
    assert.equal((await protocol.multivistaFetch("/revoked")).status, 401);
    assert.equal(refused, 1, "an actual authenticated rejection still reports revocation");
  });
}

test("a probe queued behind a slow but draining upload keeps the live connection", async (t) => {
  const time = clock(t);
  const { transport, channels } = standIn(t);
  await transport.fetch("/ready");
  const channel = channels[0];
  channel.probeMode = "hold";
  channel.bufferedAmount = 8 * 1024 * 1024;
  await time.tick(2000);
  assert.equal(channel.pendingProbes.length, 1);
  for (let second = 0; second < 7; second++) {
    channel.bufferedAmount -= 256 * 1024;
    await time.tick(1000);
    assert.equal(channel.closed, false, "actual outgoing queue progress keeps the upload alive");
  }
  channel.releaseProbes();
  await settle();
  assert.equal(channels.length, 1);
  assert.equal((await transport.fetch("/ready")).status, 204);
});

test("adding bytes to a stalled upload queue does not prevent stale connection replacement", async (t) => {
  const time = clock(t);
  const { transport, channels } = standIn(t);
  await transport.fetch("/ready");
  const channel = channels[0];
  channel.probeMode = "hold";
  channel.bufferedAmount = 2 * 1024 * 1024;
  await time.tick(2000);
  for (let second = 0; second < 6; second++) {
    channel.bufferedAmount += 64 * 1024;
    await time.tick(1000);
  }
  assert.equal(channel.closed, true);
  assert.equal(channels.length, 2, "a stalled queue is replaced even if callers keep enqueuing data");
});

test("a valid busy reset of the probe proves liveness and preserves held requests", async (t) => {
  const time = clock(t);
  const { transport, channels } = standIn(t);
  await transport.fetch("/ready");
  channels[0].probeMode = "reset";
  let settled = false;
  const held = transport
    .fetch("/held")
    .finally(() => {
      settled = true;
    })
    .catch(() => {});
  await settle();
  await time.tick(10_000);
  assert.equal(channels.length, 1);
  assert.equal(channels[0].closed, false);
  assert.equal(settled, false, "a busy probe does not cancel the real held request");
  transport.close();
  await held;
});

test("a healthy connection survives background and foreground events without cancelling requests", async (t) => {
  const time = clock(t);
  const { transport, channels } = standIn(t);
  await transport.fetch("/ready");
  page.visibilityState = "hidden";
  page.dispatchEvent(new Event("visibilitychange"));
  assert.equal((await transport.fetch("/ready")).status, 204);
  await time.tick(60_000);
  assert.equal((await transport.fetch("/ready")).status, 204);
  assert.equal(channels[0].closed, false);
  assert.equal(channels.length, 1, "a background camera retains its functioning session");
  page.visibilityState = "visible";
  page.dispatchEvent(new Event("visibilitychange"));
  browser.dispatchEvent(new Event("pageshow"));
  browser.dispatchEvent(new Event("online"));
  await time.tick(0);
  assert.equal(channels.length, 1, "the three wake events preserve the working connection");
  assert.equal((await transport.fetch("/ready")).status, 204);
});

test("a hidden camera reconnects after engine loss without waiting for visibility or another QR", async (t) => {
  const time = clock(t);
  const { transport, channels } = standIn(t);
  protocol.storePairingToken("retained-token");
  await transport.fetch("/ready");
  page.visibilityState = "hidden";
  page.dispatchEvent(new Event("visibilitychange"));
  channels[0].alive = false;
  await time.tick(7100);
  assert.equal(channels.length, 2);
  assert.equal((await transport.fetch("/ready")).status, 204);
  assert.equal(protocol.pairingToken(), "retained-token");
});

test("pagehide still suspends requests until pageshow restores the page", async (t) => {
  const time = clock(t);
  const { transport, channels } = standIn(t);
  await transport.fetch("/ready");
  page.visibilityState = "hidden";
  browser.dispatchEvent(new Event("pagehide"));
  assert.equal(channels[0].closed, true);
  await assert.rejects(transport.fetch("/ready"), /away/);
  await time.tick(60000);
  assert.equal(channels.length, 1);
  page.visibilityState = "visible";
  browser.dispatchEvent(new Event("pageshow"));
  await time.tick(0);
  assert.equal((await transport.fetch("/ready")).status, 204);
  assert.equal(channels.length, 2);
});

// The browser's online flag can say offline while the home network works; the computer needs no internet.
test("the browser's offline flag never keeps the computer out of reach", async (t) => {
  const time = clock(t);
  const { transport, channels } = standIn(t);
  navigator.onLine = false;
  t.after(() => {
    navigator.onLine = true;
  });
  browser.dispatchEvent(new Event("offline"));
  assert.equal((await transport.fetch("/ready")).status, 204, "the first connection opens while the browser says offline");
  browser.dispatchEvent(new Event("offline"));
  await time.tick(60_000);
  assert.equal(channels[0].closed, false, "an offline event leaves a working connection open");
  assert.equal((await transport.fetch("/ready")).status, 204);
  assert.equal(channels.length, 1);
});

test("a lost computer is retried while the browser says it is offline", async (t) => {
  const time = clock(t);
  const { transport, channels } = standIn(t);
  await transport.fetch("/ready");
  navigator.onLine = false;
  t.after(() => {
    navigator.onLine = true;
  });
  browser.dispatchEvent(new Event("offline"));
  channels[0].alive = false;
  await time.tick(7100);
  assert.equal(channels.length, 2, "the connection was replaced without waiting for an online event");
  assert.equal((await transport.fetch("/ready")).status, 204);
});

for (const event of ["visibilitychange", "pageshow", "online"]) {
  test(`${event} bypasses retry backoff immediately`, async (t) => {
    const time = clock(t);
    let attempts = 0;
    const { transport } = standIn(t, {
      open: async () => {
        attempts++;
        throw new TypeError("Offline");
      },
    });
    await assert.rejects(transport.fetch("/ready"));
    await time.tick(2000);
    await time.tick(4000);
    assert.equal(attempts, 3);
    (event === "visibilitychange" ? page : browser).dispatchEvent(new Event(event));
    await time.tick(0);
    assert.equal(attempts, 4, "the pending eight-second backoff was cleared");
  });
}

test("pageshow preserves a join and an established channel unless pagehide suspended it", async (t) => {
  const time = clock(t);
  const channels = [];
  let finishOpening;
  let firstSignal;
  let attempts = 0;
  const { transport } = standIn(t, {
    open: (home, { signal }) => {
      attempts++;
      const channel = new EngineChannel();
      channels.push(channel);
      const opened = { channel, close: () => channel.close() };
      if (attempts > 1) return Promise.resolve(opened);
      firstSignal = signal;
      return new Promise((resolve) => {
        finishOpening = () => resolve(opened);
      });
    },
  });
  const joining = transport.fetch("/ready");
  await settle();
  const initial = new Event("pageshow");
  Object.defineProperty(initial, "persisted", { value: false });
  browser.dispatchEvent(initial);
  await time.tick(0);
  assert.equal(attempts, 1);
  assert.equal(firstSignal.aborted, false, "normal page loading must not cancel the QR request");
  finishOpening();
  assert.equal((await joining).status, 204);
  const restored = new Event("pageshow");
  Object.defineProperty(restored, "persisted", { value: true });
  browser.dispatchEvent(restored);
  await time.tick(0);
  assert.equal(attempts, 1);
  assert.equal(channels[0].closed, false);
  assert.equal((await transport.fetch("/ready")).status, 204);
});

test("a same-computer renewal survives both foreground events while its hello waits for the next task", async (t) => {
  const time = clock(t);
  const channels = [], checks = [], tokens = [], paired = [];
  let starts = 0, refusals = 0, screen;
  const element = () => ({
    focus() {}, append() {}, setAttribute() {}, contains: (child) => child === screen,
    querySelector: element, classList: { add() {}, remove() {} }, style: { removeProperty() {} },
  });
  page.createElement = element;
  page.getElementById = (id) => id === "joining-screen" ? screen : element();
  page.body = { children: [], append(node) { this.children.push(node); screen = node; } };
  t.mock.method(globalThis, "addEventListener", browser.addEventListener.bind(browser));
  location.hostname = "pajaritos.app";
  location.search = "";
  storeDirectHome(HOME);
  protocol.storePairingToken("original");
  env.initPrivateHost();
  env.initMultivistaMode();
  assert.equal(env.DIRECT_HOME.fingerprint, HOME.fingerprint);

  class PairingChannel extends EngineChannel {
    send(data) {
      const frame = decodeFrame(data);
      if (frame.kind === KIND.hello && channels.length > 1) {
        // WebRTC answers from a later task, after a queued foreground recovery can run.
        return setTimeout(() => {
          if (!this.closed) super.send(data);
        }, 0);
      }
      const request = this.requests.get(frame.stream);
      if (frame.kind !== KIND.end || request?.target !== "/_pairing/check") return super.send(data);
      const status = checks.length % 2 ? 401 : 200;
      checks.push(status);
      tokens.push(new Headers(request.headers).get("authorization"));
      this.reply(encodeJSONFrame(KIND.answer, frame.stream, { status, headers: [] }));
      const body = { state: status === 200 ? "paired" : "revoked", computer: "A" };
      this.reply(encodeJSONFrame(KIND.body, frame.stream, body));
      this.reply(encodeFrame(KIND.end, frame.stream));
    }
  }
  const { transport } = standIn(t, {
    open: async () => {
      const channel = new PairingChannel();
      channels.push(channel);
      return { channel, close: () => channel.close() };
    },
  });
  useTransport(transport);
  t.after(() => {
    protocol.onTokenRefused(() => {});
    useTransport(SAME_ORIGIN_TRANSPORT);
  });
  await initJoining(() => starts++, "v149", {
    paired: (computer) => paired.push(computer),
    refused: () => refusals++,
  });
  const restore = () => browser.dispatchEvent(Object.assign(new Event("pageshow"), { persisted: true }));
  const visible = () => page.dispatchEvent(new Event("visibilitychange"));
  for (const [index, events] of [[restore, visible], [visible, restore]].entries()) {
    assert.equal((await protocol.multivistaFetch("_pairing/check")).status, 401);
    assert.equal(channels[index].closed, true);
    assert.equal(screen.hidden, false);
    for (const emit of events) emit();
    await time.tick(0);
    assert.equal(channels.length, index + 1, "foreground events cannot retry a denied token");
    protocol.storePairingToken("renewed-" + index);
    for (const emit of events) emit();
    await settle();
    await time.tick(0);
    await settle();
    assert.deepEqual(checks, index ? [200, 401, 200, 401, 200] : [200, 401, 200]);
    assert.equal(channels.length, index + 2);
    assert.equal(channels.at(-1).closed, false);
    assert.equal(screen.hidden, true);
    assert.equal(starts, 0);
  }
  assert.equal(refusals, 2);
  assert.deepEqual(paired, ["A", "A", "A"]);
  assert.deepEqual(tokens, ["original", "original", "renewed-0", "renewed-0", "renewed-1"].map((v) => "Bearer " + v));
});

test("pagehide still suspends a fresh reopening in the middle of its hello", async (t) => {
  const time = clock(t);
  const channels = [];
  const { transport } = standIn(t, {
    open: async () => {
      const channel = new EngineChannel();
      if (channels.length === 1) channel.alive = false;
      channels.push(channel);
      return { channel, close: () => channel.close() };
    },
  });
  await transport.prepare();
  transport.close();
  const interrupted = assert.rejects(transport.fetch("/ready"), { name: "AbortError" });
  await settle();
  page.dispatchEvent(new Event("visibilitychange"));
  await time.tick(0);
  assert.equal(channels.length, 2);
  assert.equal(channels[1].closed, false);
  browser.dispatchEvent(new Event("pagehide"));
  await interrupted;
  assert.equal(channels[1].closed, true);
  assert.equal(time.timers.size, 0);
  browser.dispatchEvent(new Event("pageshow"));
  await time.tick(0);
  assert.equal((await transport.fetch("/ready")).status, 204);
  assert.equal(channels.length, 3);
});


test("online cancels an opening attempt and a late old result cannot replace the new connection", async (t) => {
  const time = clock(t);
  let finishOld;
  let oldSignal;
  let attempts = 0;
  const oldChannel = new EngineChannel();
  const newChannel = new EngineChannel();
  const { transport, states } = standIn(t, {
    open: (home, { signal }) => {
      attempts++;
      if (attempts === 1) {
        oldSignal = signal;
        return new Promise((resolve) => {
          finishOld = resolve;
        });
      }
      return Promise.resolve({ channel: newChannel, close: () => newChannel.close() });
    },
  });
  const initial = transport.fetch("/ready");
  const initialRejected = assert.rejects(initial, { name: "AbortError" });
  await settle();
  browser.dispatchEvent(new Event("online"));
  await time.tick(0);
  assert.equal(oldSignal.aborted, true);
  assert.equal(attempts, 2);
  await initialRejected;
  finishOld({ channel: oldChannel, close: () => oldChannel.close() });
  await settle();
  assert.equal(oldChannel.closed, true, "a late peer from the superseded attempt is retired");
  assert.equal(newChannel.closed, false);
  assert.equal(states.at(-1), "connected");
  assert.equal((await transport.fetch("/ready")).status, 204);
});

test("a late rejection from a replaced attempt cannot apply backoff to its successor", async (t) => {
  const time = clock(t);
  let failOld;
  let attempts = 0;
  const channels = [];
  const { transport, states } = standIn(t, {
    open: () => {
      attempts++;
      if (attempts === 1)
        return new Promise((resolve, reject) => {
          failOld = reject;
        });
      const channel = new EngineChannel();
      channels.push(channel);
      return Promise.resolve({ channel, close: () => channel.close() });
    },
  });
  const first = assert.rejects(transport.fetch("/ready"), { name: "AbortError" });
  await settle();
  browser.dispatchEvent(new Event("pageshow"));
  await time.tick(0);
  await first;
  failOld(new TypeError("A late opening failure"));
  await settle();
  assert.equal(states.at(-1), "connected");
  channels[0].close();
  await time.tick(0);
  assert.equal(attempts, 3, "the next attempt starts without the discarded failure backoff");
  assert.equal((await transport.fetch("/ready")).status, 204);
});

test("a wake cancels the hello wait on an opened channel immediately", async (t) => {
  const time = clock(t);
  const channels = [];
  const { transport } = standIn(t, {
    open: async () => {
      const channel = new EngineChannel();
      if (!channels.length) channel.alive = false;
      channels.push(channel);
      return { channel, close: () => channel.close() };
    },
  });
  const pending = assert.rejects(transport.fetch("/ready"), { name: "AbortError" });
  await settle();
  browser.dispatchEvent(new Event("online"));
  await time.tick(0);
  await pending;
  assert.equal(channels[0].closed, true);
  assert.equal(channels.length, 2);
  assert.equal((await transport.fetch("/ready")).status, 204);
});

test("closing removes lifecycle listeners, timers and the peer, and a subsequent fetch can start again", async (t) => {
  const time = clock(t);
  const { transport, channels } = standIn(t);
  await transport.fetch("/ready");
  transport.close();
  assert.equal(page.listenerCount + browser.listenerCount, 0);
  assert.equal(time.timers.size, 0);
  assert.equal(channels[0].closed, true);
  browser.dispatchEvent(new Event("online"));
  await time.tick(60_000);
  assert.equal(channels.length, 1);
  await transport.fetch("/ready");
  assert.equal(channels.length, 2);
});

function browserPeer(t, shouldOpen = false) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, "RTCPeerConnection");
  const peers = [];
  class Peer extends EventTarget {
    constructor() {
      super();
      this.channel = new EngineChannel();
      this.connectionState = "connecting";
      peers.push(this);
    }
    createDataChannel() {
      return this.channel;
    }
    async createOffer() {
      return { sdp: "v=0\r\na=ice-pwd:Kf3uQ8x0vTz1yLmN5pRs7wBc\r\na=mid:0\r\n" };
    }
    async setLocalDescription(description) {
      this.localDescription = description;
    }
    async setRemoteDescription() {
      if (shouldOpen) queueMicrotask(() => this.channel.dispatchEvent(new Event("open")));
    }
    close() {
      if (this.connectionState === "closed") return;
      this.connectionState = "closed";
      this.channel.close();
      this.dispatchEvent(new Event("connectionstatechange"));
    }
  }
  Object.defineProperty(globalThis, "RTCPeerConnection", { value: Peer, configurable: true, writable: true });
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, "RTCPeerConnection", previous);
    else delete globalThis.RTCPeerConnection;
  });
  return peers;
}

test("cancelling an opening browser session closes its peer and clears the opening timer immediately", async (t) => {
  const time = clock(t);
  const peers = browserPeer(t);
  const controller = new AbortController();
  const reason = new DOMException("Wake replaced this attempt", "AbortError");
  const pending = assert.rejects(openChannel(HOME, { signal: controller.signal }), { name: "AbortError" });
  await settle();
  controller.abort(reason);
  await pending;
  assert.equal(peers[0].connectionState, "closed");
  assert.equal(time.timers.size, 0);
});

test("a browser peer failure after opening also closes the peer and its data channel", async (t) => {
  const time = clock(t);
  const peers = browserPeer(t, true);
  const opened = await openChannel(HOME);
  peers[0].connectionState = "failed";
  peers[0].dispatchEvent(new Event("connectionstatechange"));
  assert.equal(peers[0].connectionState, "closed");
  assert.equal(opened.channel.closed, true);
  assert.equal(time.timers.size, 0);
});

for (const stage of ["createOffer", "setLocalDescription", "setRemoteDescription"]) {
  test("the shared opening deadline also covers a stalled " + stage, async (t) => {
    const time = clock(t);
    const peers = browserPeer(t);
    let release;
    globalThis.RTCPeerConnection.prototype[stage] = function () {
      // An early channel event cannot make a pending browser promise safe to use.
      this.channel.dispatchEvent(new Event("open"));
      return new Promise((resolve) => {
        release = resolve;
      });
    };
    let result = "pending";
    const opening = openChannel(HOME).then(
      () => {
        result = "opened";
      },
      (error) => {
        result = error.message;
      },
    );
    await settle();
    assert.equal(typeof release, "function");
    await time.tick(14999);
    assert.equal(result, "pending");
    await time.tick(1);
    assert.equal(result, "The home computer did not answer");
    await opening;
    assert.equal(peers[0].connectionState, "closed");
    assert.equal(time.timers.size, 0);
    release({});
    await settle();
    if (stage === "createOffer") assert.equal(peers[0].localDescription, undefined);
  });
}

test("viewer wake checks immediately and never replaces an active probe timer", async (t) => {
  const time = clock(t);
  const { transport, channels } = standIn(t, { probeOnWake: true });
  await transport.prepare();
  const channel = channels[0];
  channel.probeMode = "hold";
  function wake() {
    page.dispatchEvent(new Event("visibilitychange"));
    browser.dispatchEvent(new Event("pageshow"));
    browser.dispatchEvent(new Event("online"));
  }
  wake();
  await time.tick(0);
  assert.equal(channel.probes.length, 1);
  assert.equal(channel.probes[0].method, "HEAD");
  await time.tick(800);
  wake();
  await time.tick(4199);
  assert.equal(channel.probes.length, 1);
  assert.equal(channel.closed, false);
  await time.tick(1);
  assert.equal(channel.closed, true);
  assert.equal(channels.length, 2);
  await transport.prepare();
  assert.equal(channels.length, 2);
});

test("a fresh viewer wake burst shares a probe and the default phone remains idle", async (t) => {
  const time = clock(t);
  const a = standIn(t, { probeOnWake: true });
  const b = standIn(t);
  await a.transport.prepare();
  await b.transport.prepare();
  for (const name of ["visibilitychange", "online", "pageshow"]) {
    (name === "visibilitychange" ? page : browser).dispatchEvent(new Event(name));
    await time.tick(50);
  }
  assert.equal(a.channels[0].probes.length, 1);
  assert.equal(b.channels[0].probes.length, 0);
  assert.equal(a.channels.length, 1);
  assert.equal(b.channels.length, 1);
});

test("explicit retry bypasses backoff once and cannot fan out or close a healthy channel", async (t) => {
  const time = clock(t);
  let attempts = 0;
  const channel = new EngineChannel();
  const { transport, states } = standIn(t, {
    open: async () => {
      if (!attempts++) throw new TypeError("no channel");
      return { channel, close: () => channel.close() };
    },
  });
  await assert.rejects(transport.prepare());
  await assert.rejects(transport.prepare());
  assert.equal(attempts, 1);
  await Promise.all([transport.retryNow(), transport.retryNow(), transport.prepare()]);
  await transport.retryNow();
  await time.tick(3000);
  assert.equal(attempts, 2);
  assert.equal(channel.closed, false);
  assert.equal((await transport.fetch("/ready")).status, 204);
  assert.deepEqual(states, ["connecting", "unreachable", "connecting", "connected"]);
  location.hostname = "pajaritos.app";
  env.initPrivateHost();
  env.initMultivistaMode();
  await assert.rejects(transport.retryNow(), /Home-network mode/);
  assert.equal(attempts, 2);
});
