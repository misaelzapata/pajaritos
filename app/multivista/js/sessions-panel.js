// The browsers with access to Multivista, in About on the public site: each with its last use and «Quitar», and
// «Cerrar sesión en este navegador» and «Cerrar todas las sesiones». `ask` is the session's fetch; `onSignedOut` runs
// once this browser has no access any more.
import { readEngineReply } from "../../js/protocol/engine-wire.js";
import { initPairedPhonesPanel } from "./paired-phones-panel.js";

export function initSessionsPanel(ask, onSignedOut, viewer = window) {
  initPairedPhonesPanel(ask, viewer);
  document.getElementById("sessionsSection").hidden = false;
  const list = document.getElementById("sessionsList");
  const when = new Intl.DateTimeFormat(document.documentElement.lang || undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  });
  const post = (path) => ask(path, { method: "POST" }).catch(() => null);
  function render(sessions) {
    list.replaceChildren(
      ...sessions.map((session) => {
        const item = document.createElement("li"),
          about = document.createElement("div"),
          name = document.createElement("span"),
          used = document.createElement("small"),
          remove = document.createElement("button");
        name.textContent = session.current
          ? viewer.text("sessions.thisBrowser", { label: session.label })
          : session.label;
        used.textContent = viewer.text("sessions.lastUsed", { when: when.format(new Date(session.last_used)) });
        remove.className = "chip";
        remove.textContent = viewer.text("sessions.remove");
        remove.addEventListener("click", async () => {
          await post("_computer/sessions/revoke?id=" + encodeURIComponent(session.id));
          if (session.current) onSignedOut();
          else refresh();
        });
        about.append(name, used);
        item.append(about, remove);
        return item;
      }),
    );
  }
  async function refresh() {
    try {
      const answer = await readEngineReply(await ask("_computer/sessions", { cache: "no-store" }));
      render(Array.isArray(answer.sessions) ? answer.sessions : []);
    } catch (error) {
      list.replaceChildren();
    }
  }
  document.getElementById("aboutButton").addEventListener("click", refresh);
  document.getElementById("settingsButton").addEventListener("click", refresh);
  document.getElementById("signOutButton").addEventListener("click", async () => {
    await post("_computer/sign-out");
    onSignedOut();
  });
  document.getElementById("signOutAllButton").addEventListener("click", async () => {
    await post("_computer/sessions/revoke-all");
    onSignedOut();
  });
}
