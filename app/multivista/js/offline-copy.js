// Tells the viewer's worker (multivista/sw.js) which files this page loaded, so that its offline copy holds all of
// them and the page opens without internet. The worker keeps what passes through it; this covers what the page
// loaded before the worker controlled it, as on the first visit after an update.

// The kind of message the worker reads.
const OFFLINE_FILES = "pajaritos-viewer-files";

// The page's address and every file it loaded, as the browser recorded them.
function loadedFiles(page) {
  return {
    type: OFFLINE_FILES,
    page: page.location.href,
    files: page.performance?.getEntriesByType?.("resource").map((entry) => entry.name) ?? [],
  };
}

// Sends the list once the page has loaded and the viewer's own worker controls it.
export function keepOfflineCopy(page = globalThis) {
  let worker;
  try {
    worker = page.navigator?.serviceWorker;
  } catch (error) {
    // A browser with storage disabled can reject access to the service worker itself.
    return;
  }
  if (!worker) return;
  const script = new URL("sw.js", page.location.href).href;
  const send = () => {
    if (worker.controller?.scriptURL !== script) return false;
    worker.controller.postMessage(loadedFiles(page));
    return true;
  };
  const loaded = () => {
    if (!send()) worker.addEventListener("controllerchange", send, { once: true });
  };
  if (page.document?.readyState === "complete") loaded();
  else page.addEventListener("load", loaded, { once: true });
}
