// Localized dates, durations, sizes and counts.
import japanese from "../../locales/ja-display.js";
import { displayLocale, language, t } from "./i18n.js";
// Diagnostic timestamps use a 24-hour clock because locale defaults can otherwise produce ambiguous times.
export function wireClockTime(timestamp, includeSeconds = true) {
  return new Date(timestamp).toLocaleTimeString("es-AR", {
    hour: "2-digit",
    minute: "2-digit",
    ...(includeSeconds ? { second: "2-digit" } : {}),
    hourCycle: "h23",
  });
}
// Legacy clock formatting recognizes labels on previously uploaded visits.
export function legacyWireClockTime(timestamp) {
  return new Date(timestamp).toLocaleTimeString("es-AR");
}
// Display distances use centimeters below one meter and tenths of a meter above it.
// Screen distances pass displayLocale() to formatDistance; wire output keeps its default locale.
export function formatDistance(distanceMeters, locale = "es-AR") {
  return distanceMeters == null
    ? ""
    : distanceMeters < 1
      ? Math.round((distanceMeters * 100) / 5) * 5 + " cm"
      : (Math.round(distanceMeters * 10) / 10).toLocaleString(locale) + " m";
}
// Rounding first retains the decimal characters previously produced by toFixed.
export function formatNumber(number, digits) {
  const fixed = number.toFixed(digits);
  if (!Number.isFinite(number) || /e/i.test(fixed)) return fixed;
  return Number(fixed).toLocaleString(displayLocale(), {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
    useGrouping: false,
  });
}
// The Japanese screen expresses even short measurements in seconds.
export function timingValue(ms) {
  const rounded = Math.round(ms);
  return (code) => (code === "ja" ? rounded / 1000 : rounded);
}
export function formatMs(ms, code = language) {
  if (code === "ja") return timingValue(ms)(code) + japanese.second;
  return ms < 1000 ? Math.round(ms) + " ms" : formatNumber(ms / 1000, 1) + " s";
}
export function formatDuration(durationSeconds) {
  if (language === "ja") {
    if (durationSeconds < 60) return Math.round(durationSeconds) + japanese.second;
    const seconds = Math.floor(durationSeconds % 60);
    return Math.floor(durationSeconds / 60) + japanese.minute + (seconds ? seconds + japanese.second : "");
  }
  return durationSeconds < 60
    ? Math.round(durationSeconds) + " s"
    : Math.floor(durationSeconds / 60) + ":" + String(Math.floor(durationSeconds % 60)).padStart(2, "0") + " min";
}

export function formatPercent(fraction) {
  return Math.round((fraction || 0) * 100) + " %";
}
export function formatTime(timestamp) {
  return language === "en"
    ? new Date(timestamp).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", second: "2-digit" })
    : wireClockTime(timestamp);
}
export function dateStamp(timestamp) {
  const date = new Date(timestamp),
    padNumber = (value) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${padNumber(date.getMonth() + 1)}-${padNumber(date.getDate())}`;
}
export function formatDay(timestamp) {
  return new Date(timestamp).toLocaleDateString(displayLocale(), {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  });
}
// Legacy visits retain their stored unknown-species names; display uses one localized message.
export function isNamedSpecies(name) {
  const key = name?.trim().toLowerCase();
  if (!key || key === "Sin identificar".toLowerCase()) return false;
  const singular = key.replace(/s$/, "");
  return singular !== "Pájaro".toLowerCase() && singular !== "Pajarito".toLowerCase();
}
export function joinNames(names, conjunction = " y ") {
  return names.length < 2 ? names[0] : names.slice(0, -1).join(", ") + conjunction + names[names.length - 1];
}
// Stored names, diagnostics and file names continue to use joinNames with its Spanish conjunction.
export function joinDisplayNames(names) {
  if (language === "ja" && names.length > 2) return names.join(japanese.separator);
  return joinNames(names, t("list.and"));
}
