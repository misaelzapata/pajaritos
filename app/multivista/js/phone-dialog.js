// Open the sheet on the first tap. The QR encoder and the phone's dictionaries are only needed for pairing.
export function initAddPhone(transport, viewer = window) {
  const dialog = document.getElementById("addPhoneDialog");
  const button = document.getElementById("addPhoneButton");
  const holder = document.getElementById("addPhoneCode");
  const status = document.getElementById("addPhoneStatus");
  let watching = null;
  const clearInvitation = () => {
    holder.replaceChildren();
    delete holder.dataset.link;
    document.getElementById("addPhoneRequests").replaceChildren();
  };
  new MutationObserver(() => {
    if (!dialog.hidden || !watching) return;
    watching.abort();
    watching = null;
    clearInvitation();
    status.textContent = "";
    viewer.pollStatus();
  }).observe(dialog, { attributes: true, attributeFilter: ["hidden"] });
  document.getElementById("addPhoneClose").addEventListener("click", () => viewer.closeDialog(dialog));
  button.hidden = false;
  button.addEventListener("click", async () => {
    if (watching) return;
    watching = new AbortController();
    const { signal } = watching;
    clearInvitation();
    status.hidden = false;
    status.textContent = viewer.text("phone.connectingLive");
    viewer.openDialog(dialog, "addPhoneClose");
    try {
      const { watchPhoneDialog } = await import("./add-phone.js");
      if (!signal.aborted && !dialog.hidden) watchPhoneDialog(transport, signal);
    } catch (error) {
      if (!signal.aborted) status.textContent = viewer.text("session.unreachable");
    }
  });
}
