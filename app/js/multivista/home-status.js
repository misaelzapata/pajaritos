// The home computer's connection as the watch screen and the settings show it: the app's version, and whether the phone
// reaches its computer over the direct mode's data channel, waits for its approval, or why it does not reach it.
import { $ } from "../core/dom.js";
import { DIRECT_HOME, IS_JOINING_DIRECTLY } from "../core/env.js";
import { releaseVersion } from "../core/version.js";
import { msg, technicalDetail } from "../i18n/i18n.js";
import { showText } from "../i18n/text-bindings.js";

// Each state's words; "none" is a phone with no home computer, which only Ajustes mentions.
const TEXTS = {
  none: "homeComputer.notConnected",
  connecting: "homeComputer.connecting",
  connected: "homeComputer.connected",
  waiting: "homeComputer.waitingForApproval",
  unreachable: "homeComputer.noConnectionUnreachable",
  protocol: "homeComputer.noConnectionProtocol",
  closed: "homeComputer.noConnectionClosed",
};
let state = "none";

function render() {
  const text = msg(TEXTS[state], { version: technicalDetail(releaseVersion()) });
  const line = $("home-computer-line");
  line.hidden = state === "none";
  showText(line, text);
  showText($("home-computer-state"), text);
}
// Shows the connection's state, as the direct transport tells it (transport/direct.js): a channel open to a computer
// that has not allowed this phone yet is the wait for its approval.
export function showHomeConnection(next) {
  state = next === "connected" && IS_JOINING_DIRECTLY ? "waiting" : next;
  render();
}
export function initHomeConnection() {
  state = IS_JOINING_DIRECTLY ? "waiting" : DIRECT_HOME ? "connecting" : "none";
  render();
}
