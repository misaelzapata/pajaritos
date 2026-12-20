// Where the app's service worker is registered. The site serves the app's page at its root (/) and keeps the files
// in their folder (/app/), so one worker registered for the whole origin controls both addresses; the site allows
// that scope with the Service-Worker-Allowed header on sw.js. A host that does not allow it keeps the worker's own
// folder, which is the same scope wherever the app is served at a root, as on the home computer.
const ORIGIN_SCOPE = "/";

/** Registers sw.js for the whole origin, or for its own folder where the host refuses the wider scope. */
export function registerWorker(container = navigator.serviceWorker) {
  return container.register("sw.js", { scope: ORIGIN_SCOPE }).catch(() => container.register("sw.js"));
}

/** The registration for this page's own address, which differs from its files' folder when the page is at the root. */
export function pageRegistration(container = navigator.serviceWorker, address = location.href) {
  return container.getRegistration(address);
}

// Resolves with the registration's active worker; never, when its only worker fails to install.
function activeWorker(registration) {
  if (registration.active) return Promise.resolve(registration.active);
  const worker = registration.installing || registration.waiting;
  return new Promise((resolve) => {
    worker?.addEventListener("statechange", () => {
      if (worker.state === "activated") resolve(worker);
    });
  });
}

/**
 * Until the app moved to the root, the worker was registered for its own folder (/app/). Once the worker for the
 * whole origin is active, that older registration steps aside, so one worker updates and cleans the caches. Both run
 * the same script with the same cache names, so nothing is downloaded again; a page the older one still controls
 * keeps it until that page is closed, and its next opening goes to the worker for the whole origin.
 */
export async function retireFolderRegistration(registration, container = navigator.serviceWorker) {
  const worker = await activeWorker(registration);
  const folder = worker.scriptURL.replace(/[^/]*$/, "");
  if (registration.scope === folder) return;
  for (const other of await container.getRegistrations()) {
    if (other.scope === folder) await other.unregister();
  }
}
