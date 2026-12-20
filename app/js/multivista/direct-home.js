// The home computer this phone joined in the direct mode, kept so that the app opened from the public site reaches it
// again: its address, its UDP port and its certificate's fingerprint, as its QR gave them.
import { isDirectHome } from "./direct-link.js";

const DIRECT_HOME_KEY = "pajaritos-direct-home";
// The home kept, or null when there is none (or what is kept is not one).
export function storedDirectHome() {
  try {
    const home = JSON.parse(localStorage.getItem(DIRECT_HOME_KEY));
    return isDirectHome(home) ? { address: home.address, udpPort: home.udpPort, fingerprint: home.fingerprint } : null;
  } catch (error) {
    return null;
  }
}
export function forgetDirectHome() {
  localStorage.removeItem(DIRECT_HOME_KEY);
}
// Keeps the home of a direct link once its computer let this phone join.
export function storeDirectHome({ address, udpPort, fingerprint }) {
  try {
    localStorage.setItem(DIRECT_HOME_KEY, JSON.stringify({ address, udpPort, fingerprint }));
  } catch (error) {}
}
