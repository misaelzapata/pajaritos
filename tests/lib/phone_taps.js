// Loaded before the phone app, in an isolated context with all HTTP requests intercepted.
// A fake direct peer answers the actual app's frames. No system media or ICE calls are made.
function installPhoneTaps(home) {
  const test = globalThis.phoneTaps = {
    errors: [], gaps: [], taps: [], visits: [], mediaMode: "deny", mediaRequests: 0,
    disconnect: 503, hold: false, peers: 0, seen: new Set(),
  };
  // The harness blocks service workers. A blocked Playwright registration can
  // resolve to undefined, unlike a browser denial. Exercise the real failure
  // branch so that waking the tab never calls update on a phantom registration.
  test.blockedRegistrations = [];
  if (navigator.serviceWorker) {
    Object.defineProperty(navigator.serviceWorker, "register", {
      configurable: true,
      value: async (path) => {
        test.blockedRegistrations.push(String(path));
        throw new DOMException("Registration blocked by test", "SecurityError");
      },
    });
  }
  // Use the entry point the page actually loaded, including its release directory.
  test.importModule = (name) => {
    const entry = document.querySelector('script[type="module"][src$="js/main.js"]');
    return import(new URL(name, entry.src).href);
  };
  globalThis.addEventListener("unhandledrejection", (event) => test.errors.push(String(event.reason)));
  let previous = performance.now();
  setInterval(() => {
    const now = performance.now();
    if (!document.hidden && now - previous > 300) {
      test.gaps.push({ at: Math.round(previous), elapsed: Math.round(now - previous), action: test.action });
    }
    previous = now;
  }, 50);
  const controls = "button,a[href],select,input:not([type=hidden]),summary,textarea,[role=button],[role=tab],[role=option]";
  test.inspect = () => {
    for (const el of document.querySelectorAll(controls)) {
      if (!el.getClientRects().length || el.closest("[inert]")) continue;
      const parent = el.parentElement?.closest("[id]");
      const key = el.id ? "#" + el.id : (parent ? "#" + parent.id + " " : "") + el.localName;
      test.seen.add(key);
    }
  };
  test.arm = (element, action) => {
    test.action = action;
    test.element = element;
    test.began = performance.now();
    test.event = null;
    test.down = null;
  };
  function firstContact(event) {
    if (event.isTrusted && test.down === null && test.element?.contains(event.target)) test.down = performance.now();
  }
  for (const type of ["pointerdown", "touchstart"])
    document.addEventListener(type, firstContact, { capture: true, passive: true });
  document.addEventListener("click", (event) => {
    if (test.element?.contains(event.target) && !test.event) {
      test.event = { trusted: event.isTrusted, at: performance.now() };
    }
  }, true);
  test.painted = () => new Promise((resolve) => {
    requestAnimationFrame(() => requestAnimationFrame(() => {
      const now = performance.now();
      const record = { action: test.action, trusted: !!test.event?.trusted,
        totalMs: Math.round(now - test.began),
        downToClickMs: test.down !== null && test.event ? Math.round(test.event.at - test.down) : null,
        inputToPaintMs: test.down !== null ? Math.round(now - test.down) : null,
        afterClickMs: test.event ? Math.round(now - test.event.at) : null };
      test.taps.push(record);
      test.action = null;
      test.element = null;
      test.inspect();
      resolve(record);
    }));
  });
  const media = {
    async enumerateDevices() { return []; },
    addEventListener() {}, removeEventListener() {},
    async getUserMedia() {
      test.mediaRequests++;
      if (test.mediaMode === "hold") return new Promise(() => {});
      throw new DOMException("Synthetic refusal", "NotAllowedError");
    },
  };
  Object.defineProperty(navigator, "mediaDevices", { configurable:true, value:media });
  const text = new TextDecoder();
  class Peer extends EventTarget {
    createDataChannel() {
      test.peers++;
      const channel = this.channel = Object.assign(new EventTarget(), { bufferedAmount: 0, readyState: "connecting" });
      const pending = new Map();
      function reply(kind, stream, data) {
        const payload = data === undefined ? new Uint8Array() : new TextEncoder().encode(JSON.stringify(data));
        const bytes = new Uint8Array(5 + payload.length);
        bytes[0] = kind;
        new DataView(bytes.buffer).setUint32(1, stream);
        bytes.set(payload, 5);
        queueMicrotask(() => channel.dispatchEvent(new MessageEvent("message", {data:bytes.buffer})));
      }
      channel.send = (message) => {
        const bytes = message instanceof Uint8Array ? message : new Uint8Array(message);
        const id = new DataView(bytes.buffer, bytes.byteOffset).getUint32(1);
        const kind = bytes[0];
        if (kind === 1) return reply(1, id, {protocol:1, engine:"test"});
        if (kind === 2) pending.set(id, JSON.parse(text.decode(bytes.subarray(5))));
        if (kind === 6) pending.delete(id);
        if (kind !== 5 || !pending.has(id)) return;
        const head = pending.get(id);
        pending.delete(id);
        const path = head.target.split("?")[0];
        const disconnect = path === "/_pairing/disconnect";
        test.visits.push({ method:head.method, path });
        if (disconnect && test.hold) return;
        const status = path === "/_pairing/check" && test.denyCheck ? 401 : disconnect ? test.disconnect : 200;
        const body = path === "/_pairing/check" ? {state:"paired",computer:"Synthetic computer"} : {};
        reply(3, id, {status, headers:[["content-type","application/json"]]});
        if (status !== 204) reply(4, id, body);
        reply(5, id);
      };
      return channel;
    }
    async createOffer() {
      return {type:"offer", sdp:"a=ice-pwd:" + "x".repeat(24) + "\r\na=mid:0\r\n"};
    }
    async setLocalDescription(offer) { this.localDescription = offer; }
    async setRemoteDescription() {
      this.channel.readyState = "open";
      this.channel.dispatchEvent(new Event("open"));
    }
    close() {
      if (!this.channel || this.channel.readyState === "closed") return;
      this.channel.readyState = "closed";
      this.channel.dispatchEvent(new Event("close"));
    }
  }
  Object.defineProperty(globalThis, "RTCPeerConnection", { configurable:true, value:Peer });
  test.isolated = () => navigator.mediaDevices === media && globalThis.RTCPeerConnection === Peer;
  if (!test.isolated()) throw new Error("Mobile test requires synthetic media and RTC");
  if (home && !sessionStorage.getItem("phone-test-initialized")) {
    localStorage.setItem("pajaritos-direct-home", JSON.stringify(home));
    localStorage.setItem("pajaritos-pairing-token", "synthetic");
    localStorage.setItem("pajaritos-tour", "1");
    sessionStorage.setItem("phone-test-initialized", "1");
  }
}
