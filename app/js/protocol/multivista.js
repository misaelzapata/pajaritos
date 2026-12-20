// Multivista addresses and protocol helpers.
import { DIRECT_HOME, IS_JOINING_DIRECTLY, IS_JOINING_LOCALLY, IS_MULTIVISTA } from "../core/env.js";
import { IS_IOS, USER_AGENT } from "../core/device.js";
import { storedDirectHome } from "../multivista/direct-home.js";
import { transportFetch, transportKind } from "../multivista/transport/transport.js";
export let deviceName;
export function initDeviceName() {
  // Combine the model, when available, with a stable device tag.
  deviceName = (() => {
    let deviceTag = "";
    try {
      deviceTag = localStorage.getItem("pajaritos-device") || "";
    } catch (error) {}
    // only home-network mode keeps a name, and joining it
    if (!deviceTag) {
      deviceTag = Math.random().toString(16).slice(2, 6);
      if (IS_MULTIVISTA || IS_JOINING_DIRECTLY)
        try {
          localStorage.setItem("pajaritos-device", deviceTag);
        } catch (error) {}
    }
    const match = USER_AGENT.match(/Android [\d.]+; ([^;)]+?)(?: Build|\))/);
    // Chrome can replace the model with K.
    const deviceModel = match && match[1].trim() !== "K" ? " " + match[1].trim() : "";
    return (
      (IS_IOS
        ? /iPad/.test(USER_AGENT)
          ? "iPad"
          : "iPhone"
        : /Android/.test(USER_AGENT)
          ? "Android" + deviceModel
          : /Mac/.test(USER_AGENT)
            ? "Mac"
            : /Windows/.test(USER_AGENT)
              ? "PC"
              : "Aparato") +
      " · " +
      deviceTag
    );
  })();
}
// The token the computer gave this phone when it allowed it to join, kept with the phone's other details; "" before.
// Multivista still serves a phone that never joined.
export const PAIRING_TOKEN_KEY = "pajaritos-pairing-token";
export function pairingToken() {
  try {
    return localStorage.getItem(PAIRING_TOKEN_KEY) || "";
  } catch (error) {
    return "";
  }
}
export function storePairingToken(token) {
  // A direct QR can replace a computer without an explicit disconnect, including after a crash.
  if (token !== pairingToken()) {
    try {
      localStorage.removeItem("pajaritos-page-life");
    } catch (error) {}
  }
  try {
    localStorage.setItem(PAIRING_TOKEN_KEY, token);
  } catch (error) {}
}
let handleTokenRefused = () => {};
// A refusal belongs to this page and the exact pairing used by its request. A rescan can replace it in another tab.
let refusedToken = null;
function currentToken() {
  if (DIRECT_HOME && storedDirectHome()?.fingerprint !== DIRECT_HOME.fingerprint) return "";
  return pairingToken();
}
// The worker cannot use the page's data channel. Only an approved same-origin session may
// post to its own diagnostic endpoint. The token stays in memory for this connection only.
export function workerLogTarget() {
  if (!IS_MULTIVISTA || DIRECT_HOME || IS_JOINING_LOCALLY || transportKind() !== "same-origin") return null;
  const token = currentToken();
  return token === refusedToken ? null : { token, deviceName };
}
function refuse(token) {
  if (refusedToken !== token && token === currentToken()) {
    refusedToken = token;
    handleTokenRefused();
  }
}
// `handler` runs when Multivista refuses the phone's token: the computer removed this phone.
export function onTokenRefused(handler) {
  refusedToken = null;
  handleTokenRefused = handler;
}
// A request to Multivista, over the transport that carries them (multivista/transport/transport.js). Once the phone
// joined, it carries the phone's token (Authorization: Bearer).
export async function multivistaFetch(path, init = {}) {
  // Enforce home-network mode here so no caller can send the pairing token from the public app.
  if (!IS_MULTIVISTA) throw new Error("Home-network mode required");
  // An initial status report during approval must not replace the pending screen with a refusal.
  if (IS_JOINING_LOCALLY) return new Response(null, { status: 401 });
  const token = currentToken();
  if (refusedToken === token || (DIRECT_HOME && !token)) {
    refuse(token);
    return new Response(null, { status: 401 });
  }
  refusedToken = null;
  if (token) {
    const headers = new Headers(init.headers);
    headers.set("Authorization", "Bearer " + token);
    init = { ...init, headers };
  }
  const response = await transportFetch(path, init);
  if (response.status === 401) refuse(token);
  return response;
}
