// Joining the home computer with its permission.
// A phone opened from the computer's QR asks to join, waits while the computer decides, and keeps the token it is
// given. A refused, late or removed phone is told why, and nothing else.
import { ENGINE_TYPE, engineBody, readEngineReply } from "../protocol/engine-wire.js";
import { IS_IOS } from "../core/device.js";
import {
  DIRECT_HOME,
  IS_JOINING_DIRECTLY,
  IS_JOINING_LOCALLY,
  IS_MULTIVISTA,
  finishLocalJoin,
  leaveMultivista,
} from "../core/env.js";
import { clockMs, startupTiming } from "../core/log.js";
import { debugEnabled } from "../core/flags.js";
import { sleep } from "../core/timing.js";
import { msg } from "../i18n/i18n.js";
import {
  PAIRING_TOKEN_KEY,
  deviceName,
  multivistaFetch,
  onTokenRefused,
  pairingToken,
  storePairingToken,
} from "../protocol/multivista.js";
import { closeJoiningScreen, showJoiningScreen } from "../screens/joining-screen.js";
import { storedDirectHome, storeDirectHome } from "./direct-home.js";
import { getPairingDeviceKey } from "./device-key.js";
import { showHomeConnection } from "./home-status.js";
import { hideMultivistaNotice } from "./report.js";
import { closeTransport, joinChannelMs, transportFetch } from "./transport/transport.js";

// Multivista holds an ask for the computer's answer for at most this long.
const ANSWER_WAIT_SECONDS = 25;
// After the computer could not be reached, the phone asks again this much later.
const RETRY_MS = 3000;
const REQUEST_MS = 20000;
const POLL_MS = ANSWER_WAIT_SECONDS * 1000 + 5000;
// The computer keeps a request for ten minutes, even if the network disappears.
const APPROVAL_MS = 10 * 60 * 1000;
const MAX_POLL_FAILURES = 3;
// Only the tab returning from a successful scan should start its camera.
const START_AFTER_JOIN = "pajaritos-start-after-join";
// Multivista's refusals by their state, as the phone says them.
const REFUSALS = {
  refused: "joining.theComputerDidNotAllowThisPhone",
  revoked: "joining.theComputerRemovedThisPhone",
  expired: "joining.thisCodeExpired",
  used: "joining.thisCodeWasAlreadyUsed",
  invalid: "joining.thisCodeIsNotThisComputers",
  busy: "joining.theComputerHasManyRequestsWaiting",
  unknown: "joining.thatRequestIsGone",
};

