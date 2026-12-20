// «Agregar teléfono» on Multivista on the public site: the phones' QR, kept fresh, and the phones asking to join, with
// «Permitir» and «Rechazar», as the computer's page does (computer-page.js), in the viewer's own sheet.
import { msg, setLanguage, t } from "../../js/i18n/i18n.js";
import { qrSvg } from "../../js/ui/qr-svg.js";
import { watchComputer } from "../../js/multivista/computer-page.js";

// Capability flags keep older phones on the ordinary approval path without an unsupported action.
export function renderJoinRequests(container, asking, answer) {
  container.replaceChildren(
    ...asking.map((request) => {
      const item = document.createElement("li"),
        name = document.createElement("p"),
        allow = document.createElement("button"),
        refuse = document.createElement("button"),
        buttons = [allow, refuse];
      name.textContent = t("computer.phoneWantsToConnect", { name: request.name });
      allow.className = "chip allow";
      allow.textContent = t("computer.allow");
      refuse.className = "chip";
      refuse.textContent = t("computer.refuse");
      const respond = (kind) => async () => {
        buttons.forEach((button) => (button.disabled = true));
        try {
          await answer(kind, request);
        } finally {
          buttons.forEach((button) => (button.disabled = false));
        }
      };
      allow.addEventListener("click", respond("approve"));
      refuse.addEventListener("click", respond("refuse"));
      item.append(name, allow);
      if (request.canAlwaysAllow === true) {
        const always = document.createElement("button");
        always.className = "chip";
        always.textContent = t("computer.allowAlways");
        always.addEventListener("click", respond("approve-always"));
        buttons.push(always);
        item.append(always);
      }
      item.append(refuse);
      return item;
    }),
  );
}

// Load the QR encoder and the phone prompts only while the pairing sheet is open.
export function watchPhoneDialog(transport, signal) {
  setLanguage(document.documentElement.lang === "en" ? "en" : "es");
  const holder = document.getElementById("addPhoneCode");
  const status = document.getElementById("addPhoneStatus");
  const requests = document.getElementById("addPhoneRequests");
  const showStatus = (message) => {
    status.hidden = !message;
    status.textContent = message ? t(message.messageId, message.values) : "";
  };
  const view = {
    code(link) {
      const firstCode = !holder.childElementCount;
      const drawing = qrSvg(link);
      // the link the code holds, beside it for whoever reads the page another way
      holder.dataset.link = drawing ? link : "";
      holder.replaceChildren(...(drawing ? [drawing] : []));
      // Refreshing a spent invitation can finish after the approval acknowledgement.
      if (firstCode) showStatus(null);
    },
    status: showStatus,
    requests(asking, answer) {
      renderJoinRequests(requests, asking, answer);
    },
  };
  showStatus(msg("computer.connecting"));
  watchComputer({}, transport, view, signal);
}
