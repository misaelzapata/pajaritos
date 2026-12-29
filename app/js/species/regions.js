// A package owns its ordered labels and observation counts. Countries can share a package.
export const regions = [
  { id: "bird-species-ar", countries: ["AR"], base: "birds_ar" },
  { id: "bird-species-us", countries: ["US"], base: "bird-species-us" },
  { id: "bird-species-uk", countries: ["GB", "IE"], base: "bird-species-uk" },
  { id: "bird-species-jp", countries: ["JP"], base: "bird-species-jp" },
  { id: "bird-species-eu-nw", countries: ["DE", "NL", "BE", "AT", "DK", "SE"], base: "bird-species-eu-nw" },
  { id: "bird-species-au", countries: ["AU"], base: "bird-species-au" },
  { id: "bird-species-br", countries: ["BR"], base: "bird-species-br" },
  { id: "bird-species-cn", countries: ["CN"], base: "bird-species-cn" },
  {
    id: "bird-species-eu-sw",
    countries: ["FR", "ES", "PT", "IT", "CH", "AD", "MC", "SM", "VA"],
    base: "bird-species-eu-sw",
  },
];

// Only these neighbours share a trained list. The country shown on the flag never changes.
export const neighbouringLists = { UY: "AR", PY: "AR", CL: "AR", CA: "US" };

export function listCountry(country) {
  return Object.hasOwn(neighbouringLists, country) ? neighbouringLists[country] : country;
}

export function regionForCountry(country) {
  return regions.find((region) => region.countries.includes(listCountry(country)));
}

// Visits queued before country selection could only use the Argentine package or the explicit world list.
export function canRecheckSpecies(pendingList, model) {
  if (!model) return false;
  const original = pendingList ?? "bird-species-ar";
  if (model.kind === "tflite") return pendingList == null || original === "world";
  return model.region?.id === original;
}

export function regionFiles(region) {
  const stem = "models/" + region.base;
  return { description: stem + ".json", registry: stem + ".versions.json" };
}

export function weightName(region, version) {
  // Preserve the file names that installed copies of the Argentine model already hold.
  return region.base + (region.base === "birds_ar" ? "_v" : "-v") + version + ".onnx";
}
