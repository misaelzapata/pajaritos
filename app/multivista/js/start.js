// Attach Multivista's public viewer to the computer and its session once the page is on screen.
import { followConnection, prepareMultivista } from "./connection.js";
import { forgetSession, storedSession } from "./computer-session.js";
import { answerEngineRequests } from "./engine-relay.js";
import { keepOfflineCopy } from "./offline-copy.js";
import { initAddPhone } from "./phone-dialog.js";
import { hideRemoteNotice, showRemoteNotice } from "./remote-notice.js";
import { initSessionsPanel } from "./sessions-panel.js";

function signedOut(session) {
  forgetSession(session);
  globalThis.viewerPaint?.relay?.finish(false);
  const backdrop = document.getElementById("backdropPhoto");
  if (backdrop) {
    backdrop.hidden = true;
    backdrop.removeAttribute("src");
  }
  for (const dialog of document.querySelectorAll(".sheet")) dialog.hidden = true;
  showRemoteNotice(window.text("session.signedOut"));
}

export async function startMultivista() {
  const opening = prepareMultivista();
  keepOfflineCopy();
  document.querySelector("#offlineNotice span").textContent = window.text("session.unreachable");
  const paint = globalThis.viewerPaint;
  if (opening.signingIn) {
    paint?.feedback?.hide();
    showRemoteNotice(window.text("session.signingIn"));
  }
  const { session, transport, notice, retrySession } = await opening.result;
  const unavailable = () => Promise.resolve(new Response(null, { status: 503 }));
  if (notice) {
    paint?.feedback?.stop();
    // Refuse messages already queued by a previous controller without sending them anywhere.
    try {
      if (navigator.serviceWorker) answerEngineRequests(unavailable, () => {});
    } catch (error) {
      // A browser with storage disabled can reject access to the service worker itself.
    }
    // The code is already out of the address. Retry only the session of this tab's computer.
    const retry = () => {
      if (storedSession()?.key === retrySession.key) location.reload();
      else showRemoteNotice(window.text("session.signedOut"));
    };
    showRemoteNotice(
      window.text(
        notice === "none" ? "session.none" : notice === "codeSpent" ? "session.codeSpent" : "session.unreachable",
      ),
      retrySession ? retry : undefined,
    );
    return false;
  }
  const detach = paint?.relay ? followConnection(opening, transport, paint) : null;
  let active = true;
  const onSignedOut = () => {
    if (!active) return;
    active = false;
    detach?.();
    transport.close();
    signedOut(session);
  };
  const ask = (path, options) => (active ? transport.fetch(path, options) : unavailable());
  answerEngineRequests(ask, onSignedOut);
  if (globalThis.viewerPaint?.relay) globalThis.viewerPaint.relay.home = session.home.fingerprint;
  globalThis.viewerPaint?.connect(session.id, session.home.fingerprint);
  hideRemoteNotice();
  initAddPhone({ fetch: ask });
  initSessionsPanel(ask, onSignedOut);
  return true;
}
