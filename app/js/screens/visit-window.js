// Calendar days follow the device's time zone. Only the visible page creates media elements.
import { displayLocale, t } from "../i18n/i18n.js";

import { dateStamp } from "../i18n/format.js";

import { dateCounts, periodCaption, visitBounds, visitTotal } from "./date-periods.js";
import { showDateChoices } from "./date-choices.js";
import { createVisitFilters } from "./visit-filters.js";
export { visitBounds };
const visitsPerPage = 24;
let stopDateClock;
export function visitPage(items, requested) {
  const count = Math.ceil(items.length / visitsPerPage);
  const index = Math.max(0, Math.min(count - 1, requested));
  const offset = index * visitsPerPage;
  return { count, index, items: items.slice(offset, offset + visitsPerPage) };
}

export function visitGroups(items, pageItems) {
  // A day may cross a page boundary. Its count and selection include every matching visit that day.
  const groups = new Map();
  const date = new Intl.DateTimeFormat(displayLocale(), {
    weekday: "short",
    day: "numeric",
    month: "long",
    year: "numeric",
  });
  for (const visit of pageItems) {
    const key = dateStamp(visit.recordedAt);
    if (!groups.has(key)) groups.set(key, { label: date.format(visit.recordedAt), visible: [], all: [] });
    groups.get(key).visible.push(visit);
  }
  for (const visit of items) groups.get(dateStamp(visit.recordedAt))?.all.push(visit);
  return [...groups.values()];
}

export function visitSelection(rows, all, chosen, canChoose) {
  const eligible = rows.filter(canChoose);
  const marked = (visit) => chosen.has(String(visit.id));
  const selected = all.filter((visit) => marked(visit) && canChoose(visit));
  const inside = eligible.filter(marked).length;
  return {
    eligible,
    selected,
    outside: selected.length - inside,
    complete: !!eligible.length && inside === eligible.length,
  };
}

