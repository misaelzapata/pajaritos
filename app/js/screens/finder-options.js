// A recommendation helps a person choose. It never downloads, deletes or activates a detector.
import { language, t } from "../i18n/i18n.js";
import { renderText } from "../i18n/text-bindings.js";
import { finderName, finderDescription, finderFacts } from "../i18n/finder-text.js";
import { formatMs } from "../i18n/format.js";

function measuredTime(times, id) {
  const value = times?.[id];
  return Number.isFinite(value) && value > 0 ? value : null;
}

// The same speed bands as the device check. No hardware guesses from the browser name.
export function finderPace(times, id) {
  const time = measuredTime(times, id);
  if (time == null) return "";
  if (id === "basic") return time < 150 ? "fast" : time < 500 ? "steady" : "slow";
  return time < 500 ? "fast" : time < 1500 ? "steady" : "slow";
}

// A timing describes one look, not the cost of watching. Keep the live default first.
const recommendation = "basic";

function finderAdvice(entries, selected, errors) {
  const names = { live: finderName(recommendation), review: finderName("tuned") };
  if (errors.tuned && (selected === recommendation || selected === "tuned"))
    return t("settings.finderLoadFailed", names);
  if (selected !== recommendation) return t("settings.finderStart");
  if (!entries.some((entry) => entry.id === "tuned")) return t("settings.finderOffline", names);
  return t("settings.finderDefault", names);
}

function finderNode(tag, className, caption) {
  const item = document.createElement(tag);
  if (className) item.className = className;
  if (caption) item.textContent = caption;
  return item;
}

export function drawFinderChoices(
  container,
  { entries, selected, downloaded, progress, times, errors, compact = true },
) {
  const advanced = document.getElementById("finder-advanced");
  if (!compact && !advanced.dataset.ready) advanced.open = true;
  advanced.dataset.ready = "true";
  document.getElementById("finder-selected").textContent = t("settings.finderChosen", {
    name: renderText(finderName(selected)),
  });
  const hint = document.getElementById("finder-advice");
  if (hint) hint.textContent = finderAdvice(entries, selected, errors);
  const rows = [];
  const focused = document.activeElement;
  const focusId = container.contains(focused) ? focused.closest(".finder-option")?.dataset.id : "";
  let nextFocus;
  for (const entry of [{ id: recommendation }, ...entries]) {
    const { id } = entry;
    const active = selected === id;
    const ready = id === "basic" || downloaded[id];
    const pending = progress[id] != null;
    const name = renderText(finderName(id));
    const row = finderNode("div", "finder-option");
    row.classList.toggle("is-selected", active);
    row.dataset.id = id;
    const label = finderNode("label", "finder-option-title");
    const radio = finderNode("input");
    radio.type = "radio";
    radio.name = "finder-option";
    radio.value = id;
    radio.checked = active;
    radio.disabled = !ready || pending;
    const content = finderNode("span");
    const title = finderNode("span", "finder-line");
    title.append(finderNode("b", "", name));
    if (recommendation === id) title.append(finderNode("span", "finder-pick", t("settings.finderSuggested")));
    content.append(title, finderNode("span", "notice", renderText(finderDescription(id))));
    const speed = finderPace(times, id);
    if (speed) {
      const note =
        speed === "fast"
          ? t("settings.finderQuick")
          : speed === "slow"
            ? t("settings.finderSlow")
            : t("settings.finderSteady");
      content.append(finderNode("span", "notice finder-pace", note));
    }
    if (errors[id]) {
      const error = finderNode("span", "notice error", t(...errors[id]));
      error.setAttribute("role", "alert");
      content.append(error);
    }
    label.append(radio, content);
    row.append(label);
    const size = language !== "ja" && entry.bytes ? Math.round(entry.bytes / 1e6) + " MB" : "";
    const detail = finderNode("details", "finder-detail");
    detail.open = [...container.querySelectorAll("details[open]")].some((item) => item.parentElement.dataset.id === id);
    const summary = finderNode("summary", "", t("settings.finderDetails"));
    summary.setAttribute("aria-label", t("settings.finderDetailsOf", { name }));
    const facts = [renderText(finderFacts(id)), size].filter(Boolean);
    if (speed) facts.push(t("settings.onThisDeviceEachLookTakes", { ms: formatMs(times[id]) }));
    detail.append(summary, finderNode("p", "notice", facts.join(" · ")));
    row.append(detail);
    let action;
    if (id !== "basic") {
      const caption = pending
        ? t("settings.downloading", { n: Math.round(progress[id] * 100) })
        : ready
          ? t("visits.delete")
          : [t("settings.download"), size].filter(Boolean).join(" · ");
      const actions = finderNode("div", "finder-option-actions");
      action = finderNode("button", "", caption);
      action.type = "button";
      action.dataset.action = pending ? "downloading" : ready ? "delete" : "download";
      action.disabled = pending;
      if (!pending) action.setAttribute("aria-label", caption + " · " + name);
      actions.append(action);
      row.append(actions);
    }
    if (focusId === id) {
      nextFocus = focused.tagName === "SUMMARY" || pending ? summary : ready ? radio : action;
    }
    rows.push(row);
  }
  document.getElementById("finder-primary").replaceChildren(rows[0]);
  document.getElementById("finder-others").replaceChildren(...rows.slice(1));
  // A failed download must stay visible even if the other detectors were collapsed.
  if ((nextFocus && advanced.contains(nextFocus)) || advanced.querySelector(".notice.error")) advanced.open = true;
  nextFocus?.focus({ preventScroll: true });
}
