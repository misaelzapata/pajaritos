// The active page owns the preference. A slow transfer or a worker without the reply protocol is not a failure.
import { $ } from "../core/dom.js";
import { selectedRegion } from "./selected-list.js";

let requestId = 0;
let pendingPort;

export async function saveCountryForOffline() {
  const id = ++requestId;
  pendingPort?.close();
  pendingPort = null;
  const problem = $("country-problem");
  problem.hidden = true;
  if (!navigator.serviceWorker) return;
  const region = selectedRegion();
  try {
    const { active } = await navigator.serviceWorker.ready;
    if (!active || id !== requestId || selectedRegion() !== region) return;
    // A phone may still have an older Argentine list even if its owner turned names off.
    if (!$("setting-name-species").checked) {
      active.postMessage({ type: "no-species-list" });
      return;
    }
    const channel = new MessageChannel();
    pendingPort = channel.port1;
    channel.port1.onmessage = ({ data }) => {
      channel.port1.close();
      if (id !== requestId) return;
      pendingPort = null;
      if (data === false && $("setting-name-species").checked && selectedRegion() === region) problem.hidden = false;
    };
    const message = region ? { type: "cache-region", base: region.base } : { type: "cache-world-species" };
    active.postMessage(message, [channel.port2]);
  } catch {
    // The active worker may have been replaced before receiving this request.
    if (id === requestId) {
      pendingPort?.close();
      pendingPort = null;
    }
  }
}

export function initOfflineRegion() {
  $("country-retry").onclick = saveCountryForOffline;
  for (const id of ["setting-name-species", "setting-species-model-id", "setting-argentina-only"]) {
    $(id).addEventListener("input", saveCountryForOffline);
  }
  navigator.serviceWorker?.addEventListener("controllerchange", saveCountryForOffline);
  addEventListener("online", saveCountryForOffline);
  saveCountryForOffline();
}
