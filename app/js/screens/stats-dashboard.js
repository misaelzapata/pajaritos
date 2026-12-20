// History survives file deletion. Only link to an album that has matching local visits.
import { displayLocale, language, t } from "../i18n/i18n.js";
import { dateStamp } from "../i18n/format.js";
import { isNamedSpecies } from "../i18n/species-names.js";
import { dateCounts, periodCaption, visitBounds, visitTotal } from "./date-periods.js";
import { showDateChoices } from "./date-choices.js";

const statsItem = (suffix) => document.getElementById("stats-" + suffix);
let statsRange = { period: "all" };
let showWeekdays = false;
let fullRanking = false;

export function measuredVisits(rows) {
  return rows
    .filter(({ time }) => Number.isFinite(time))
    .map((row) => ({
      ...row,
      day: dateStamp(row.time),
      names: [...new Set(row.names)].filter(isNamedSpecies),
    }));
}

export function activitySummary(entries, files, range, now = Date.now()) {
  const bounds = visitBounds(range.period, range, now);
  const matches = (row) => !bounds || (row.day >= bounds[0] && row.day <= bounds[1]);
  const hours = Array(24).fill(0);
  const weekdays = Array(7).fill(0);
  const birds = new Map();
  let count = 0;
  for (const row of entries) {
    if (!matches(row)) continue;
    const when = new Date(row.time);
    count++;
    hours[when.getHours()]++;
    weekdays[(when.getDay() + 6) % 7]++;
    for (const name of row.names) {
      const bird = birds.get(name) || { name, total: 0, available: 0, imageAt: -Infinity };
      bird.total++;
      birds.set(name, bird);
    }
  }
  for (const row of files) {
    if (!matches(row)) continue;
    for (const name of row.names) {
      const bird = birds.get(name);
      if (!bird) continue;
      bird.available++;
      if (row.time < bird.imageAt) continue;
      const image = row.image?.(name);
      if (image) {
        bird.image = image;
        bird.imageAt = row.time;
      }
    }
  }
  return { count, hours, weekdays, birds: [...birds.values()] };
}

function statElement(tag, text) {
  const node = document.createElement(tag);
  if (text != null) node.textContent = text;
  return node;
}

function plotActivity(summary) {
  const locale = displayLocale();
  const values = showWeekdays ? summary.weekdays : summary.hours;
  const highest = Math.max(...values);
  const hour = (n) => String(n % 24).padStart(2, "0") + ":00";
  const weekday = (n, width) => new Date(2024, 0, 1 + n, 12).toLocaleDateString(locale, { weekday: width });
  const fullLabel = (n) =>
    showWeekdays ? weekday(n, "long") : t("stats.interval", { start: hour(n), end: hour(n + 1) });
  const shortLabel = (n) => (showWeekdays ? weekday(n, "short").replace(/\.$/, "") : n % 6 === 0 ? hour(n) : "");
  statsItem("hourly").setAttribute("aria-pressed", String(!showWeekdays));
  statsItem("weekdays").setAttribute("aria-pressed", String(showWeekdays));
  const plot = statsItem("columns");
  const data = statsItem("data");
  plot.replaceChildren();
  data.replaceChildren();
  plot.classList.toggle("week", showWeekdays);
  const peaks = [];
  values.forEach((value, index) => {
    const label = fullLabel(index);
    const peak = value === highest;
    if (peak) peaks.push(label);
    const column = statElement("div");
    const bar = statElement("i");
    bar.style.height = Math.round((100 * value) / highest) + "%";
    column.classList.toggle("peak", peak);
    column.classList.toggle("empty", !value);
    column.title = t("stats.sameHour", { period: label, count: visitTotal(value) });
    if (value && (showWeekdays || highest < 10)) bar.append(statElement("b", String(value)));
    column.append(bar, statElement("small", shortLabel(index)));
    plot.append(column);
    const row = statElement("div");
    row.append(statElement("dt", label), statElement("dd", String(value)));
    row.classList.toggle("peak", peak);
    data.append(row);
  });
  const insight = statsItem("insight");
  const title = showWeekdays ? t("stats.busiestDay") : t("stats.busiest");
  const period = peaks.length > 1 ? t("stats.tied", { n: peaks.length }) : peaks[0];
  insight.replaceChildren(
    statElement("span", title),
    statElement("strong", t("stats.sameHour", { period, count: visitTotal(highest) })),
  );
}

