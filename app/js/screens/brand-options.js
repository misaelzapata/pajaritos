// Keep the four original Multivista poles, and its alternating Sierras Chicas and Pampa de Achala scenes.
import { $ } from "../core/dom.js";
let stopFollowingDate;
export function initBrandOptions() {
  stopFollowingDate?.();
  const root = document.documentElement;
  const appearance = $("setting-appearance");
  const theme = $("setting-theme");
  const styles = ["calm", "glass"];
  function syncAppearance() {
    if (!styles.includes(appearance.value)) appearance.value = "calm";
    root.dataset.appearance = appearance.value;
    for (const style of styles) {
      const selected = style === appearance.value;
      $("appearance-" + style).setAttribute("aria-pressed", String(selected));
      $("look-" + style).checked = selected;
    }
  }
  appearance.addEventListener("input", syncAppearance);
  syncAppearance();
  for (const style of styles) {
    const choose = () => {
      appearance.value = style;
      appearance.dispatchEvent(new Event("input", { bubbles: true }));
    };
    $("look-" + style).oninput = choose;
    // The header selects a complete preset. Settings also lets people choose the theme independently.
    $("appearance-" + style).onclick = () => {
      theme.value = style === "calm" ? "light" : "dark";
      theme.dispatchEvent(new Event("input", { bubbles: true }));
      choose();
    };
  }
  const transparency = $("setting-transparency");
  function applyTransparency() {
    // A native range bounds the stored value. Keep the preview image and the camera at full opacity.
    const percentage = transparency.valueAsNumber;
    root.style.setProperty("--glass-transparency", String(percentage / 100));
    const label = percentage + "%";
    $("transparency-value").textContent = label;
    transparency.setAttribute("aria-valuetext", label);
  }
  applyTransparency();
  transparency.addEventListener("input", applyTransparency);
  const logo = $("setting-logo");
  const footer = $("setting-footer");
  const tall = $("setting-tall-pole");
  function updatePole() {
    root.dataset.poleHeight = tall.checked ? "tall" : "short";
    const selected = document.querySelector('input[name="camera-logo"]:checked');
    const image = selected?.closest("label")?.querySelector(tall.checked ? ".sample-high" : ".sample-low");
    for (const target of document.querySelectorAll(".logo-pole img, .entry-landscape .ridge-pole")) {
      target.hidden = !image;
      if (image) target.src = image.getAttribute("src");
      else target.removeAttribute("src");
    }
  }
  let timer;
  function updateRidge() {
    clearTimeout(timer);
    const now = new Date();
    const automatic = footer.value === "auto";
    const scene = now.getDate() % 2 ? "plateau" : "hills";
    root.dataset.ridge = automatic ? scene : footer.value;
    $("auto-footer-hint").hidden = !automatic;
    if (automatic) {
      const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
      timer = setTimeout(updateRidge, midnight - now + 100);
    }
  }
  document.addEventListener("visibilitychange", updateRidge);
  stopFollowingDate = () => {
    clearTimeout(timer);
    document.removeEventListener("visibilitychange", updateRidge);
  };
  tall.addEventListener("input", updatePole);
  const groups = [
    ["logo", logo, document.querySelectorAll('input[name="camera-logo"]'), updatePole],
    ["footer", footer, document.querySelectorAll('input[name="camera-footer"]'), updateRidge],
  ];
  for (const [name, field, choices, update] of groups) {
    const sync = () => {
      const selected = [...choices].find((item) => item.value === field.value) || choices[0];
      selected.checked = true;
      field.value = selected.value;
      root.dataset[name] = selected.value;
      update();
    };
    sync();
    field.addEventListener("input", sync);
    for (const choice of choices) {
      choice.addEventListener("input", () => {
        if (!choice.checked) return;
        field.value = choice.value;
        field.dispatchEvent(new Event("input", { bubbles: true }));
      });
    }
  }
}
