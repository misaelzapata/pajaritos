// The Multivista ribbon in the page corner, which a person may close for good.
import { $ } from "../core/dom.js";
import { IS_COMPUTER_PAGE } from "../core/env.js";
import { language } from "../i18n/i18n.js";

const CLOSED_KEY = "pajaritos-multivista-ribbon-closed";
// The download page exists in Spanish and English; every other language reads the English one.
const DOWNLOAD_PAGES = { es: "https://pajaritos.app/downloads/", other: "https://pajaritos.app/en/downloads/" };

function wasClosed() {
  try {
    return localStorage.getItem(CLOSED_KEY) === "1";
  } catch (error) {
    return false;
  }
}

// A saved page from before the ribbon has none; the language must still change there.
export function renderMultivistaRibbon() {
  const link = $("multivista-ribbon-link");
  if (link) link.href = DOWNLOAD_PAGES[language] || DOWNLOAD_PAGES.other;
}

// The computer's own page is Multivista itself, so it never offers it.
export function initMultivistaRibbon() {
  const ribbon = $("multivista-ribbon");
  if (!ribbon) return;
  ribbon.hidden = IS_COMPUTER_PAGE || wasClosed();
  if (ribbon.hidden) return;
  renderMultivistaRibbon();
  $("multivista-ribbon-close").onclick = () => {
    // A keyboard user keeps a place in the header once the ribbon is gone.
    const hadFocus = ribbon.contains(document.activeElement);
    ribbon.hidden = true;
    if (hadFocus) $("help").focus({ preventScroll: true });
    try {
      localStorage.setItem(CLOSED_KEY, "1");
    } catch (error) {
      // Without storage the ribbon still stays closed until the page reloads.
    }
  };
}
