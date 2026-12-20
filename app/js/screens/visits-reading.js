// Visitas while the stored visits are read at start: a loading line until the read completes, and a retry after a
// failed read. The read belongs to the start-up, so opening or leaving Visitas never starts, restarts or cancels it.
import { $ } from "../core/dom.js";
import { setStoredVisitsRead } from "../storage/visit-store.js";
import { renderVisits } from "./visits-list.js";

// Resolves with the first read that completes. After a failed read only a tap on Retry starts another one.
export function readStoredVisits(load) {
  return new Promise((resolve) => {
    const retry = $("visits-read-retry");
    const attempt = () => {
      retry.disabled = true;
      setStoredVisitsRead("reading");
      renderVisits();
      load().then((read) => {
        if (!read.failed) return resolve(read);
        setStoredVisitsRead("failed");
        retry.disabled = false;
        renderVisits();
      });
    };
    retry.onclick = () => {
      if (!retry.disabled) attempt();
    };
    attempt();
  });
}
