// The service worker at the root (site/sw.js), which replaces the app's from v129: it takes over the way a new version
// of the app does, then removes the old copy's files, unregisters itself and reloads the old copy's pages.
import { afterEach, describe, expect, it, vi } from "vitest";

const ORIGIN = "https://pajaritos.app";

// A message channel whose second port delivers straight to the first.
class Channel {
  constructor() {
    this.port1 = { onmessage: null };
    this.port2 = { postMessage: (data) => this.port1.onmessage?.({ data }) };
  }
}

// An open page at `path` that answers the app's question as `answer` ("idle", "busy" or "silent").
function openPage(path, answer = "idle") {
  const page = {
    url: ORIGIN + path,
    answer,
    asked: [],
    navigate: vi.fn(async () => page),
    postMessage(message, [port]) {
      page.asked.push(message.type);
      if (page.answer !== "silent") port.postMessage({ type: "may-update", busy: page.answer === "busy" });
    },
  };
  return page;
}

// Loads the worker into a scope with `pages` open and `files` cached ({ cache name: [address, …] }).
async function startWorker({ pages = [], files = {} } = {}) {
  vi.resetModules();
  const listeners = {};
  const order = [];
  const stores = new Map(Object.entries(files).map(([name, addresses]) => [name, new Set(addresses)]));
  const scope = {
    addEventListener: (type, listener) => (listeners[type] = listener),
    skipWaiting: vi.fn(async () => order.push("skipWaiting")),
    registration: { unregister: vi.fn(async () => order.push("unregister")) },
    clients: { claim: vi.fn(async () => order.push("claim")), matchAll: vi.fn(async () => pages) },
  };
  vi.stubGlobal("self", scope);
  vi.stubGlobal("location", { origin: ORIGIN });
  vi.stubGlobal("MessageChannel", Channel);
  vi.stubGlobal("caches", {
    keys: async () => [...stores.keys()],
    open: async (name) => ({
      keys: async () => [...stores.get(name)].map((url) => ({ url })),
      delete: async (request) => stores.get(name).delete(request.url),
    }),
  });
  await import("../../site/sw.js");
  for (const page of pages) page.navigate.mockImplementation(async () => order.push(`navigate ${page.url}`));
  return { listeners, scope, stores, order };
}

// Fires `listener` and waits for what it hands to waitUntil.
async function fire(listener, fields = {}) {
  const waits = [];
  listener({ ...fields, waitUntil: (promise) => waits.push(promise) });
  await Promise.all(waits);
}

// Asks the worker to take over, as an open copy of the app does, and returns its answer.
async function askToTakeOver(listeners) {
  const channel = new Channel();
  const answer = new Promise((resolve) => (channel.port1.onmessage = ({ data }) => resolve(data)));
  await fire(listeners.message, { data: { type: "activate-update" }, ports: [channel.port2] });
  return answer;
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("the worker at the root", () => {
  it("takes over at once when no copy of the app is open at the root", async () => {
    const elsewhere = [openPage("/app/", "busy"), openPage("/en/", "silent")];
    const { listeners, scope } = await startWorker({ pages: elsewhere });
    await fire(listeners.install);
    expect(scope.skipWaiting).toHaveBeenCalledOnce();
    expect(elsewhere.flatMap((page) => page.asked)).toEqual([]);
  });

  it("takes over at once when every open copy of the app is idle", async () => {
    const pages = [openPage("/"), openPage("/index.html")];
    const { listeners, scope } = await startWorker({ pages });
    await fire(listeners.install);
    expect(scope.skipWaiting).toHaveBeenCalledOnce();
    expect(pages.map((page) => page.asked)).toEqual([["may-update?"], ["may-update?"]]);
  });

  it("waits while a copy is watching, and takes over when that copy asks once it is idle", async () => {
    const watching = openPage("/", "busy");
    const { listeners, scope } = await startWorker({ pages: [watching, openPage("/")] });
    await fire(listeners.install);
    expect(scope.skipWaiting).not.toHaveBeenCalled();
    expect(await askToTakeOver(listeners)).toEqual({ type: "refused", reason: "busy" });
    watching.answer = "idle";
    expect(await askToTakeOver(listeners)).toEqual({ type: "activating" });
    expect(scope.skipWaiting).toHaveBeenCalledOnce();
  });

  it("counts a copy that does not answer as busy, as the app's own worker does", async () => {
    vi.useFakeTimers();
    const { listeners, scope } = await startWorker({ pages: [openPage("/", "silent")] });
    const install = fire(listeners.install);
    await vi.advanceTimersByTimeAsync(2000);
    await install;
    expect(scope.skipWaiting).not.toHaveBeenCalled();
  });

  it("ignores other messages", async () => {
    const { listeners, scope } = await startWorker({ pages: [openPage("/")] });
    await fire(listeners.message, { data: { type: "version?" }, ports: [] });
    await fire(listeners.message, { data: null, ports: [] });
    expect(scope.skipWaiting).not.toHaveBeenCalled();
  });

  it("removes only the old copy's files, unregisters, then reloads only the old copy's pages", async () => {
    const link = "/#i=AbC.dEf&e=1&a=192.168.1.20&u=8793&f=" + "x".repeat(43);
    const pages = [openPage(link), openPage("/index.html"), openPage("/app/"), openPage("/en/"), openPage("/_/dev/")];
    const { listeners, stores, order } = await startWorker({
      pages,
      files: {
        "pajaritos-v129": [`${ORIGIN}/`, `${ORIGIN}/js/main.js`, `${ORIGIN}/app/`, `${ORIGIN}/app/js/main.js`],
        "pajaritos-files": [`${ORIGIN}/models/birds.onnx`, `${ORIGIN}/app/models/birds.onnx`, `${ORIGIN}/_/dev/lib/a.js`],
        "pajaritos-finders": [`${ORIGIN}/models/buscador/deim-n-480-0123456789ab.onnx`],
      },
    });
    await fire(listeners.activate);

    expect(Object.fromEntries([...stores].map(([name, addresses]) => [name, [...addresses]]))).toEqual({
      "pajaritos-v129": [`${ORIGIN}/app/`, `${ORIGIN}/app/js/main.js`],
      "pajaritos-files": [`${ORIGIN}/app/models/birds.onnx`, `${ORIGIN}/_/dev/lib/a.js`],
      "pajaritos-finders": [],
    });
    expect(order).toEqual(["claim", "unregister", `navigate ${ORIGIN}${link}`, `navigate ${ORIGIN}/index.html`]);
    expect(pages[0].navigate).toHaveBeenCalledWith(`${ORIGIN}${link}`);
  });

  it("finishes even when a page cannot be reloaded", async () => {
    const page = openPage("/");
    const { listeners, scope } = await startWorker({ pages: [page] });
    page.navigate.mockRejectedValue(new TypeError("not controlled"));
    await fire(listeners.activate);
    expect(scope.registration.unregister).toHaveBeenCalledOnce();
  });
});
