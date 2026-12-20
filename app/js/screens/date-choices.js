// The same date choices work in the visits sidebar and the activity dashboard.
import { displayLocale, t } from "../i18n/i18n.js";
import { closeDialog, openDialog } from "../ui/dialogs.js";
import { dateStamp } from "../i18n/format.js";
import { dateShortcuts, dateHeat, visitTotal, formatDateKey, periodCaption } from "./date-periods.js";
import { dayCaption, periodNeighbors, visitBounds, weekCaption, weeksInMonth } from "./date-periods.js";

const recentDays = [];
function dateButton(label) {
  const button = document.createElement("button");
  button.type = "button";
  button.textContent = label;
  return button;
}
function monthKeys(counts, today) {
  const keys = new Set([today.slice(0, 7)]);
  for (const day of counts.keys()) keys.add(day.slice(0, 7));
  return [...keys].sort().reverse();
}
/* The native modal supplies focus management. Only the wide layouts anchor it to the current control. */
export function openVisitPicker(dialog, anchor) {
  const place = () => {
    if (!dialog.open) return;
    const box = anchor.getBoundingClientRect();
    const column = dialog.id === "date-picker" && anchor.closest(".panel");
    const left = column ? column.getBoundingClientRect().left + 16 : box.left;
    const clamp = (point, maximum) => Math.round(Math.max(12, Math.min(point, maximum - 12))) + "px";
    dialog.style.setProperty("--picker-left", clamp(left, innerWidth - dialog.offsetWidth));
    dialog.style.setProperty("--picker-top", clamp(box.bottom + 8, innerHeight - dialog.offsetHeight));
  };
  openDialog(dialog.id, undefined, anchor);
  if (!dialog.open) return;
  dialog.scrollTop = 0;
  place();
  const size = new ResizeObserver(place);
  size.observe(dialog);
  window.addEventListener("resize", place);
  dialog.addEventListener(
    "close",
    () => {
      size.disconnect();
      window.removeEventListener("resize", place);
    },
    { once: true },
  );
}
function showDatePicker(counts, current, choose, allowRange, anchor, weekStart) {
  const item = (suffix) => document.getElementById("picker-" + suffix);
  const dialog = document.getElementById("date-picker");
  const select = item("month");
  const today = dateStamp(Date.now());
  const months = monthKeys(counts, today);
  const level = dateHeat(counts.values());
  const finish = (period, value) => {
    closeDialog(dialog.id);
    if (period === "day") {
      const previous = recentDays.indexOf(value);
      if (previous >= 0) recentDays.splice(previous, 1);
      recentDays.unshift(value);
      recentDays.length = Math.min(recentDays.length, 4);
    }
    choose(period, value);
  };
  const pick = (day, label) => {
    const button = dateButton(label);
    button.dataset.day = day;
    button.onclick = () => finish("day", day);
    return button;
  };
  const recent = recentDays.filter((key) => counts.has(key));
  let showWeeks = !!weekStart;
  item("recent-dates").replaceChildren(
    ...recent.map((key) => pick(key, formatDateKey(key, { day: "numeric", month: "short", year: "2-digit" }))),
  );
  select.replaceChildren();
  for (const month of months) {
    select.add(new Option(formatDateKey(month + "-01", { month: "long", year: "numeric" }), month));
  }
  const selected = current?.slice(0, 7);
  select.value = months.includes(selected) ? selected : months[0];
  function drawMonth() {
    const key = select.value;
    item("previous").disabled = select.selectedIndex === months.length - 1;
    item("next").disabled = select.selectedIndex === 0;
    item("days").hidden = item("guide").hidden = showWeeks;
    item("weeks").hidden = !showWeeks;
    item("recents").hidden = showWeeks || !recent.length;
    for (const [name, active] of [
      ["by-week", showWeeks],
      ["by-day", !showWeeks],
    ]) {
      item(name).classList.toggle("is-on", active);
      item(name).setAttribute("aria-pressed", String(active));
    }
    if (showWeeks) {
      const rows = weeksInMonth(key, counts, today).map(({ start, through, count }) => {
        const button = dateButton(weekCaption([start, through], true));
        const total = document.createElement("small");
        total.textContent = visitTotal(count);
        button.append(total);
        button.dataset.week = start;
        button.setAttribute("aria-pressed", String(start === weekStart));
        button.setAttribute(
          "aria-label",
          t("visits.dayTotal", { day: weekCaption([start, through]), total: total.textContent }),
        );
        button.onclick = () => (through === today ? finish("week") : finish("pastWeek", start));
        return button;
      });
      item("weeks").replaceChildren(...rows);
      if (!rows.length) item("weeks").textContent = visitTotal(0);
      return;
    }
    const [year, month] = key.split("-").map(Number);
    const start = (new Date(year, month - 1, 1, 12).getDay() + 6) % 7;
    const last = new Date(year, month, 0, 12).getDate();
    const grid = item("days");
    grid.replaceChildren();
    for (let i = 0; i < 7; i++) {
      const weekday = document.createElement("span");
      weekday.textContent = new Date(2024, 0, 1 + i).toLocaleDateString(displayLocale(), { weekday: "narrow" });
      weekday.setAttribute("aria-hidden", "true");
      grid.append(weekday);
    }
    for (let i = 0; i < start; i++) grid.append(document.createElement("span"));
    for (let i = 1; i <= last; i++) {
      const day = key + "-" + String(i).padStart(2, "0");
      const count = counts.get(day) || 0;
      const button = pick(day, String(i));
      button.disabled = !count;
      button.dataset.level = String(level(count));
      if (day === today) button.setAttribute("aria-current", "date");
      button.setAttribute("aria-pressed", String(day === current));
      const longDate = formatDateKey(day, { dateStyle: "full" });
      button.title = t("visits.dayTotal", { day: longDate, total: visitTotal(count) });
      button.setAttribute("aria-label", button.title);
      grid.append(button);
    }
  }
  item("by-day").onclick = () => {
    showWeeks = false;
    drawMonth();
  };
  item("by-week").onclick = () => {
    showWeeks = true;
    drawMonth();
  };
  const move = (step) => {
    select.selectedIndex += step;
    drawMonth();
    if (document.activeElement === document.body || document.activeElement?.disabled) select.focus();
  };
  item("previous").onclick = () => move(1);
  item("next").onclick = () => move(-1);
  item("full-month").onclick = () => finish("month", select.value);
  item("all").onclick = () => finish("all");
  item("recent").onclick = () => finish("recent");
  item("interval").hidden = !allowRange;
  item("interval").onclick = () => finish("interval");
  item("close").onclick = () => closeDialog(dialog.id);
  select.onchange = drawMonth;
  drawMonth();
  openVisitPicker(dialog, anchor);
  const list = item(showWeeks ? "weeks" : "days");
  const active = list.querySelector('[aria-pressed="true"]:enabled') || list.querySelector("button:enabled");
  (active || select).focus({ preventScroll: true });
}
export function showDateChoices(holder, counts, period, dates, choose, allowRange = true) {
  const now = Date.now();
  let largeCounts = false;
  for (const [key, words, compact] of dateShortcuts) {
    let button = holder.querySelector('[data-period="' + key + '"]');
    if (!button) {
      button = dateButton("");
      button.dataset.period = key;
      button.append(document.createElement("span"), document.createElement("span"), document.createElement("small"));
      holder.append(button);
    }
    const [from, to] = visitBounds(key, {}, now);
    let total = 0;
    for (const [day, count] of counts) if (day >= from && day <= to) total += count;
    button.children[0].textContent = t(words);
    button.children[1].textContent = t(compact);
    button.lastChild.textContent = total.toLocaleString(displayLocale());
    if (button.lastChild.textContent.length > 3) largeCounts = true;
    button.setAttribute("aria-pressed", String(key === period));
    button.setAttribute("aria-label", t("visits.dayTotal", { day: t(words), total: visitTotal(total) }));
    button.onclick = () => choose(key);
  }
  holder.classList.toggle("large-counts", largeCounts);
  let calendar = holder.querySelector(".date-pick");
  if (!calendar) {
    calendar = dateButton("");
    calendar.className = "date-pick";
    calendar.setAttribute("aria-haspopup", "dialog");
    calendar.innerHTML =
      '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="5.5" width="16" height="14.5" rx="2.5"/><path d="M4 10h16M8.5 3.5v4M15.5 3.5v4"/></svg><span></span>';
    holder.append(calendar);
  }
  calendar.lastChild.textContent = t("visits.day");
  calendar.title = t("visits.chooseDate");
  calendar.setAttribute("aria-label", calendar.title);
  calendar.setAttribute("aria-pressed", String(["day", "month", "pastWeek", "interval", "recent"].includes(period)));
  calendar.disabled = !counts.size;
  const step = periodNeighbors(period, dates, counts, now);
  let current = step?.start || (period === "interval" ? dates.from : dateStamp(now));
  if (step?.unit === "week") {
    // The first visit can fall in the next month even though the week started in the previous one.
    current = [...counts.keys()].find((key) => key >= step.start && key <= step.end) || step.end;
  }
  calendar.onclick = () => showDatePicker(counts, current, choose, allowRange, calendar);
  const prefix = holder.id === "visit-shortcuts" ? "visit-" : "stats-";
  const control = (name) => document.getElementById(prefix + name);
  control("day-controls").hidden = !step;
  if (!step) return calendar;
  const label = control("day-label");
  const directions = {
    day: ["visits.earlierDay", "visits.laterDay"],
    week: ["visits.earlierWeek", "visits.laterWeek"],
    month: ["visits.earlierMonth", "visits.laterMonth"],
  };
  const { unit, start, end } = step;
  for (const [index, direction] of ["earlier", "later"].entries()) {
    const button = control(direction);
    const target = step[direction];
    button.disabled = !target;
    button.title = t(directions[unit][index]);
    button.setAttribute("aria-label", button.title);
    button.onclick = () => {
      if (!target) return;
      choose(...target);
      if (button.disabled) (label.hidden ? control("month") : label).focus({ preventScroll: true });
    };
  }
  const caption =
    unit === "week" ? weekCaption([start, end]) : periodCaption(unit, { day: start, month: start.slice(0, 7) });
  label.textContent = unit === "week" ? weekCaption([start, end], true) : unit === "day" ? dayCaption(start) : caption;
  label.title = caption;
  label.setAttribute("aria-label", caption + " · " + t("visits.chooseDate"));
  label.onclick = () => showDatePicker(counts, current, choose, allowRange, label, unit === "week" ? start : "");
  return calendar;
}
