// Browser capabilities, device environment and diagnostic mode.
import { CONNECTION_MODES } from "../multivista/connection-modes.js";
import { storedDirectHome } from "../multivista/direct-home.js";
import { readDirectLink } from "../multivista/direct-link.js";
// The names a home server answers on in every build: this computer, a name on the home network, a private address.
const HOME_NETWORK_HOST =
  /^(localhost|127\.0\.0\.1|[\w-]+\.local|10(\.\d+){3}|192\.168(\.\d+){2}|172\.(1[6-9]|2\d|3[01])(\.\d+){2})$/;
// Whether `hostname` is a home server's: a home network's name, or the casa mode's public name when `modes` carry it.
export function isHomeServerHost(hostname, modes = CONNECTION_MODES) {
  return HOME_NETWORK_HOST.test(hostname) || Boolean(modes.casa?.host.test(hostname));
}
let ON_PRIVATE_HOST;
export function initPrivateHost() {
  ON_PRIVATE_HOST = isHomeServerHost(location.hostname);
}
export let IS_MULTIVISTA;
// The home computer this run reaches over the direct mode's data channel, { address, udpPort, fingerprint }: the one of
// the direct QR the page was opened from, else the one this phone joined from the public site; null on a home
// server's own address, and in a build without the direct mode.
export let DIRECT_HOME;
// The page was opened from a direct QR: until that computer lets the phone join, joining alone may talk to it.
export let IS_JOINING_DIRECTLY;
// A home server can require approval even for diagnostics and inventory. Its QR is handled on that same page.
export let IS_JOINING_LOCALLY;
export function finishLocalJoin() {
  IS_JOINING_LOCALLY = false;
}
// The computer's own page: the app opened in the computer's browser with its own link, which carries its admin
// credential. It shows the phones' QR and approves them; nothing else of the app talks to the computer from it.
export let IS_COMPUTER_PAGE;
// That link's fields (direct-link.js), or null.
export let COMPUTER_LINK;
// Multivista reporting requires a private-network host and the diag query parameter, or a home computer this phone
// joined in the direct mode: its QR gave its address and certificate, and its owner allowed the phone. The public site
// cannot enable it through the query parameter alone.
export function initMultivistaMode() {
  const direct = Boolean(CONNECTION_MODES.direct) && !ON_PRIVATE_HOST;
  const link = direct ? readDirectLink(location.hash || "") : null;
  IS_JOINING_DIRECTLY = link?.kind === "direct";
  COMPUTER_LINK = link?.kind === "computer" ? link : null;
  IS_COMPUTER_PAGE = COMPUTER_LINK !== null;
  DIRECT_HOME = !direct || IS_COMPUTER_PAGE ? null : IS_JOINING_DIRECTLY ? link : storedDirectHome();
  IS_MULTIVISTA =
    (ON_PRIVATE_HOST && ["", "1"].includes(new URLSearchParams(location.search).get("diag"))) ||
    (!IS_JOINING_DIRECTLY && DIRECT_HOME !== null);
  const fragment = new URLSearchParams((location.hash || "").slice(1));
  IS_JOINING_LOCALLY = ON_PRIVATE_HOST && IS_MULTIVISTA && Boolean(fragment.get("i") || fragment.get("j"));
}
// Leaving the computer also removes the flag that enables same-origin reporting on reload.
export function leaveMultivista() {
  IS_JOINING_DIRECTLY = false;
  IS_JOINING_LOCALLY = false;
  IS_MULTIVISTA = false;
  DIRECT_HOME = null;
  // A test delay belongs to the connection that started it. Do not stall the camera after returning to local use.
  STALL_MS = 0;
  READ_DELAY_MS = 0;
  DISPATCH_DELAY_MS = 0;
  const url = new URL(location.href);
  const testKeys = ["diag", "stallMs", "readDelayMs", "dispatchDelayMs"];
  if (testKeys.some((key) => url.searchParams.has(key))) {
    for (const key of testKeys) url.searchParams.delete(key);
    try {
      history.replaceState(history.state, "", url);
    } catch (error) {
      // A suspended document can refuse a history edit. The caller must still release the modal and camera.
    }
  }
}
// The protected preview also runs on the public site's origin, under /_/dev/; the private test copy at dev. behaves as
// the public site too.
const PUBLIC_SITE_ORIGIN = /^https:\/\/(?:(?:preview\.|test\.|dev\.)?pajaritos\.app|pajaritos\.test)$/;
export function isPublicSite() {
  return !IS_MULTIVISTA && PUBLIC_SITE_ORIGIN.test(location.origin);
}
// Multivista on the public site (multivista/index.html) is the computer's own page by itself: it talks to the
// computer it signed in to, as the computer's page, and to nothing else.
export function initComputerPageMode() {
  IS_COMPUTER_PAGE = true;
}
export let STALL_MS;
// In diagnostic mode, stallMs holds the page for N ms, 300 ms after recording starts, to test freeze measurements.
export function initStallDelay() {
  STALL_MS = IS_MULTIVISTA ? Math.min(5000, +new URLSearchParams(location.search).get("stallMs") || 0) : 0;
}
export let READ_DELAY_MS;
export function initMotionReadDelay() {
  READ_DELAY_MS = IS_MULTIVISTA ? Math.min(1000, +new URLSearchParams(location.search).get("readDelayMs") || 0) : 0;
}
export let READ_ON_PAGE;
export function initMotionReadLocation() {
  READ_ON_PAGE = IS_MULTIVISTA && new URLSearchParams(location.search).get("motionReader") === "page";
}
export let DISPATCH_DELAY_MS;
export function initDispatchDelay() {
  DISPATCH_DELAY_MS = IS_MULTIVISTA
    ? Math.min(1000, +new URLSearchParams(location.search).get("dispatchDelayMs") || 0)
    : 0;
}
export let BUILT_IN_ON_PAGE;
export function initBuiltInFinderLocation() {
  BUILT_IN_ON_PAGE = IS_MULTIVISTA && new URLSearchParams(location.search).get("basicFinder") === "page";
}
