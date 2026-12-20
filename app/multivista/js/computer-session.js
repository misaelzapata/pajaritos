// The computer's page's session. Multivista on the public site signs in to the home computer once, with the
// one-time code of the computer's own link, and keeps the key it is given with the computer's direct home, so that
// the page opened later without a link reaches the same computer. Every request then carries that key.
import { ENGINE_TYPE, engineBody, readEngineReply } from "../../js/protocol/engine-wire.js";
import { isDirectHome } from "../../js/multivista/direct-link.js";
import { createDirectTransport } from "../../js/multivista/transport/direct.js";

// The header the engine reads a session's key from (multivista/internal/direct/admin.go).
export const ADMIN_HEADER = "X-Pajaritos-Admin";
const SIGN_IN_WITHIN_MS = 15000;
const SESSION_KEY = "pajaritos-computer-session";
const KEY_TEXT = /^[A-Za-z0-9_-]{43}$/;

// The direct home a link or a session names: { address, udpPort, fingerprint }.
const homeOf = ({ address, udpPort, fingerprint }) => ({ address, udpPort, fingerprint });

// This browser's session, { key, id, home }, or null when it has none.
export function storedSession() {
  try {
    const session = JSON.parse(localStorage.getItem(SESSION_KEY));
    return session && KEY_TEXT.test(session.key) && isDirectHome(session.home)
      ? { key: session.key, id: String(session.id || ""), home: homeOf(session.home) }
      : null;
  } catch (error) {
    return null;
  }
}
function storeSession(session) {
  try {
    localStorage.setItem(SESSION_KEY, JSON.stringify(session));
  } catch (error) {}
}
export function forgetSession(expected) {
  // A different tab can sign in while an older session is waiting for a reply.
  if (expected && storedSession()?.key !== expected.key) return;
  try {
    localStorage.removeItem(SESSION_KEY);
    localStorage.removeItem("viewer-home-preview-v1");
  } catch (error) {}
}

// This browser's name in the computer's list of sessions: its browser and its system.
export function browserLabel(userAgent = navigator.userAgent) {
  const browser =
    [
      ["Edge", /Edg(?:iOS|A)?\//],
      ["Firefox", /(?:Firefox|FxiOS)\//],
      ["Chrome", /(?:Chrome|CriOS)\//],
      ["Safari", /Safari\//],
    ].find(([, pattern]) => pattern.test(userAgent))?.[0] || "Web";
  const system =
    [
      ["Windows", /Windows/],
      ["Android", /Android/],
      ["iPhone", /iPhone|iPad/],
      ["Mac", /Macintosh/],
      ["Linux", /Linux/],
    ].find(([, pattern]) => pattern.test(userAgent))?.[0] || "";
  return system ? `${browser} · ${system}` : browser;
}

function sessionHeaders(session) {
  return { [ADMIN_HEADER]: session.key, Accept: ENGINE_TYPE };
}

// Signs in with the code of `link`: { session, transport } once signed in, else { reason }, which is
// "codeSpent" (used, ended or unknown) or "unreachable". `open` makes the transport (tests give their own).
export async function signIn(link, open = createDirectTransport, controlled = true, onState) {
  // The admin key belongs to this connection only. requestOf reads the headers for each new stream.
  const headers = {};
  const transport = open(homeOf(link), { headers, onState, probeOnWake: true });
  const request = new AbortController();
  let signedIn = false;
  let timer;
  async function exchange() {
    // Start the channel early. Spend the one-time code only when the viewer can handle requests.
    transport.prepare?.().catch(() => {});
    if (!(await controlled) || request.signal.aborted) return null;
    const response = await transport.fetch("_computer/sign-in", {
      signal: request.signal,
      method: "POST",
      headers: { "Content-Type": ENGINE_TYPE, Accept: ENGINE_TYPE },
      body: engineBody({ code: link.credential, label: browserLabel() }),
    });
    const answer = await readEngineReply(response).catch(() => ({}));
    return { ok: response.ok, answer };
  }
  try {
    // Health probes can succeed while the sign-in request or the response body never completes.
    const deadline = new Promise((resolve) => {
      timer = setTimeout(() => resolve(null), SIGN_IN_WITHIN_MS);
    });
    const result = await Promise.race([exchange(), deadline]);
    if (!result) return { reason: "unreachable" };
    const { ok, answer } = result;
    if (!ok || !KEY_TEXT.test(answer?.key || "")) return { reason: "codeSpent" };
    const session = { key: answer.key, id: String(answer.id || ""), home: homeOf(link) };
    Object.assign(headers, sessionHeaders(session));
    storeSession(session);
    signedIn = true;
    return { session, transport };
  } catch (error) {
    return { reason: "unreachable" };
  } finally {
    clearTimeout(timer);
    if (!signedIn) {
      request.abort();
      transport.close();
    }
  }
}

// The transport to the computer of `session`, carrying its key, telling `onState` how the channel is.
export function sessionTransport(session, onState, open = createDirectTransport) {
  const transport = open(session.home, { headers: sessionHeaders(session), onState, probeOnWake: true });
  // A cached phone module can still supply a transport that connects on its first request.
  transport.prepare?.().catch(() => {});
  return transport;
}
