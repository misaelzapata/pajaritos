// App information and installer availability on the public site.
import { $, RUNTIME_TAB_IDS } from "../core/dom.js";
import { isPublicSite } from "../core/env.js";
import { t } from "../i18n/i18n.js";
import { openJoinScanner } from "../multivista/scan-entry.js";
import { openDialog } from "../ui/dialogs.js";

let available = new Set();
let latestRequest = 0;

export function renderMoreScreen() {
  if (!isPublicSite() || !$("more-tabs")) return;
  $("more-downloads-offline").hidden = navigator.onLine;
  for (const link of $("more-downloads").querySelectorAll("[data-platform]")) {
    link.querySelector("span").textContent = t(
      available.has(link.dataset.platform) ? "more.download" : "more.comingSoon",
    );
  }
}

// The same catalogue supplies the download page. Only its platform names can affect these fixed links.
async function checkDownloads() {
  const request = ++latestRequest;
  if (!isPublicSite() || !navigator.onLine || !$("more-tabs") || $("more-downloads").hidden) return;
  let files;
  try {
    const response = await fetch("/downloads/available.json", {
      mode: "same-origin",
      credentials: "omit",
      cache: "no-store",
      redirect: "error",
      referrerPolicy: "no-referrer",
    });
    if (response.ok) files = (await response.json()).files;
  } catch {
    // The download page remains reachable even when the catalogue could not be read.
  }
  if (request !== latestRequest) return;
  available = new Set(Array.isArray(files) ? files.filter((file) => file?.name).map((file) => file.platform) : []);
  renderMoreScreen();
}

function connectionChanged() {
  renderMoreScreen();
  if ($("panel-more").classList.contains("is-active")) checkDownloads();
}

function initMoreTabs(tabList) {
  const tabs = [...tabList.querySelectorAll('[role="tab"]')];
  function select(next) {
    for (const tab of tabs) {
      const active = tab === next;
      tab.setAttribute("aria-selected", String(active));
      tab.tabIndex = active ? 0 : -1;
      $(tab.getAttribute("aria-controls")).hidden = !active;
    }
    checkDownloads();
  }
  for (const [index, tab] of tabs.entries()) {
    tab.onclick = () => select(tab);
    tab.onkeydown = (event) => {
      if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.isComposing) return;
      const next = {
        Home: 0,
        End: tabs.length - 1,
        ArrowLeft: (index + tabs.length - 1) % tabs.length,
        ArrowRight: (index + 1) % tabs.length,
      }[event.key];
      if (!Number.isInteger(next)) return;
      event.preventDefault();
      select(tabs[next]);
      tabs[next].focus();
    };
  }
}

export function initMoreScreen() {
  if (!isPublicSite()) return;
  $("more-scan").onclick = (event) => openJoinScanner(event.currentTarget);
  $("more-privacy").onclick = () => openDialog("about-privacy-dialog", "about-privacy-close", $("more-privacy"));
  const tabList = $("more-tabs");
  if (tabList) {
    initMoreTabs(tabList);
    addEventListener("online", connectionChanged);
    addEventListener("offline", connectionChanged);
    renderMoreScreen();
  } else {
    // Saved pages before v149 have one panel. Keep the common controls and drop the retired form and links.
    const panel = $("panel-more");
    panel.querySelector("form")?.closest(".card")?.remove();
    for (const item of panel.querySelectorAll("footer a, footer p")) item.remove();
  }
  $(RUNTIME_TAB_IDS.more).hidden = false;
  $("panel-more").hidden = false;
}
