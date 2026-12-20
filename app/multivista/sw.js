// Multivista's service worker on the public site: the viewer asks the home computer with paths that start with "_"
// (its data, its pictures, its videos), as it does on the engine's own port. Here no server answers them, so this
// worker hands each such request to the page, which sends it over the direct mode's data channel
// (js/engine-relay.js) and gives back the answer. The page's own files and artwork go to the network
// as usual, and nothing is kept: the app's offline copy is the phones', and this page needs the computer anyway.

// How long the page has to answer one request; a video's part takes the longest.
const ANSWER_WITHIN_MS = 60000;
// The kind of message the page answers.
const ENGINE_REQUEST = "pajaritos-engine-request";

self.addEventListener("install", () => self.skipWaiting());
// Take the page that registered it at once, so its first requests already reach the computer.
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

// The request's path as the engine names it ("_status?…"), or null for a file of the page itself.
function enginePath(url) {
  const scope = new URL(self.registration.scope);
  if (url.origin !== scope.origin || !url.pathname.startsWith(scope.pathname)) return null;
  const path = url.pathname.slice(scope.pathname.length);
  if (!path.startsWith("_") || path.startsWith("_art/")) return null;
  return path + url.search;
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
  const path = enginePath(new URL(event.request.url));
  if (path !== null) event.respondWith(relay(event, path));
});