export function createVisitWindow({ redraw, clearFilters, chosen, canChoose, change, toggleUnconfirmed }) {
  const control = (name) => document.getElementById("visit-" + name);
  const period = control("period"),
    day = control("day"),
    month = control("month"),
    from = control("from"),
    through = control("through"),
    review = control("review"),
    toggle = control("select-results"),
    pageSelect = control("page");
  let days = [],
    page = 0,
    returnPage = 0,
    reviewing = false,
    selecting = false;
  let rows = [],
    all = [],
    selection = null;
  let pickedMonth = "";
  let week = "";
  const restart = () => {
    page = 0;
    reviewing = false;
  };
  const reset = () => {
    pickedMonth = "";
    week = "";
    restart();
    period.value = "all";
    day.value = month.value = from.value = through.value = "";
    control("order-notice").hidden = true;
  };
  const update = () => {
    restart();
    redraw();
  };
  control("clear").onclick = () => {
    reset();
    clearFilters();
    redraw();
    control("shortcuts").querySelector("button")?.focus({ preventScroll: true });
  };
  const filters = createVisitFilters(
    () => {
      clearFilters();
      update();
    },
    () => {
      if (!toggleUnconfirmed) return;
      reset();
      toggleUnconfirmed();
      redraw();
    },
  );
  let currentDay = dateStamp(Date.now());
  let timer;
  stopDateClock?.();
  function followDate() {
    clearTimeout(timer);
    const now = new Date();
    const previous = currentDay;
    if (!document.hidden) {
      currentDay = dateStamp(now);
      const next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
      timer = setTimeout(followDate, next - now + 100);
    }
    if (previous !== currentDay && !document.hidden) {
      if (["today", "week", "current", "recent"].includes(period.value)) restart();
      redraw();
    }
  }
  document.addEventListener("visibilitychange", followDate);
  stopDateClock = () => {
    clearTimeout(timer);
    document.removeEventListener("visibilitychange", followDate);
  };
  followDate();

  const dates = () => ({ day: day.value, week, month: month.value, from: from.value, through: through.value });
  function choosePeriod(key, value) {
    period.value = key;
    week = key === "pastWeek" ? value : "";
    if (key === "day") day.value = value;
    if (key === "month") pickedMonth = value;
    control("order-notice").hidden = true;
    update();
  }
  period.onchange = () => choosePeriod(period.value, day.value);
  day.onchange = update;
  month.onchange = () => choosePeriod(month.value === currentDay.slice(0, 7) ? "current" : "month", month.value);
  from.onchange = through.onchange = () => {
    const reversed = from.value && through.value && from.value > through.value;
    if (reversed) [from.value, through.value] = [through.value, from.value];
    control("order-notice").hidden = !reversed;
    update();
  };
  function dated(entries) {
    control("dates").hidden = !entries.length;
    if (!entries.length) {
      reset();
      return [];
    }
    const keys = entries.map((visit) => dateStamp(visit.recordedAt));
    days = [...new Set(keys)].sort();
    const first = days[0] || dateStamp(Date.now());
    const last = days.at(-1) || first;
    day.value ||= last;
    from.value ||= first;
    through.value ||= last;
    for (const input of [day, from, through]) {
      input.min = first;
      input.max = last;
    }
    if (period.value === "today") day.value = currentDay;
    const byMonth = period.value === "month" || period.value === "current";
    control("range").hidden = period.value !== "interval";
    month.hidden = !byMonth;
    control("day-label").hidden = byMonth;
    if (byMonth) {
      const previous = period.value === "current" ? currentDay.slice(0, 7) : pickedMonth || month.value;
      pickedMonth = "";
      const months = new Set(days.map((key) => key.slice(0, 7)).reverse());
      if (previous) months.add(previous);
      const format = new Intl.DateTimeFormat(displayLocale(), { month: "short", year: "numeric" });
      month.replaceChildren();
      for (const key of [...months].sort().reverse()) {
        const label = format.format(new Date(key + "-01T12:00:00"));
        month.add(new Option(label, key));
      }
      if (previous) month.value = previous;
    }
    showDateChoices(control("shortcuts"), dateCounts(keys), period.value, dates(), choosePeriod);
    const bounds = visitBounds(period.value, dates());
    return bounds ? entries.filter((_, i) => keys[i] >= bounds[0] && keys[i] <= bounds[1]) : entries;
  }
  const go = (index, atEnd) => {
    page = index;
    redraw();
    if (atEnd) {
      pageSelect.focus({ preventScroll: true });
      pageSelect.scrollIntoView({ block: "start" });
    }
  };
  for (const suffix of ["", "-end"]) {
    control("previous" + suffix).onclick = () => go(page - 1, !!suffix);
    control("next" + suffix).onclick = () => go(page + 1, !!suffix);
  }
  pageSelect.onchange = () => go(Number(pageSelect.value), false);
  review.onclick = () => {
    if (!reviewing) returnPage = page;
    reviewing = !reviewing;
    page = reviewing ? 0 : returnPage;
    redraw();
  };
  toggle.onclick = () => {
    if (selection) change(selection.eligible, !selection.complete);
  };

  function drawSelection() {
    control("selection-tools").hidden = !selecting;
    const photos = document.getElementById("show-photos");
    photos.disabled = selecting && !!selection.selected.length;
    photos.title = photos.disabled ? t("visits.keepSelection") : "";
    if (!selecting) return;
    const { eligible, selected, complete, outside } = selection;
    toggle.hidden = reviewing || !eligible.length;
    toggle.setAttribute("aria-pressed", String(complete));
    toggle.textContent = t(complete ? "visits.unselectResults" : "visits.selectResults", { n: eligible.length });
    review.hidden = !selected.length;
    review.setAttribute("aria-pressed", String(reviewing));
    review.textContent = t(reviewing ? "visits.backToResults" : "visits.reviewChosen");
    const notes = [];
    if (!reviewing && rows.length > visitsPerPage && eligible.length) notes.push(t("visits.allPages"));
    if (!reviewing && outside) notes.push(t("visits.outside", { n: outside }));
    control("selection-note").textContent = notes.join(" ");
  }
  function refreshSelection() {
    if (!selecting) return;
    if (reviewing) return redraw();
    selection = visitSelection(rows, all, chosen, canChoose);
    drawSelection();
  }
  function groups(results, entries, { choosing, filtered, videos, pending = 0, onlyPending = false }) {
    rows = results;
    all = entries;
    selecting = choosing;
    selection = selecting ? visitSelection(rows, all, chosen, canChoose) : { selected: [] };
    if (reviewing && !selection.selected.length) {
      reviewing = false;
      page = returnPage;
    }
    const descriptions = filters({ count: results.length, pending, onlyPending, choosing, videos });
    const active = filtered || onlyPending || period.value !== "all";
    control("clear").hidden = !active || (!entries.length && period.value === "all");
    control("save-scope").hidden = selecting || !active || !videos || onlyPending;
    drawSelection();
    const items = reviewing ? selection.selected : results;
    const scope = reviewing
      ? t("visits.reviewChosen")
      : onlyPending
        ? t("visits.unconfirmedOnly")
        : periodCaption(period.value, dates());
    const summary = control("date-summary");
    summary.replaceChildren();
    const choice = document.createElement("span");
    choice.className = "visit-filter-names";
    if (!reviewing && descriptions.length) choice.textContent = descriptions.join(" · ") + " · ";
    const dateShown = !reviewing && !onlyPending && ["day", "month"].includes(period.value);
    const total = visitTotal(items.length);
    summary.append(choice, dateShown ? total : t("visits.dayTotal", { day: scope, total }));
    const current = visitPage(items, page);
    page = current.index;
    control("pages").hidden = control("pages-end").hidden = current.count < 2;
    if (current.count > 1) {
      const limits = (index) =>
        t("visits.resultRange", {
          first: index * visitsPerPage + 1,
          last: Math.min((index + 1) * visitsPerPage, items.length),
          n: items.length,
        });
      for (const suffix of ["", "-end"]) {
        control("previous" + suffix).disabled = !page;
        control("next" + suffix).disabled = page + 1 >= current.count;
      }
      if (pageSelect.dataset.key !== limits(0)) {
        pageSelect.replaceChildren();
        for (let index = 0; index < current.count; index++) pageSelect.add(new Option(limits(index), String(index)));
        pageSelect.dataset.key = limits(0);
      }
      pageSelect.value = String(page);
      control("range-label").textContent = limits(page);
    }
    return visitGroups(items, current.items);
  }
  return {
    dated,
    groups,
    restart,
    reset,
    refreshSelection,
    snapshot: () => ({ period: period.value, ...dates(), page, returnPage, reviewing }),
    restore: (state) => {
      if (!state) return;
      period.value = state.period;
      day.value = state.day || "";
      week = state.week || "";
      pickedMonth = state.month || "";
      from.value = state.from || "";
      through.value = state.through || "";
      page = state.page || 0;
      returnPage = state.returnPage || 0;
      reviewing = !!state.reviewing;
    },
    isReviewing: () => reviewing,
    isDated: () => period.value !== "all",
  };
}
