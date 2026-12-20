// The site's root held the web app in v129. The app now lives at /app/ with its own service worker, and the root shows
// the presentation, but a browser that opened the app at the root still has the app's worker there, which would keep
// showing its saved copy. This worker replaces it the way a new version of the app replaces the last one
// (app/sw.js): it takes over at once when no copy of the app at the root is open or every open one is idle, and
// otherwise when such a page asks for it once nothing is being watched or saved. Then it removes the old copy's files
// from the caches, unregisters itself and reloads those pages, which load the presentation, or the app when they
// were opened with one of its links. Files under /app/ and /_/ belong to the workers there and stay.

const KEPT_AREAS = ["/app/", "/_/"];
// The old copy's own pages, as app/sw.js names them.
const APP_PAGES = ["/", "/index.html"];
// How long an open page has to answer whether it is busy.
const ANSWER_MILLISECONDS = 2000;

const isOldCopyFile = (address) => {
  const url = new URL(address);
  return url.origin === location.origin && !KEPT_AREAS.some((area) => url.pathname.startsWith(area));
};
const isOldAppPage = (client) => APP_PAGES.includes(new URL(client.url).pathname);

// "idle", "busy", or "silent" for a page that does not answer: the app's own question and answer (app/sw.js).
function askWhetherBusy(client) {
  return new Promise((resolve) => {
    const channel = new MessageChannel();
    const timer = setTimeout(() => resolve("silent"), ANSWER_MILLISECONDS);
    channel.port1.onmessage = (event) => {
      clearTimeout(timer);
      resolve(event.data && event.data.busy === false ? "idle" : "busy");
    };
    client.postMessage({ type: "may-update?" }, [channel.port2]);
  });
}

// Takes over when every open copy of the app at the root is idle; a busy or silent one refuses for all of them.
async function takeOverIfAllIdle() {
  const pages = (await self.clients.matchAll({ type: "window", includeUncontrolled: true })).filter(isOldAppPage);
  const answers = await Promise.all(pages.map(askWhetherBusy));
  const refusal = answers.find((answer) => answer !== "idle");
  if (refusal) return { type: "refused", reason: refusal };
  await self.skipWaiting();
  return { type: "activating" };
}

// Removes the old copy's files from every cache; caches stay, since the app at /app/ uses the same names.
async function removeOldCopy() {
  for (const name of await caches.keys()) {
    const cache = await caches.open(name);
    const oldFiles = (await cache.keys()).filter((request) => isOldCopyFile(request.url));
    await Promise.all(oldFiles.map((request) => cache.delete(request)));
  }
}

async function retire() {
  await removeOldCopy();
  await self.registration.unregister();
  const pages = (await self.clients.matchAll({ type: "window" })).filter(isOldAppPage);
  await Promise.all(pages.map((page) => page.navigate(page.url).catch(() => null)));
}

self.addEventListener("install", (event) => event.waitUntil(takeOverIfAllIdle()));
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim().then(retire)));
self.addEventListener("message", (event) => {
  if ((event.data || {}).type !== "activate-update") return;
  const answerTo = event.ports[0] || event.source;
  event.waitUntil(takeOverIfAllIdle().then((answer) => answerTo.postMessage(answer)));
});
