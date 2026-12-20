// Product links remain in-page navigation before the tab behavior is available.
const tablist = document.querySelector("[data-tabs]");
const tabs = [...tablist.querySelectorAll("a")];
const panels = tabs.map((tab) => document.querySelector(tab.hash));
const languages = document.querySelectorAll("[data-language]");

tablist.setAttribute("role", "tablist");
tabs.forEach((tab, index) => {
  tab.setAttribute("role", "tab");
  tab.setAttribute("aria-controls", panels[index].id);
  panels[index].setAttribute("role", "tabpanel");
  panels[index].setAttribute("aria-labelledby", tab.id);
  panels[index].tabIndex = 0;
});

function select(index) {
  tabs.forEach((tab, position) => {
    const active = position === index;
    tab.setAttribute("aria-selected", String(active));
    tab.tabIndex = active ? 0 : -1;
    panels[position].hidden = !active;
  });
  for (const language of languages) language.hash = index === 0 ? "" : tabs[index].hash;
}

function syncHash() {
  const index = tabs.findIndex((tab) => tab.hash === location.hash);
  if (index >= 0 || !location.hash) select(Math.max(index, 0));
}

function activate(index) {
  const hash = tabs[index].hash;
  if (location.hash !== hash) history.pushState(null, "", hash);
  select(index);
}

tablist.addEventListener("click", (event) => {
  const index = tabs.indexOf(event.target.closest("a"));
  if (index < 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
  event.preventDefault();
  activate(index);
});

tablist.addEventListener("keydown", (event) => {
  const index = tabs.indexOf(event.target);
  if (index < 0) return;
  const next = {
    ArrowLeft: (index + tabs.length - 1) % tabs.length,
    ArrowRight: (index + 1) % tabs.length,
    Home: 0,
    End: tabs.length - 1,
    " ": index,
  }[event.key];
  if (next === undefined) return;
  event.preventDefault();
  tabs[next].focus();
  activate(next);
});

addEventListener("hashchange", syncHash);
select(0);
syncHash();
