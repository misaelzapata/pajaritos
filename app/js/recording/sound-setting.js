// Explicit sound consent and the microphone permission check.
import { $ } from "../core/dom.js";
import { showText, textIdOf } from "../i18n/text-bindings.js";
import { storeSettings } from "../state/settings.js";
import { closeDialog, openDialog } from "../ui/dialogs.js";
import { hasRecordingMicrophone } from "./sound-stream.js";

const SOUND_CONSENT = "pajaritos-sound-consent";
const SOUND_RECORDING_FAILED = "settings.soundRecordingFailed";

function renderSoundControls(notice) {
  const enabled = $("setting-record-sound").checked,
    toggle = $("watch-sound-toggle");
  toggle.setAttribute("aria-pressed", enabled);
  toggle.setAttribute("aria-labelledby", enabled ? "watch-sound-on" : "watch-sound-off");
  toggle.setAttribute(
    "aria-describedby",
    notice === "settings.soundPermissionDenied" || notice === SOUND_RECORDING_FAILED
      ? "watch-sound-notice"
      : "watch-sound-next-start",
  );
  if (notice) {
    showText("record-sound-notice", notice);
    showText("watch-sound-notice", notice);
  }
}

function saveSoundChoice(notice) {
  storeSettings();
  renderSoundControls(notice);
}

export function showSoundPermissionDenied() {
  $("setting-record-sound").checked = false;
  saveSoundChoice("settings.soundPermissionDenied");
}

// The preference stays on: each start tries sound again.
export function showSoundRecordingFailed() {
  renderSoundControls(SOUND_RECORDING_FAILED);
}

export function applySoundPreferenceForWatch() {
  if (textIdOf("watch-sound-notice") === "settings.soundNextStart") showText("watch-sound-notice", "");
  if (textIdOf("watch-sound-notice") === SOUND_RECORDING_FAILED) {
    showText("watch-sound-notice", "");
    showText("record-sound-notice", "settings.soundNextStart");
    renderSoundControls();
  }
  return $("setting-record-sound").checked;
}

export function initSoundSetting() {
  const setting = $("setting-record-sound"),
    toggle = $("watch-sound-toggle"),
    confirmButton = $("sound-enable");
  let consentGiven = setting.checked;

  function rememberConsent() {
    consentGiven = true;
    try {
      localStorage.setItem(SOUND_CONSENT, "1");
    } catch {}
  }

  // An enabled preference from a previous version already followed the consent flow.
  if (consentGiven) rememberConsent();
  else {
    try {
      consentGiven = localStorage.getItem(SOUND_CONSENT) === "1";
    } catch {}
  }
  renderSoundControls();

  async function enableSound() {
    toggle.disabled = setting.disabled = true;
    try {
      // Avoid reopening the microphone while an existing watch run owns it.
      if (!hasRecordingMicrophone()) {
        const microphone = await navigator.mediaDevices.getUserMedia({ audio: true });
        microphone.getTracks().forEach((track) => track.stop());
      }
      if (!consentGiven) rememberConsent();
      setting.checked = true;
      saveSoundChoice("settings.soundNextStart");
    } catch {
      showSoundPermissionDenied();
    } finally {
      toggle.disabled = setting.disabled = false;
    }
  }

  function changeSound(enabled, origin) {
    // Consent and permission must complete before any other setting can persist this choice.
    setting.checked = false;
    if (!enabled) saveSoundChoice("settings.soundNextStart");
    else if (consentGiven) return enableSound();
    else openDialog("sound-dialog", "sound-cancel", origin);
  }

  setting.addEventListener("input", () => changeSound(setting.checked, setting));
  toggle.addEventListener("click", () => changeSound(!setting.checked, toggle));
  $("sound-cancel").onclick = () => closeDialog("sound-dialog");
  confirmButton.onclick = () => {
    closeDialog("sound-dialog");
    return enableSound();
  };
}
