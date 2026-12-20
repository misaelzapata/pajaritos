// The page's side of Multivista's service worker (multivista/sw.js): each request of the viewer the worker hands
// over goes to the home computer with `ask`, and its answer goes back to the worker. A computer that no longer takes
// this browser's session says so, and `onSignedOut` runs.

import { readEngineReply } from "../../js/protocol/engine-wire.js";

// The kind of message the worker sends.
const ENGINE_REQUEST = "pajaritos-engine-request";
// The statuses whose answers have no body.
const NULL_BODY_STATUSES = [101, 204, 205, 304];

// Whether an answer is the engine's refusal of the session (multivista/internal/direct/computer_routes.go).
async function isSignedOut(status, headers, body) {
  if (status !== 403 || !body) return false;
  try {
    return (await readEngineReply(new Response(body, { headers }))).state === "signed_out";
  } catch (error) {
    return false;
  }
}

// Answers the worker's requests from now on, each once `ask` (a fetch-like function, or a promise of one) is ready:
// the page starts listening at once, so that no request the worker sends while the page signs in is lost.
export function answerEngineRequests(ask, onSignedOut, worker = navigator.serviceWorker) {
  worker.addEventListener("message", async (event) => {
    const request = event.data;
    const port = event.ports[0];
    if (request?.type !== ENGINE_REQUEST || !port) return;
    try {
      const response = await (
        await ask
      )(request.path, {
        method: request.method,
        headers: request.headers,
        body: request.body ? new Uint8Array(request.body) : undefined,
      });
      const withBody = !NULL_BODY_STATUSES.includes(response.status) && request.method !== "HEAD";
      const body = withBody ? await response.arrayBuffer() : null;
      if (await isSignedOut(response.status, response.headers, body)) onSignedOut();
      port.postMessage({ status: response.status, headers: [...response.headers], body }, body ? [body] : []);
    } catch (error) {
      port.postMessage({ error: String(error) });
    }
  });
  worker.startMessages?.();
}
