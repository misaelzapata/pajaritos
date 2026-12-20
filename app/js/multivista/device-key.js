// A phone's secret identity for one home computer, separate from its replaceable pairing token and display name.
import { DIRECT_HOME, IS_JOINING_DIRECTLY, IS_MULTIVISTA } from "../core/env.js";

const DEVICE_KEY_PREFIX = "pajaritos-device-key:";
const DEVICE_KEY = /^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/;

function deviceKeySlot() {
  const scope = DIRECT_HOME ? "direct:" + DIRECT_HOME.fingerprint : "origin:" + location.origin;
  return DEVICE_KEY_PREFIX + scope;
}
export function forgetPairingDeviceKey() {
  localStorage.removeItem(deviceKeySlot());
}

// A direct certificate selects its own storage slot on the shared public origin. The certificate is never the
// secret: every new identity has 32 independent random bytes. Casa and home-network pages use their own origin.
export function getPairingDeviceKey() {
  if (!IS_MULTIVISTA && !IS_JOINING_DIRECTLY) throw new Error("Home-network mode required");
  const storageKey = deviceKeySlot();
  try {
    const stored = localStorage.getItem(storageKey);
    if (DEVICE_KEY.test(stored || "")) return stored;
  } catch (error) {}
  if (typeof globalThis.crypto?.getRandomValues !== "function") {
    throw new TypeError("Secure device identity is unavailable");
  }
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(32));
  const key = btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
  try {
    localStorage.setItem(storageKey, key);
  } catch (error) {}
  return key;
}
