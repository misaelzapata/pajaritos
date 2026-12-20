// Entry points for the on-demand guided tour.
import { $ } from "../core/dom.js";
import { closeDialog, dialogStack } from "../ui/dialogs.js";
import { loadFeature } from "../ui/feature-loader.js";
import { reportScreenFailure } from "../ui/screen-failure.js";

const tour = {
  importModule: () => import("./tour.js"),
  initialize: (screen) => screen.initTourControls(),
};
let pending;
export async function openTour() {
  pending?.abort();
  if (document.hidden || dialogStack.length) return;
  // A delayed tour must never move the user away from a newer choice. An open native picker
  // would block the guide while the guide in turn made the picker inert.
  const request = new AbortController();
  const { signal } = request;
  const help = $("help");
  const cancel = () => request.abort();
  const current = () => !signal.aborted && !document.hidden && !dialogStack.length;
  pending = request;
  help.setAttribute("aria-busy", "true");
  signal.addEventListener(
    "abort",
    () => {
      if (pending !== request) return;
      pending = null;
      help.removeAttribute("aria-busy");
    },
    { once: true },
  );
  const options = { capture: true, signal };
  document.addEventListener("pointerdown", cancel, options);
  document.addEventListener("click", cancel, options);
  document.addEventListener(
    "keydown",
    (event) => {
      if (event.key === "Escape") cancel();
    },
    options,
  );
  document.addEventListener("visibilitychange", cancel, { signal });
  window.addEventListener("pagehide", cancel, { signal });
  let screen;
  try {
    screen = await loadFeature(tour);
    if (!current()) return;
  } catch (error) {
    if (current()) reportScreenFailure("tour", error);
    return;
  } finally {
    cancel();
  }
  try {
    screen.openTour();
  } catch (error) {
    closeDialog("tour");
    reportScreenFailure("tour", error);
  }
}
export function refreshTour() {
  if (!$("tour").hidden) tour.current?.renderTourStep();
}
export function closeTour() {
  pending?.abort();
  tour.current?.closeTour();
}
export function initTourEntry() {
  $("help").onclick = openTour;
}
