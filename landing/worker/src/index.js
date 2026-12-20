// The root shows the installable app itself, with the release's own headers and no view event: its page is the asset
// at /app/, where the app's files and its other address stay.
import { appPage, movedTo, presentationPage } from "./moved-addresses.js";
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
      url.pathname = moved;
      // The browser retains a QR fragment across a redirect without a fragment of its own.
      return new Response(null, {
        status: 302,
        headers: {
          Location: url.href,
          "Cache-Control": "no-store, no-transform",
          "Referrer-Policy": "no-referrer",
        },
      });
    }
    const app = appPage(pathname);
    if (app) return env.ASSETS.fetch(new Request(new URL(app, url), request));
    const page = presentationPage(pathname);
    const asset = page && page !== pathname ? new Request(new URL(page, url), request) : request;
    const response = await env.ASSETS.fetch(asset);
    if (page && request.method === "GET" && response.ok) {
      logEvent("view", { ...requestFacts(request), status: response.status });
    }
    return response;
  },
};
