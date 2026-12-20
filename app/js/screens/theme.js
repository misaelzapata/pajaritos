// Theme selection and system appearance changes.
import { $ } from "../core/dom.js";
const darkQuery = matchMedia("(prefers-color-scheme: dark)");
function applyTheme() {
  const theme = ["light", "dark"].includes($("setting-theme").value) ? $("setting-theme").value : "auto";
  $("setting-theme").value = theme;
  document.documentElement.dataset.theme = theme;
  document.querySelector('meta[name="theme-color"]').content =
    theme === "dark" || (theme === "auto" && darkQuery.matches) ? "#0d0d0d" : "#fff8ec";
}
export function initTheme() {
  applyTheme();
  darkQuery.addEventListener("change", applyTheme);
  $("setting-theme").addEventListener("input", applyTheme);
}
