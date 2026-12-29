// Multivista's service worker on the public site: the viewer asks the home computer with paths that start with "_"
// (its data, its pictures, its videos), as it does on the engine's own port. Here no server answers them, so this
// worker hands each such request to the page, which sends it over the direct mode's data channel
// (js/engine-relay.js) and gives back the answer.
// The page's own files and artwork come from the network first and are kept in an offline copy, so that the page
// still opens when the house has no internet: the computer is on the home network, which needs none.

// How long the page has to answer one request; a video's part takes the longest.
const ANSWER_WITHIN_MS = 60000;
// The kind of message the page answers.
const ENGINE_REQUEST = "pajaritos-engine-request";
// The kind of message the page sends with the files it loaded (js/offline-copy.js).
const OFFLINE_FILES = "pajaritos-viewer-files";
// The offline copy of this release. tools/bump_version.mjs writes the app's version here, so every release changes
// this file: the browser then installs the new worker, which drops the copies of older releases.
const OFFLINE_COPY = "multivista-v1.0.0-rc.1";
const isOfflineCopy = (name) => name.startsWith("multivista-v");
// How long a file waits for the network before a kept copy is used; a network that is down often hangs instead of
// failing at once.
const NETWORK_WAIT_MS = 4000;
// A page lists a few dozen files; anything beyond this is not a list of the viewer's own files.
const MOST_FILES = 400;

self.addEventListener("install", () => self.skipWaiting());
// Take the page that registered it at once, so its first requests already reach the computer.
self.addEventListener("activate", (event) => event.waitUntil(Promise.all([self.clients.claim(), dropOldCopies()])));

// Keeps this release's copy and the newest older one: a page that loaded just before this worker took over stored
// its files there, and the page must open from them until it is loaded again with the internet on.
async function dropOldCopies() {
  const older = (await caches.keys()).filter((name) => isOfflineCopy(name) && name !== OFFLINE_COPY);
  await Promise.all(older.slice(0, -1).map((name) => caches.delete(name)));
}

// The request's path as the engine names it ("_status?…"), or null for a file of the page itself.
function enginePath(url) {
  const scope = new URL(self.registration.scope);
  if (url.origin !== scope.origin || !url.pathname.startsWith(scope.pathname)) return null;
  const path = url.pathname.slice(scope.pathname.length);
  if (!path.startsWith("_") || path.startsWith("_art/")) return null;
  return path + url.search;
}

// The name a file of the page is kept under, or null for anything else: another site, a computer path, a part of a
// file. The page itself is kept without its query, so it opens offline from any of its links.
function copyKey(address, isPage = false) {
  const url = new URL(address);
  if (!["http:", "https:"].includes(url.protocol) || url.origin !== new URL(self.registration.scope).origin) return null;
  if (enginePath(url) !== null) return null;
  url.hash = "";
  if (isPage) url.search = "";
  return url.href;
}

// Only a whole, direct answer of this site can stand in for the network later.
const isKeepable = (response) => response.status === 200 && response.type === "basic" && !response.redirected;

// The kept answer for `key`: this release's copy first, then older copies, newest first.
async function keptAnswer(key) {
  const names = (await caches.keys()).filter(isOfflineCopy);
  const order = [...names.filter((name) => name === OFFLINE_COPY), ...names.filter((name) => name !== OFFLINE_COPY).reverse()];
  for (const name of order) {
    const answer = await (await caches.open(name)).match(key);
    if (answer) return answer;
  }
  return null;
}

// Network first, so that every release arrives at once; the kept copy when the network fails or is too slow.
async function fromNetworkOrCopy(event, key) {
  let saved = Promise.resolve();
  const network = fetch(event.request).then((response) => {
    if (isKeepable(response)) {
      const copy = response.clone();
      saved = caches.open(OFFLINE_COPY).then((cache) => cache.put(key, copy));
    }
    return response;
  });
  event.waitUntil(network.then(() => saved).catch(() => {}));
  let timer;
  const late = new Promise((resolve) => {
    timer = setTimeout(() => resolve(null), NETWORK_WAIT_MS);
  });
  try {
    const answer = await Promise.race([network, late]);
    if (answer) return answer;
    return (await keptAnswer(key)) ?? (await network);
  } catch (error) {
    return (await keptAnswer(key)) ?? Response.error();
  } finally {
    clearTimeout(timer);
  }
}

// Files the page loaded before this worker controlled it never passed through it; fetch the ones still missing.
async function keepFiles(addresses, pageAddress) {
  const cache = await caches.open(OFFLINE_COPY);
  const keys = new Set();
  for (const address of addresses.slice(0, MOST_FILES)) {
    try {
      keys.add(copyKey(address, address === pageAddress));
    } catch {}
  }
  keys.delete(null);
  for (const key of keys) {
    if (await cache.match(key)) continue;
    try {
      const response = await fetch(key);
      if (isKeepable(response)) await cache.put(key, response);
    } catch {}
  }
}

// A closing tab can still have an outstanding deletion. Another tab may use a different computer's key.
async function carrier(event) {
  if (event.clientId) return self.clients.get(event.clientId);
  // A navigation to a media file can arrive without a client id.
  if (!["GET", "HEAD"].includes(event.request.method)) return null;
  const pages = await self.clients.matchAll({ type: "window" });
  return pages.length === 1 ? pages[0] : null;
}

async function relay(event, path) {
  const page = await carrier(event);
  if (!page) return new Response("Multivista is not open", { status: 503 });
  const request = event.request;
  const body = ["GET", "HEAD"].includes(request.method) ? null : await request.arrayBuffer();
  const headers = [...request.headers].filter(([name]) => ["range", "content-type", "accept", "if-none-match"].includes(name));
  const channel = new MessageChannel();
  let timer;
  try {
    const answered = await new Promise((resolve) => {
      timer = setTimeout(() => resolve(null), ANSWER_WITHIN_MS);
      channel.port1.onmessage = ({ data }) => resolve(data);
      channel.port1.onmessageerror = () => resolve(null);
      page.postMessage({ type: ENGINE_REQUEST, path, method: request.method, headers, body }, [
        channel.port2,
        ...(body ? [body] : []),
      ]);
    });
    if (!answered || answered.error) return Response.error();
    return new Response(answered.body, { status: answered.status, headers: answered.headers });
  } catch {
    return Response.error();
  } finally {
    clearTimeout(timer);
    channel.port1.close();
  }
}

self.addEventListener("fetch", (event) => {
  const request = event.request;
  const url = new URL(request.url);
  const path = enginePath(url);
  if (path !== null) {
    event.respondWith(relay(event, path));
    return;
  }
  if (request.method !== "GET" || request.headers.has("range")) return;
  const key = copyKey(request.url, request.mode === "navigate");
  if (key) event.respondWith(fromNetworkOrCopy(event, key));
});

self.addEventListener("message", (event) => {
  const { type, files, page } = event.data || {};
  if (type !== OFFLINE_FILES || !Array.isArray(files) || typeof page !== "string") return;
  event.waitUntil(keepFiles([page, ...files.filter((file) => typeof file === "string")], page));
});
