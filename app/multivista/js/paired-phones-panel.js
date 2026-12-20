// Paired phones and their persistent approval policy on the computer's access screen.
import { readEngineReply } from "../../js/protocol/engine-wire.js";
import { IS_COMPUTER_PAGE } from "../../js/core/env.js";

export function initPairedPhonesPanel(ask, viewer = window) {
  const section = document.getElementById("pairedPhonesSection"),
    list = document.getElementById("pairedPhonesList"),
    empty = document.getElementById("pairedPhonesEmpty"),
    status = document.getElementById("pairedPhonesStatus");
  if (!section || !list || !empty || !status) return null;
  let revision = 0;
  const when = new Intl.DateTimeFormat(document.documentElement.lang || undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  });
  const showFailure = (key) => {
    status.textContent = viewer.text(key);
    status.hidden = false;
  };
  async function change(path, buttons) {
    if (!IS_COMPUTER_PAGE) return;
    revision++;
    buttons.forEach((button) => (button.disabled = true));
    status.hidden = true;
    try {
      const response = await ask(path, { method: "POST" });
      if (!response.ok || !(await readEngineReply(response)).ok) throw new Error("The phone permission did not change");
      await refresh();
    } catch (error) {
      showFailure("pairedPhones.changeFailed");
    } finally {
      buttons.forEach((button) => (button.disabled = false));
    }
  }
  function render(phones) {
    empty.hidden = phones.length !== 0;
    list.replaceChildren(
      ...phones.map((phone) => {
        const item = document.createElement("li"),
          about = document.createElement("div"),
          name = document.createElement("span"),
          device = document.createElement("small"),
          used = document.createElement("small"),
          remove = document.createElement("button"),
          buttons = [remove];
        item.className = "paired-phone";
        name.textContent = phone.name || viewer.text("pairedPhones.unnamed");
        device.textContent = phone.device || "";
        const seen = new Date(phone.seen || "");
        used.textContent =
          Number.isFinite(seen.getTime()) && seen.getTime() > 0
            ? viewer.text("sessions.lastUsed", { when: when.format(seen) })
            : viewer.text("pairedPhones.notSeen");
        about.append(name, device, used);
        item.append(about);
        if (phone.alwaysAllowed === true) {
          const badge = document.createElement("span"),
            policy = document.createElement("small"),
            turnOff = document.createElement("button");
          badge.className = "pill";
          badge.textContent = viewer.text("pairedPhones.alwaysAllowed");
          policy.append(badge);
          about.append(policy);
          turnOff.className = "chip";
          turnOff.textContent = viewer.text("pairedPhones.turnOffAlways");
          turnOff.addEventListener("click", () =>
            change("_app/phones/set-always?id=" + encodeURIComponent(phone.id) + "&allowed=false", buttons),
          );
          buttons.push(turnOff);
          item.append(turnOff);
        }
        remove.className = "chip";
        remove.textContent = viewer.text("sessions.remove");
        remove.addEventListener("click", () => {
          if (
            !viewer.confirm(
              viewer.text("pairedPhones.removeConfirm", { name: phone.name || viewer.text("pairedPhones.unnamed") }),
            )
          )
            return;
          return change("_app/phones/revoke?id=" + encodeURIComponent(phone.id), buttons);
        });
        item.append(remove);
        return item;
      }),
    );
  }
  async function refresh() {
    if (!IS_COMPUTER_PAGE) return;
    const current = ++revision;
    try {
      const response = await ask("_app/phones", { cache: "no-store" });
      if (current !== revision) return;
      if ([401, 403, 404].includes(response.status)) {
        section.hidden = true;
        list.replaceChildren();
        return;
      }
      if (!response.ok) throw new Error("The phone list did not arrive");
      const answer = await readEngineReply(response);
      if (current !== revision) return;
      section.hidden = false;
      status.hidden = true;
      render(Array.isArray(answer.phones) ? answer.phones : []);
    } catch (error) {
      if (current !== revision) return;
      section.hidden = false;
      showFailure("pairedPhones.unavailable");
    }
  }
  document.getElementById("aboutButton").addEventListener("click", refresh);
  document.getElementById("settingsButton").addEventListener("click", refresh);
  return { refresh };
}
