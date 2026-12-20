// Local calendar periods shared by visit history and statistics.
import { displayLocale, language, t } from "../i18n/i18n.js";
import { dateStamp } from "../i18n/format.js";

const dateShortcuts = [
  ["today", "visits.today", "visits.today"],
  ["week", "visits.week", "visits.shortWeek"],
  ["current", "visits.thisMonth", "visits.shortMonth"],
];
export { dateShortcuts };
export function visitBounds(period, { day, week, month, from, through } = {}, now = Date.now()) {
  if (period === "day") return [day, day];
  if (period === "pastWeek" && week) return weekDates(week);
  if (period === "month" && month) {
    const [year, number] = month.split("-").map(Number);
    return [month + "-01", dateStamp(new Date(year, number, 0, 12))];
  }
  if (period === "interval") return [from, through].sort();
  const start = new Date(now);
  start.setHours(12, 0, 0, 0);
  if (period === "week") start.setDate(start.getDate() - ((start.getDay() + 6) % 7));
  else if (period === "current") start.setDate(1);
  else if (period === "recent") start.setDate(start.getDate() - 29);
  else if (period !== "today") return null;
  return [dateStamp(start), dateStamp(now)];
}
export function dateCounts(keys) {
  const counts = new Map();
  for (const key of keys) counts.set(key, (counts.get(key) || 0) + 1);
  return counts;
}
export function dateHeat(counts) {
  const busy = [...counts].filter((value) => value > 0).sort((a, b) => a - b);
  const top = busy[Math.floor(0.9 * (busy.length - 1))] || 1;
  return (n) => (!n ? 0 : n >= 0.8 * top ? 4 : n >= 0.55 * top ? 3 : n >= 0.3 * top ? 2 : 1);
}
export function visitTotal(n) {
  return n === 1 ? t("visits.oneVisit") : t("visits.totalCount", { n: n.toLocaleString(displayLocale()) });
}
export function formatDateKey(key, fields) {
  return new Date(key + "T12:00:00").toLocaleDateString(displayLocale(), fields);
}
export function periodCaption(period, dates) {
  const short = (key) => formatDateKey(key, { day: "numeric", month: "short", year: "numeric" });
  if (period === "day") return short(dates.day);
  if (period === "pastWeek") return weekCaption(weekDates(dates.week));
  if (period === "month") return formatDateKey(dates.month + "-01", { month: "long", year: "numeric" });
  if (period === "interval") return short(dates.from) + " – " + short(dates.through);
  if (period === "recent") return t("visits.monthSpan");
  const entry = dateShortcuts.find(([key]) => key === period);
  return entry ? t(entry[1]) : t("visits.anyTime");
}

// Work at local noon. Adding a fixed number of milliseconds can put a date on the wrong side of a clock change.
export function weekDates(day) {
  const monday = new Date(day + "T12:00:00");
  monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7));
  const sunday = new Date(monday);
  sunday.setDate(sunday.getDate() + 6);
  return [dateStamp(monday), dateStamp(sunday)];
}

function shortDateParts(format, date) {
  return format
    .formatToParts(date)
    .filter((part) => part.type !== "literal")
    .map((part) => part.value);
}

export function dayCaption(day) {
  const format = new Intl.DateTimeFormat(displayLocale(), { day: "numeric", month: "short", year: "numeric" });
  const date = new Date(day + "T12:00:00");
  return language === "ja" ? format.format(date) : shortDateParts(format, date).join(" ");
}

export function weekCaption([start, end], compact = false) {
  const first = new Date(start + "T12:00:00");
  const last = new Date(end + "T12:00:00");
  const format = new Intl.DateTimeFormat(displayLocale(), {
    day: "numeric",
    month: "short",
    year: compact ? undefined : "numeric",
  });
  // Some locales add both years to a New Year range even when the year option is omitted.
  if (language === "ja" && compact) {
    return start === end ? format.format(first) : format.format(first) + " – " + format.format(last);
  }
  if (compact) {
    const left = shortDateParts(format, first);
    const right = shortDateParts(format, last);
    if (start === end) return left.join(" ");
    if (left[0] === right[0]) return left[0] + " " + left[1] + "–" + right[1];
    if (left[1] === right[1]) return left[0] + "–" + right[0] + " " + left[1];
    return left.join(" ") + " – " + right.join(" ");
  }
  if (format.formatRange) return format.formatRange(first, last);
  return format.format(first) + " – " + format.format(last);
}

export function weeksInMonth(month, counts, today) {
  const cursor = new Date(month + "-01T12:00:00");
  const weeks = [];
  // Include all seven days of each week even when the month ends part-way through the week.
  while (dateStamp(cursor).startsWith(month) && dateStamp(cursor) <= today) {
    const [start, end] = weekDates(dateStamp(cursor));
    const through = end < today ? end : today;
    let count = 0;
    cursor.setTime(new Date(start + "T12:00:00").getTime());
    for (let i = 0; i < 7; i++) {
      const day = dateStamp(cursor);
      if (day <= through) count += counts.get(day) || 0;
      cursor.setDate(cursor.getDate() + 1);
    }
    if (count) weeks.push({ start, through, count });
  }
  return weeks;
}

export function periodNeighbors(period, dates, counts, now = Date.now()) {
  const unit = { day: "day", today: "day", week: "week", pastWeek: "week", current: "month", month: "month" }[period];
  if (!unit) return null;
  const [start, end] = visitBounds(period, dates, now);
  const today = dateStamp(now);
  let earlier, later;
  for (const [key, count] of counts) {
    if (!count || key > today) continue;
    if (key < start && (!earlier || key > earlier)) earlier = key;
    if (key > end && (!later || key < later)) later = key;
  }
  const choice = (key) => {
    if (!key) return null;
    if (unit === "month") return key.slice(0, 7) === today.slice(0, 7) ? ["current"] : ["month", key.slice(0, 7)];
    if (unit === "week") {
      const [monday, sunday] = weekDates(key);
      return today <= sunday ? ["week"] : ["pastWeek", monday];
    }
    return key === today ? ["today"] : ["day", key];
  };
  return { unit, start, end, earlier: choice(earlier), later: choice(later) };
}