// The invitation and the home Wi-Fi's name that an address's fragment carries, or null when it carries no invitation.
// The QR's links carry them as `i` and `w`; Multivista's own QR address names the invitation `j`.
export function readInvitation(fragment) {
  const values = new URLSearchParams(fragment.replace(/^#/, ""));
  const invitation = values.get("i") || values.get("j");
  return invitation ? { invitation, network: values.get("w") || "" } : null;
}

// Limit both the connection and the complete reply. A suspended transport can ignore abort.
async function answerOf(send, path, options, signal, limit = REQUEST_MS) {
  if (signal?.aborted) return null;
  const request = new AbortController();
  const stop = () => request.abort();
  const stopped = new Promise((resolve) => {
    request.signal.addEventListener("abort", () => resolve(null), { once: true });
  });
  const timer = setTimeout(stop, limit);
  signal?.addEventListener("abort", stop, { once: true });
  try {
    const reply = send(path, { ...options, signal: request.signal }).then(readEngineReply);
    return await Promise.race([reply, stopped]);
  } catch (error) {
    return null;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", stop);
  }
}

function waitToRetry(signal) {
  return new Promise((resolve) => {
    function done() {
      clearTimeout(timer);
      signal.removeEventListener("abort", done);
      resolve();
    }
    const timer = setTimeout(done, RETRY_MS);
    signal.addEventListener("abort", done, { once: true });
  });
}

// Asks to join with `invitation` under the phone's `name` and waits for the computer's answer, keeping the token it
// gives. `show(title, detail)` shows each step; while it waits, the computer to look at, once Multivista names it.
// Resolves to true once this phone joined.
export async function joinHomeComputer({ invitation, network }, name, show, leaveAfterApproval, timing) {
  // Enforce home-network mode here so no caller can send a request from the public app; a page opened from a direct
  // QR asks the computer of that QR alone.
  if (!IS_MULTIVISTA && !IS_JOINING_DIRECTLY) return false;
  const attempt = new AbortController();
  const { signal } = attempt;
  let approved = false;
  function cancel() {
    if (approved || signal.aborted) return;
    attempt.abort();
    const local = IS_MULTIVISTA;
    // Leave only this page. The earlier token and the other tabs' pairing remain untouched.
    leaveMultivista();
    closeTransport();
    if (local) hideMultivistaNotice();
    showHomeConnection("none");
  }
  const report = (title, detail, scan = false) => show(title, detail, scan, false, cancel);
  let computer = "";
  const showWaiting = () =>
    report(
      computer ? msg("joining.waitingForApprovalOn", { computer }) : msg("joining.waitingForTheComputerToApprove"),
      msg("joining.thisPhoneShowsAs", { name }),
    );
  // An iPhone's browser reaches the home network only with its «Red local» permission, and iOS refuses without saying.
  const showUnreachable = () =>
    report(
      network
        ? msg("joining.connectToTheNetworkAndScanAgain", { network })
        : msg("joining.connectToTheSameWifiAndScanAgain"),
      IS_IOS ? msg("joining.allowLocalNetworkOnIphone") : undefined,
      true,
    );
  // «Waiting for approval» only once the computer said it holds the request.
  report(msg("joining.connectingToTheComputer"), msg("joining.thisPhoneShowsAs", { name }));
  const headers = new Headers({ "Content-Type": ENGINE_TYPE });
  // A direct certificate identifies the computer even when its address or port changed.
  const sameComputer = !IS_JOINING_DIRECTLY || storedDirectHome()?.fingerprint === DIRECT_HOME.fingerprint;
  const originalToken = pairingToken();
  const previousToken = sameComputer ? originalToken : "";
  if (previousToken) headers.set("Authorization", "Bearer " + previousToken);
  let answer = await answerOf(
    transportFetch,
    "_pairing/request",
    { method: "POST", headers, body: engineBody({ invitation, name, deviceKey: getPairingDeviceKey() }) },
    signal,
  );
  if (signal.aborted) return false;
  if (!answer) {
    showUnreachable();
    return false;
  }
  computer = answer.computer || "";
  if (answer.state === "pending") showWaiting();
  const waitQuery = new URLSearchParams({ id: answer.request, wait: ANSWER_WAIT_SECONDS });
  const expires = Date.now() + APPROVAL_MS;
  let failures = 0;
  let fastReplies = 0;
  while (answer.state === "pending") {
    const start = Date.now();
    if (start >= expires) {
      report(msg(REFUSALS.unknown), undefined, true);
      return false;
    }
    const next = await answerOf(
      transportFetch,
      "_pairing/request?" + waitQuery,
      { cache: "no-store" },
      signal,
      Math.min(POLL_MS, expires - start),
    );
    if (signal.aborted) return false;
    if (Date.now() >= expires) {
      report(msg(REFUSALS.unknown), undefined, true);
      return false;
    }
    if (next) {
      failures = 0;
      answer = next;
      computer = answer.computer || computer;
      if (answer.state === "pending") {
        showWaiting();
        // A server that replies immediately must not turn long polling into a busy loop.
        fastReplies = Date.now() - start < 1000 ? fastReplies + 1 : 0;
        if (fastReplies > 1) await waitToRetry(signal);
      }
    } else {
      if (++failures >= MAX_POLL_FAILURES) {
        showUnreachable();
        return false;
      }
      report(msg("joining.connectingToTheComputer"), msg("joining.thisPhoneShowsAs", { name }));
      await waitToRetry(signal);
    }
    if (signal.aborted) return false;
  }
  if (answer.state === "approved" && answer.token) {
    // Two approvals can arrive out of order. A delayed answer must not replace a newer working token.
    const previous = pairingToken();
    if (previous !== originalToken) {
      const valid = await answerOf(
        transportFetch,
        "_pairing/check",
        { headers: { Authorization: "Bearer " + answer.token }, cache: "no-store" },
        signal,
      );
      if (signal.aborted) return false;
      if (valid?.state !== "paired" || pairingToken() !== previous) {
        report(msg(REFUSALS.unknown), undefined, true);
        return false;
      }
    }
    storePairingToken(answer.token);
    if (pairingToken() !== answer.token) {
      report(msg("joining.cannotSaveConnection"), undefined, true);
      return false;
    }
    if (IS_JOINING_DIRECTLY) {
      // Save the approved pair in the same turn. A full or read-only store can accept
      // the token but reject the home. Never keep the new token for the old computer.
      const before = storedDirectHome();
      storeDirectHome(DIRECT_HOME);
      const saved = storedDirectHome();
      if (saved?.fingerprint !== DIRECT_HOME.fingerprint) {
        if (pairingToken() === answer.token && before?.fingerprint === saved?.fingerprint) storePairingToken(previous);
        report(msg("joining.cannotSaveConnection"), undefined, true);
        return false;
      }
    }
    approved = true;
    if (timing) timing.approvedAt = clockMs();
    show(msg("joining.thisPhoneIsConnected"), undefined, false, leaveAfterApproval);
    return true;
  }
  report(msg(REFUSALS[answer.state] || REFUSALS.unknown), undefined, true);
  return false;
}

// On the public site, opened from a direct QR: the phone asks that computer to join over the data channel, showing
// each step with `show` as joinHomeComputer does. Once allowed, it keeps the computer's address and certificate with
// its token, and the app starts again in home-network mode, reaching the computer directly. Resolves to whether it
// joined.
export async function joinDirectly(show = showJoiningScreen) {
  if (!IS_JOINING_DIRECTLY) return false;
  history.replaceState(history.state, "", location.pathname + location.search);
  const home = DIRECT_HOME;
  let startMarker;
  function leaveAfterApproval() {
    if (!IS_JOINING_DIRECTLY || DIRECT_HOME !== home) return;
    // A refused or postponed navigation must leave an exit. Keep the approval, not
    // this tab's automatic camera start. A newer scan owns its own marker.
    try {
      if (startMarker && sessionStorage.getItem(START_AFTER_JOIN) === startMarker)
        sessionStorage.removeItem(START_AFTER_JOIN);
    } catch (error) {}
    leaveMultivista();
    closeTransport();
    showHomeConnection("none");
  }
  const timing = { pageMs: clockMs() };
  const joined = await joinHomeComputer(
    { invitation: home.invitation, network: home.network },
    deviceName,
    show,
    leaveAfterApproval,
    timing,
  );
  if (joined) {
    const marker = { fingerprint: home.fingerprint, time: Date.now() };
    try {
      if (debugEnabled) {
        marker.phases = {
          pageMs: timing.pageMs,
          channelMs: joinChannelMs,
          approvalMs: Math.max(0, timing.approvedAt - timing.pageMs - (joinChannelMs ?? 0)),
          noticeMs: Math.max(0, clockMs() - timing.approvedAt),
        };
      }
      startMarker = JSON.stringify(marker);
      sessionStorage.setItem(START_AFTER_JOIN, startMarker);
    } catch (error) {
      // A storage quota must never cost an approved start just for diagnostics.
      if (marker.phases)
        try {
          delete marker.phases;
          startMarker = JSON.stringify(marker);
          sessionStorage.setItem(START_AFTER_JOIN, startMarker);
        } catch (error) {}
    }
    try {
      location.reload();
    } catch (error) {
      show(msg("joining.thisPhoneIsConnected"), msg("joining.reopen"), false, leaveAfterApproval);
    }
  }
  return joined;
}

// A normal visit, a new tab and a different computer cannot inherit a camera start from storage.
function takeCameraStart(consume = true) {
  if (!DIRECT_HOME) return false;
  try {
    const start = JSON.parse(sessionStorage.getItem(START_AFTER_JOIN));
    if (consume) sessionStorage.removeItem(START_AFTER_JOIN);
    const age = Date.now() - start?.time;
    if (start?.fingerprint === DIRECT_HOME.fingerprint && Number.isFinite(start.time) && age >= 0 && age < 60000)
      return start;
    return false;
  } catch (error) {
    return false;
  }
}

// This read is a hint for local resources only. The real check consumes the request
// exactly once and still requires a current token, a visible page and version agreement.
export function canPrepareCamera(resuming) {
  if (!IS_MULTIVISTA || IS_JOINING_DIRECTLY || IS_JOINING_LOCALLY || document.hidden) return false;
  if (DIRECT_HOME && (!pairingToken() || storedDirectHome()?.fingerprint !== DIRECT_HOME.fingerprint)) return false;
  return resuming || Boolean(takeCameraStart(false));
}

// Markers live in browser storage. Rebuild a summary from bounded numbers only, after the
// paired check and the very last visibility, update and interaction guards all passed.
function joinReport(marker) {
  const phases = marker?.phases;
  if (!phases) return;
  const { pageMs, channelMs, approvalMs, noticeMs } = phases;
  const valid = (value) => Number.isSafeInteger(value) && value >= 0 && value <= 3600000;
  if (![pageMs, approvalMs, noticeMs].every(valid) || !(channelMs === null || valid(channelMs))) return;
  const checkedAt = clockMs();
  return (allowedAt, startAt) => {
    const since = Date.now() - marker.time + noticeMs;
    if (!valid(since) || !debugEnabled) return;
    startupTiming(
      "join: page start " +
        pageMs +
        " ms · channel " +
        (channelMs === null ? "unavailable" : channelMs + " ms") +
        " · approved " +
        approvalMs +
        " ms · notice " +
        noticeMs +
        " ms",
    );
    startupTiming(
      "start after join: " +
        since +
        " ms since approval · check answered at " +
        checkedAt +
        " ms · guard at " +
        allowedAt +
        " ms · click at " +
        startAt +
        " ms",
    );
  };
}

// A phone that joined before learns whether the computer still takes it, at start and with every request.
export function initJoining(startCamera, version, phoneTools, holdStart, onCheckState, resumeWatch = false) {
  if (IS_JOINING_DIRECTLY) return joinDirectly();
  if (!IS_MULTIVISTA) return;
  let marker;
  let refused = false;
  let deniedToken, checkingToken, lastLocalCheck;
  onTokenRefused(() => {
    if (!IS_MULTIVISTA) return;
    // A different computer in another tab is not a revocation by this one.
    if (phoneTools?.leaveIfReplaced?.()) {
      if (refused) closeJoiningScreen();
      return;
    }
    refused = true;
    deniedToken = pairingToken();
    if (!DIRECT_HOME) showHomeConnection("none");
    closeTransport();
    phoneTools?.refused();
    // The public and local viewers can both return to this phone without removing another tab’s pairing.
    showJoiningScreen(msg(REFUSALS.revoked), undefined, true, phoneTools?.leaveThisTab);
  });
  const check = async (start, retries = 3) => {
    const token = pairingToken();
    // On the home network there is no data channel to announce a connection.
    // Use this check, never a stored token alone, as evidence of a paired computer.
    const localCheck = !DIRECT_HOME && Boolean(token);
    if (localCheck) {
      lastLocalCheck = token;
      if (!refused) showHomeConnection("connecting");
    }
    const path = start ? "_pairing/check?camera=starting&version=" + version : "_pairing/check";
    // Only the quick post-approval check has a short budget. Do not shorten a person's approval window.
    const answer = await answerOf(multivistaFetch, path, { cache: "no-store" }, undefined, start ? 5000 : undefined);
    // A parallel request can be refused while this earlier reply is still decoding.
    // Only a new credential may lift that refusal, even if the old reply says paired.
    if (!IS_MULTIVISTA || (refused && token === deniedToken)) return;
    if (token !== pairingToken()) {
      if (localCheck && !refused) {
        if (!pairingToken()) showHomeConnection("none");
        else await checkReplacement();
      }
      return;
    }
    if (localCheck && !refused && answer?.state !== "paired") showHomeConnection(answer ? "none" : "unreachable");
    // Waking the page can replace a connection that was still waiting for the first answer.
    if (!answer && !refused && retries && start) {
      onCheckState?.("retrying");
      await sleep(RETRY_MS);
      // A different tab may have renewed the token or another request may have been refused during the delay.
      if (!IS_MULTIVISTA || refused || token !== pairingToken()) return;
      return check(start, retries - 1);
    }
    const sameComputer = () =>
      !refused &&
      token === pairingToken() &&
      (!DIRECT_HOME || storedDirectHome()?.fingerprint === DIRECT_HOME.fingerprint);
    if (!answer && !refused && start) {
      onCheckState?.("unreachable");
      // A phone that was watching goes on without the computer and uploads its visits later.
      // Silence is not approval: the start keeps its countdown, and a new QR still waits for an answer.
      if (IS_MULTIVISTA && start === "resume") await startCamera(sameComputer, "unverified-resume");
      return;
    }
    if (!IS_MULTIVISTA || answer?.state !== "paired") return;
    if (localCheck) showHomeConnection("connected");
    phoneTools?.paired(answer.computer);
    if (refused) {
      refused = false;
      closeJoiningScreen();
    }
    if (start) {
      onCheckState?.("checking");
      await startCamera(sameComputer, start, start === "join" ? joinReport(marker) : undefined);
    }
  };
  const verify = (start) => {
    if (!start) return check(false);
    onCheckState?.("checking");
    return check(start).finally(() => onCheckState?.("finished"));
  };
  // A suspended tab can miss storage events. Leave the old computer first, and only retry
  // a refusal if the same computer has a new token. Resuming never requests camera access.
  async function checkReplacement() {
    if (!IS_MULTIVISTA || IS_JOINING_LOCALLY) return;
    const token = pairingToken();
    // A replacement during a local check needs a fresh read, never a repeat camera start.
    if (!refused && (DIRECT_HOME || token === lastLocalCheck)) return;
    if (!token || token === deniedToken || token === checkingToken) return;
    checkingToken = token;
    try {
      await check(false);
    } finally {
      if (checkingToken === token) checkingToken = null;
    }
  }
  function resume() {
    if (!IS_MULTIVISTA || document.hidden) return;
    if (DIRECT_HOME && storedDirectHome() && phoneTools?.leaveIfReplaced?.()) return;
    checkReplacement();
  }
  addEventListener("storage", (event) => {
    if (event.key === PAIRING_TOKEN_KEY && event.newValue) checkReplacement();
  });
  addEventListener("pageshow", resume);
  document.addEventListener("visibilitychange", resume);
  const invitation = readInvitation(location.hash);
  if (invitation) {
    history.replaceState(history.state, "", location.pathname + location.search);
    const joining = joinHomeComputer(invitation, deviceName, showJoiningScreen).then((joined) => {
      if (!joined) return;
      finishLocalJoin();
      refused = false;
      closeJoiningScreen();
      return verify("join");
    });
    holdStart?.(joining);
    return joining;
  } else if (DIRECT_HOME || pairingToken()) {
    // A new QR supersedes any old reload marker. Neither source bypasses pairing approval.
    marker = takeCameraStart();
    const start = marker ? "join" : resumeWatch ? "resume" : false;
    const verification = verify(start);
    if (start) holdStart?.(verification);
    return verification;
  } else if (resumeWatch && IS_MULTIVISTA) {
    // An unpaired home-server page has no token to check.
    const verification = startCamera(() => !pairingToken() && !DIRECT_HOME, "resume");
    holdStart?.(verification);
    return verification;
  }
}
