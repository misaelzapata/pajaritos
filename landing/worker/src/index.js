// The root shows the installable app itself and /multivista/ shows Multivista, each with the release's own headers and
// no view event: their pages are files of the app's folder, /app/, where the release's other files stay
// (moved-addresses.js).
import { movedTo, pageAsset, presentationPage } from "./moved-addresses.js";
import { downloadPrefix, serveDownload } from "./downloads.js";
import { logEvent, requestFacts } from "./request-log.js";
import { handleSignup } from "./signup-handler.js";

const SIGNUP_PATH = "/api/signup";

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const { pathname } = url;
    if (pathname.startsWith(downloadPrefix)) return serveDownload(request, env.DOWNLOADS);
    if (pathname === SIGNUP_PATH) {
      if (request.method !== "POST") {
        return new Response(null, { status: 405, headers: { Allow: "POST" } });
      }
      return handleSignup(request, env, ctx);
    }
    const moved = movedTo(pathname);
    if (moved) {
      url.pathname = moved.address;
      // The query moves with the address. The browser retains a link's fragment across a redirect without one of its
      // own, so QR links and Multivista's state in its fragment keep working.
      return new Response(null, {
        status: moved.status,
        headers: {
          Location: url.href,
          "Cache-Control": "no-store, no-transform",
          "Referrer-Policy": "no-referrer",
        },
      });
    }
    const asset = pageAsset(pathname);
    if (asset) return env.ASSETS.fetch(new Request(new URL(asset, url), request));
    const page = presentationPage(pathname);
    const presentation = page && page !== pathname ? new Request(new URL(page, url), request) : request;
    const response = await env.ASSETS.fetch(presentation);
    if (page && request.method === "GET" && response.ok) {
      logEvent("view", { ...requestFacts(request), status: response.status });
    }
    return response;
  },
};
