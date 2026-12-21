// The header's flag: the current language, and a small menu holding the language and country choice.
import { $ } from "../core/dom.js";
import { countryFlag } from "../country/flags.js";
import { language, t } from "../i18n/i18n.js";
import japanese from "../../locales/ja-display.js";

// Each language shows the flag of the country its texts are written for.
const LANGUAGE_FLAGS = { es: "AR", en: "US", ja: "JP", pt: "BR" };
let closeMenu = null;

// A saved page from before the flag has none; the language must still change there.
export function renderLanguageFlag() {
  const button = $("language-open");
  if (!button) return;
  const name = {
    es: t("language.spanish"),
    en: t("language.english"),
    ja: japanese.name,
    pt: t("language.portuguese"),
  }[language];
  button.innerHTML = countryFlag(LANGUAGE_FLAGS[language] || LANGUAGE_FLAGS.es);
  button.setAttribute("aria-label", t("language.current", { language: name }));
  button.title = button.getAttribute("aria-label");
}

// Below the flag, kept inside the window on narrow screens. Without a positioned ancestor the menu is placed on the
// page, which has scrolled by scrollX and scrollY.
function placeMenu(menu, button) {
  const flag = button.getBoundingClientRect();
  const origin = menu.offsetParent?.getBoundingClientRect() ?? { top: -scrollY, left: -scrollX };
  const left = Math.max(8, Math.min(flag.left, document.documentElement.clientWidth - menu.offsetWidth - 8));
  menu.style.top = `${Math.round(flag.bottom - origin.top + 6)}px`;
  menu.style.left = `${Math.round(left - origin.left)}px`;
}

function openMenu(button, menu) {
  menu.hidden = false;
  button.setAttribute("aria-expanded", "true");
  placeMenu(menu, button);
  const outside = (event) => {
    if (!menu.contains(event.target) && !button.contains(event.target)) closeMenu();
  };
  const escape = (event) => {
    if (event.key !== "Escape") return;
    closeMenu();
    button.focus();
  };
  document.addEventListener("pointerdown", outside, { capture: true });
  document.addEventListener("keydown", escape);
  closeMenu = () => {
    document.removeEventListener("pointerdown", outside, { capture: true });
    document.removeEventListener("keydown", escape);
    menu.hidden = true;
    button.setAttribute("aria-expanded", "false");
    closeMenu = null;
  };
}

export function initLanguageMenu() {
  const button = $("language-open");
  const menu = $("language-menu");
  if (!button || !menu) return;
  button.onclick = () => (closeMenu ? closeMenu() : openMenu(button, menu));
}
