// Only a manual selection is stored. Automatic selection follows the device on the next start.
import { deviceCountry, validCountry } from "./detection.js";

export let automaticCountry = "AR";
export let currentCountry = "AR";
export let countryChoice = "";

export function chooseCountry(choice) {
  countryChoice = validCountry(choice) ? choice : "";
  currentCountry = countryChoice || automaticCountry;
}

export function initCountry(choice) {
  automaticCountry = deviceCountry();
  chooseCountry(choice);
}
