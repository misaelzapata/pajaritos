// A position on the record slider is a level. A model probability would be misleading here.
import { $ } from "../core/dom.js";
import japanese from "../../locales/ja-display.js";
import { language, t } from "../i18n/i18n.js";

function recordSureLevel(value) {
  return value < 45 ? "settings.recordSureLow" : value <= 60 ? "settings.recordSureMedium" : "settings.recordSureHigh";
}
function sliderLevel(field, value) {
  return t("settings.levelNumber", {
    n: 1 + (value - Number(field.min)) / Number(field.step),
    total: 1 + (Number(field.max) - Number(field.min)) / Number(field.step),
  });
}
function seconds(value) {
  return +value === 0 ? t("settings.immediately") : value + (language === "ja" ? japanese.second : " s");
}
function renderReference(field, output, description, hint, recommended) {
  const id = field.id.slice("setting-".length);
  const range = $(id + "-reference");
  range.textContent = t("settings.recommendedValue", { value: recommended });
  if (description) {
    const label = document.createElement("b");
    label.textContent = description;
    range.prepend(label);
  }
  if (hint) $(id + "-hint").textContent = t(hint);
  field.setAttribute("aria-valuetext", [output, description].filter(Boolean).join(" · "));
}
export function renderRanges() {
  const certainty = $("setting-min-score");
  const sensitivity = $("setting-motion-sensitivity");
  const after = $("setting-postroll-seconds");
  const before = $("setting-start-delay-seconds");
  const level = Number(certainty.value);
  const motion = Number(sensitivity.value);
  const word = t(recordSureLevel(level));
  $("min-score-value").textContent = word;
  $("motion-value").textContent = motion + " / " + sensitivity.max;
  $("postroll-value").textContent = seconds(after.value);
  $("start-delay-value").textContent = seconds(before.value);
  renderReference(
    certainty,
    word,
    sliderLevel(certainty, level),
    level < 45
      ? "settings.sureLower"
      : level <= 60
        ? "settings.ifItRecordsThingsThatArenTBirdsRaise"
        : "settings.sureHigher",
    sliderLevel(certainty, Number(certainty.defaultValue)),
  );
  renderReference(
    sensitivity,
    $("motion-value").textContent,
    "",
    motion < 40
      ? "settings.motionLower"
      : motion > 75
        ? "settings.motionHigher"
        : "settings.movementTellsTheAppWhereToLookItAlso",
    sensitivity.defaultValue,
  );
  renderReference(after, seconds(after.value), "", "", seconds(after.defaultValue));
  renderReference(before, seconds(before.value), "", "", seconds(before.defaultValue));
}
export function initRangeControls() {
  const sliders = [...$("advanced-fields").querySelectorAll('input[type="range"]')];
  for (const slider of sliders) {
    const fraction = (+slider.defaultValue - +slider.min) / (+slider.max - +slider.min);
    slider.parentElement.style.setProperty("--suggested", fraction * 100 + "%");
    slider.addEventListener("input", () => {
      $("range-note").textContent = "";
    });
  }
  $("reset-ranges").onclick = () => {
    for (const slider of sliders) {
      if (slider.value === slider.defaultValue) continue;
      slider.value = slider.defaultValue;
      slider.dispatchEvent(new Event("input", { bubbles: true }));
    }
    $("range-note").textContent = t("settings.restoredRanges");
  };
}
