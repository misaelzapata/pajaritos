// A cached presentation can still request this file at the old root. Send that page and any QR
// to the app before loading the presentation or analytics. Fragments only exist in the browser.
(() => {
  const fields = new URLSearchParams(location.hash.slice(1));
  const oldHome = ["/", "/index.html", "/en", "/en/", "/en/index.html"].includes(location.pathname);
  let target = null;
  if (fields.has("c")) target = "/multivista/";
  else if ((fields.has("u") && fields.has("f")) || oldHome) target = "/";
  if (!target) return;
  // Stopping first keeps the rest of the page from loading; stopping after the redirect would cancel it.
  window.stop();
  // A stale page at the app's own address loads that address again: moving to the same address and fragment would only
  // be a jump within this page.
  if (target === location.pathname) location.reload();
  else location.replace(target + location.search + location.hash);
})();
