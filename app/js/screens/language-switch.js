// Language names stay in their own language. The flag alongside them is the location of the feeder.
import { changeLanguage } from "../i18n/language-switch.js";
import japanese from "../../locales/ja-display.js";
import { t } from "../i18n/i18n.js";
import * as countryPicker from "./country-picker.js";

export function initLanguageButtons() {
  for (const container of document.querySelectorAll(".language-picker")) {
    for (const [code, name] of [
      ["es", t("language.spanish")],
      ["en", t("language.english")],
      ["ja", japanese.name],
      ["pt", t("language.portuguese")],
    ]) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "language-flag";
      button.dataset.language = code;
      button.lang = code;
      button.textContent = name;
      button.onclick = () => changeLanguage(code, true);
      container.append(button);
    }
    container.append(countryPicker.createCountryPicker());
  }
  // A saved country module can predate the search dialog.
  countryPicker.initCountrySearch?.();
}
