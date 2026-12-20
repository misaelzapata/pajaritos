// One network-only read per page. Do not install diagnostics until the decision is known.
const FLAG_KEY = "pajaritos-debug";
const DEFAULT_DEBUG = true;
export let debugEnabled;
let loading;

async function readDebug() {
  let timer;
  try {
    const controller = new AbortController();
    const timeout = new Promise((_, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        reject(new Error("Flag request timed out"));
      }, 3000);
    });
    const request = fetch("flags.json", {
      cache: "no-store",
      mode: "same-origin",
      redirect: "error",
      referrerPolicy: "no-referrer",
      signal: controller.signal,
    }).then((response) => (response.ok ? response.json() : null));
    const flags = await Promise.race([request, timeout]);
    if (typeof flags?.debug === "boolean") {
      try {
        localStorage.setItem(FLAG_KEY, String(flags.debug));
      } catch (error) {}
      return flags.debug;
    }
  } catch (error) {
    // Offline or unavailable. Keep the last explicit decision, including false.
  } finally {
    clearTimeout(timer);
  }
  try {
    const saved = localStorage.getItem(FLAG_KEY);
    if (saved === "true" || saved === "false") return saved === "true";
  } catch (error) {}
  return DEFAULT_DEBUG;
}

export function loadFlags() {
  return (loading ??= readDebug().then((value) => (debugEnabled = value)));
}