function renderRanking(birds, openVisits) {
  const holder = statsItem("ranking");
  const limit = 5;
  holder.replaceChildren();
  if (!birds.length) holder.append(statElement("p", t("stats.noRanking")));
  for (const bird of fullRanking ? birds : birds.slice(0, limit)) {
    const { name, title, image, total, available } = bird;
    // Leave space for the Japanese name and its availability note beside a single-line action.
    const separateCount = language === "ja" && available > 0 && available !== total;
    const row = statElement(available && !separateCount ? "button" : "div");
    row.className = "stats-bird";
    const picture = statElement(image ? "img" : "span");
    if (image) {
      picture.alt = "";
      picture.loading = "lazy";
      picture.src = image;
    } else {
      picture.className = "stats-silhouette";
      picture.setAttribute("aria-hidden", "true");
    }
    const identity = statElement("span", bird.title);
    identity.title = title;
    const remaining = available ? t("stats.remainingFiles", { n: available }) : t("stats.historyOnly");
    if (available !== total) identity.append(statElement("small", remaining));
    const tally = statElement("b", total.toLocaleString(displayLocale()));
    const history = t("stats.sightings", { n: total });
    tally.title = history;
    const action = separateCount ? statElement("button") : row;
    if (separateCount) {
      action.className = "stats-open-count";
      action.append(tally);
    }
    if (available) {
      action.type = "button";
      const open = t("stats.openSpecies", { name: title, n: available });
      action.setAttribute("aria-label", open + (language === "ja" ? "" : ". ") + history);
      action.onclick = () => openVisits(name, statsRange);
    }
    row.append(picture, identity, separateCount ? action : tally);
    holder.append(row);
  }
  const more = statsItem("more");
  more.hidden = birds.length <= limit;
  more.textContent = fullRanking ? t("stats.fewerSpecies") : t("stats.moreSpecies");
  more.setAttribute("aria-expanded", String(fullRanking));
  more.onclick = () => {
    fullRanking = !fullRanking;
    renderRanking(birds, openVisits);
    if (fullRanking)
      [...holder.children]
        .slice(limit)
        .map((row) => (row.matches("button") ? row : row.querySelector("button")))
        .find(Boolean)
        ?.focus();
  };
}

export function mountStats({ entries, files, label, openVisits }) {
  const history = measuredVisits(entries);
  const retained = files === entries ? history : measuredVisits(files);
  const counts = dateCounts(history.map((row) => row.day));
  const change = (period, value) => {
    statsRange = { period };
    if (period === "month" || period === "day") statsRange[period] = value;
    if (period === "pastWeek") statsRange.week = value;
    fullRanking = false;
    paint();
  };
  function paint() {
    const { period } = statsRange;
    showDateChoices(statsItem("shortcuts"), counts, period, statsRange, change, false);
    statsItem("period").textContent = periodCaption(period, statsRange);
    statsItem("period").hidden = period !== "pastWeek" && !statsItem("day-controls").hidden;
    const summary = activitySummary(history, retained, statsRange);
    const { count, birds, hours } = summary;
    const number = (value) => value.toLocaleString(displayLocale());
    statsItem("shortcuts").parentElement.hidden = !history.length;
    statsItem("highlights").hidden = !history.length;
    statsItem("count").textContent = number(count);
    statsItem("count-label").textContent = t(count === 1 ? "stats.visit" : "stats.visits");
    statsItem("distinct-label").textContent = t(birds.length === 1 ? "stats.oneSpecies" : "stats.species2");
    statsItem("distinct").textContent = number(birds.length);
    const hour = hours.indexOf(Math.max(...hours));
    statsItem("hand").setAttribute("transform", "rotate(" + (hour % 12) * 30 + " 24 24)");
    statsItem("peak").textContent = count ? t("stats.peakAt", { hour: String(hour).padStart(2, "0") }) : "—";
    statsItem("quiet").hidden = !!count;
    statsItem("note").hidden = !history.length;
    statsItem("charts").hidden = !count;
    if (!count) {
      statsItem("quiet").textContent = t(history.length ? "stats.quiet" : "stats.noVisitsToCountYetWhenBirdsComeYou");
      statsItem("ranking").replaceChildren();
      return;
    }
    for (const bird of birds) {
      bird.title = label(bird.name);
    }
    const locale = displayLocale();
    birds.sort((a, b) => b.total - a.total || a.title.localeCompare(b.title, locale));
    const chart = (days) => {
      showWeekdays = days;
      plotActivity(summary);
    };
    statsItem("hourly").onclick = () => chart(false);
    statsItem("weekdays").onclick = () => chart(true);
    chart(showWeekdays);
    renderRanking(birds, openVisits);
  }
  paint();
}
