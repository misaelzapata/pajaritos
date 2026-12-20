// The computer's own page: Multivista on the public site (multivista/index.html) shows the phones' QR, keeps it fresh,
// and lets the computer's owner approve the phones that ask, over the direct mode's data channel with its session,
// as the desktop app's «Agregar un teléfono» does (multivista/js/add-phone.js draws it).
import { readEngineReply } from "../protocol/engine-wire.js";
import { IS_COMPUTER_PAGE } from "../core/env.js";
import { msg } from "../i18n/i18n.js";
import { writeDirectLink } from "./direct-link.js";

// Multivista's page on the public site: «multivista/» in the app's own folder.
const MULTIVISTA_FOLDER = "multivista/";
// The site's password-protected test copies of the app live under this folder: a phone that scans a code cannot open
// them, so the phones' links go to the public app instead.
const PROTECTED_AREA = "/_/";
const PUBLIC_APP = "/app/";
// Multivista holds an ask for new join requests for at most this long.
const ANSWER_WAIT_SECONDS = 25;
// After the computer could not be reached, the page asks again this much later.
const RETRY_MS = 3000;
// The page asks for a new invitation this long before the one on screen ends, so the code on screen always works.
const RENEW_BEFORE_MS = 30000;

// Waits `ms`, or less when `signal` aborts.
function pause(ms, signal) {
  if (signal.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    const finish = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", finish);
      resolve();
    };
    const timer = setTimeout(finish, ms);
    signal.addEventListener("abort", finish, { once: true });
  });
}

// The computer's answer to the admin's request: its JSON, or a rejection.
async function askComputer(transport, path, init = {}) {
  // Enforce the computer's page here too, as every function that talks to the home computer checks its mode.
  if (!IS_COMPUTER_PAGE) throw new Error("Home-network mode required");
  const response = await transport.fetch(path, init);
  if (!response.ok) throw new TypeError("The home computer answered " + response.status);
  return readEngineReply(response);
}

// The app the phones' codes open, for the page at `page` (a location): the app's folder, the one that holds
// «multivista/», never Multivista's own page; the public app when that folder is a protected test copy.
export function phonesApp(page = location) {
  const folder = page.pathname.replace(/[^/]*$/, "");
  const app = folder.endsWith("/" + MULTIVISTA_FOLDER) ? folder.slice(0, -MULTIVISTA_FOLDER.length) : folder;
  return page.origin + (app.startsWith(PROTECTED_AREA) ? PUBLIC_APP : app);
}

// The phones' link `url`, as the computer wrote it, moved onto `app`: the invitation is all in its fragment, and the
// computer's own idea of the app's address (its --direct-app) may name a page the phones cannot open.
function linkOnApp(url, app) {
  const text = String(url || "");
  const fragment = text.indexOf("#");
  return fragment < 0 ? text : app + text.slice(fragment);
}

// Runs the page for the computer of `link` over `transport` until `signal` aborts, showing it with `view`:
// { code(link), status(message), requests(list, answer) }.
export function watchComputer(link, transport, view, signal) {
  if (signal.aborted) return Promise.resolve();
  const app = phonesApp();
  let codeEnds = 0;
  let renewing = null;
  const seen = new Set();
  const renewCode = () =>
    (renewing ||= askComputer(transport, "_app/invitation", { method: "POST", signal })
      .then((answer) => {
        // A reply can already be in flight when a different pairing sheet opens.
        if (signal.aborted) return;
        codeEnds = Date.parse(answer.expires);
        view.code(linkOnApp(answer.url, app));
      })
      .finally(() => (renewing = null)));
  const answer = (kind, request) => {
    if (signal.aborted || (kind === "approve-always" && request.canAlwaysAllow !== true)) return Promise.resolve();
    // Let an explicit decision finish, but retire its message with the sheet.
    return askComputer(transport, `_app/join-requests/${kind}?id=` + encodeURIComponent(request.id), { method: "POST" })
      .then(() => {
        if (!signal.aborted && kind !== "refuse") view.status(msg("computer.phoneConnected", { name: request.name }));
      })
      .catch(() => {
        if (!signal.aborted) view.status(msg("computer.multivistaDoesNotAnswer"));
      });
  };
  if (link.invitation && link.expires * 1000 - Date.now() > RENEW_BEFORE_MS) {
    codeEnds = link.expires * 1000;
    view.code(writeDirectLink(app, link));
  }
  const keepCodeFresh = async () => {
    while (!signal.aborted) {
      const wait = codeEnds - RENEW_BEFORE_MS - Date.now();
      if (wait > 0) {
        await pause(wait, signal);
        continue;
      }
      await renewCode().catch(() => pause(RETRY_MS, signal));
    }
  };
  const watchRequests = async () => {
    let version = null;
    let failing = false;
    while (!signal.aborted) {
      try {
        const query = version === null ? "" : `?after=${version}&wait=${ANSWER_WAIT_SECONDS}`;
        const answered = await askComputer(transport, "_app/join-requests" + query, { cache: "no-store", signal });
        if (signal.aborted) return;
        const changed = version !== null && answered.version !== version;
        version = answered.version;
        if (failing) view.status(null);
        failing = false;
        // Automatic approval also spends a code, without adding a request to the pending list.
        if (changed || answered.requests.some((request) => !seen.has(request.id))) renewCode().catch(() => {});
        answered.requests.forEach((request) => seen.add(request.id));
        view.requests(answered.requests, answer);
      } catch (error) {
        if (signal.aborted) return;
        failing = true;
        view.status(msg("computer.multivistaDoesNotAnswer"));
        await pause(RETRY_MS, signal);
      }
    }
  };
  return Promise.all([keepCodeFresh(), watchRequests()]);
}

// Multivista's page for the page open now: «multivista/» beside it, wherever the app is served from; null on Multivista
// itself, which must never stack a second «multivista/» onto its path.
function multivistaPage() {
  const folder = location.pathname.replace(/[^/]*$/, "");
  return folder.endsWith("/" + MULTIVISTA_FOLDER) ? null : folder + MULTIVISTA_FOLDER;
}

// The app opened with the computer's own link: that link belongs to Multivista, which opens in its place with it.
export function initComputerPage() {
  if (!IS_COMPUTER_PAGE) return;
  const page = multivistaPage();
  if (page) location.replace(page + location.search + location.hash);
}
