// Reparent the real controls once, after the settings module has loaded. An incomplete group leaves the flat view intact.
import { $ } from "../core/dom.js";

let stopFollowingSize;
function initSettingsTabs() {
  const list = $("settings-tabs");
  const tabs = [...list.querySelectorAll('[role="tab"]')];
  const panels = tabs.map((tab) => $(tab.getAttribute("aria-controls")));
  const wide = matchMedia("(min-width: 900px) and (min-height: 601px)");
  const orientation = () => list.setAttribute("aria-orientation", wide.matches ? "vertical" : "horizontal");
  stopFollowingSize?.();
  orientation();
  wide.addEventListener("change", orientation);
  stopFollowingSize = () => wide.removeEventListener("change", orientation);
  function select(index, focus) {
    tabs.forEach((tab, at) => {
      const selected = index === at;
      tab.setAttribute("aria-selected", String(selected));
      tab.tabIndex = selected ? 0 : -1;
      panels[at].hidden = !selected;
    });
    if (focus) tabs[index].focus({ preventScroll: true });
    const groups = $("public-settings");
    const header = document.querySelector("nav.tabs");
    const top = wide.matches && header ? header.getBoundingClientRect().bottom : 0;
    if (groups.getBoundingClientRect().top < top) groups.scrollIntoView({ block: "start" });
    tabs[index].scrollIntoView({ block: "nearest", inline: "nearest" });
  }
  tabs.forEach((tab, index) => {
    tab.onclick = () => select(index, false);
    tab.onkeydown = (event) => {
      if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.isComposing) return;
      const next = {
        Home: 0,
        End: tabs.length - 1,
        [wide.matches ? "ArrowDown" : "ArrowRight"]: (index + 1) % tabs.length,
        [wide.matches ? "ArrowUp" : "ArrowLeft"]: (index + tabs.length - 1) % tabs.length,
      }[event.key];
      if (!Number.isInteger(next)) return;
      event.preventDefault();
      select(next, true);
    };
  });
}

export function groupSettings() {
  const groups = $("public-settings");
  if (!groups.hidden) return;
  const destinations = [...groups.querySelectorAll("[data-cards]")].map((container) => ({
    container,
    cards: container.dataset.cards.split(" ").map((id) => $(id)),
  }));
  if (destinations.some(({ cards }) => cards.some((card) => !card))) return;
  const finalCheck = $("setting-check-at-end").closest(".setting-row");
  if (!finalCheck || !$("ignored-spots-row")) return;
  for (const { container, cards } of destinations) container.append(...cards);
  $("ignored-spots-row").before(finalCheck);
  $("advanced-card").hidden = true;
  initSettingsTabs();
  groups.hidden = false;
}
