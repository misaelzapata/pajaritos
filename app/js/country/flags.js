// Draw the supported flags locally because some browsers show two letters in place of flag emoji.
function stars() {
  return Array.from({ length: 9 }, (_, row) =>
    Array.from(
      { length: 6 - (row % 2) },
      (_, column) => `<circle cx="${1 + column * 2 + (row % 2)}" cy="${1 + row * 1.1}" r=".42"/>`,
    ).join(""),
  ).join("");
}

const flags = {
  AR:
    '<rect width="30" height="20" fill="#74acdf"/><rect y="6.67" width="30" height="6.67" fill="#fff"/>' +
    '<circle cx="15" cy="10" r="2.7" fill="none" stroke="#f6b40e" stroke-width="1.1" stroke-dasharray=".75 .6"/>' +
    '<circle cx="15" cy="10" r="1.65" fill="#f6b40e" stroke="#85340a" stroke-width=".3"/>',
  US:
    '<rect width="30" height="20" fill="#fff"/><path stroke="#b22234" stroke-width="1.54" ' +
    'd="M0 .77h30M0 3.85h30M0 6.92h30M0 10h30M0 13.08h30M0 16.15h30M0 19.23h30"/>' +
    `<rect width="12" height="10.77" fill="#3c3b6e"/><g fill="#fff">%stars%</g>`,
  GB:
    '<rect width="30" height="20" fill="#012169"/><path stroke="white" stroke-width="4" d="M0 0l30 20M0 20L30 0"/>' +
    '<path stroke="#c8102e" stroke-width="1.6" d="M0 0l30 20M0 20L30 0"/>' +
    '<path stroke="white" stroke-width="6" d="M15 0v20M0 10h30"/><path stroke="#c8102e" stroke-width="3.5" d="M15 0v20M0 10h30"/>',
  IE: '<rect width="30" height="20" fill="white"/><rect width="10" height="20" fill="#169b62"/><rect x="20" width="10" height="20" fill="#ff883e"/>',
  UY:
    '<rect width="30" height="20" fill="white"/><path stroke="#0038a8" stroke-width="2.22" d="M11 3.33H30M11 7.78H30M0 12.22H30M0 16.67H30"/>' +
    '<circle cx="5.5" cy="5.5" r="3" stroke="#f6b40e" stroke-width="2" stroke-dasharray=".6 .58" fill="#f6b40e"/>',
  PY:
    '<rect width="30" height="20" fill="#fff"/><path fill="#d52b1e" d="M0 0H30V6.67H0z"/><path fill="#0038a8" d="M0 13.33H30V20H0z"/>' +
    '<circle cx="15" cy="10" r="2.1" fill="none" stroke="#237548" stroke-width=".75"/><circle cx="15" cy="10" r="1" fill="#f5ba1c"/>',
  CL:
    '<rect width="30" height="20" fill="white"/><path fill="#d52b1e" d="M0 10H30V20H0z"/><path fill="#0039a6" d="M0 0H10V10H0z"/>' +
    '<path fill="white" d="M5 2l.74 2.28h2.4L6.2 5.7l.74 2.28L5 6.57 3.06 7.98 3.8 5.7 1.86 4.28h2.4z"/>',
  CA:
    '<rect width="30" height="20" fill="#d9222a"/><path fill="#fff" d="M7.5 0h15v20h-15z"/>' +
    '<path fill="#d9222a" d="M15 2l1.4 3 1.5-.8-.7 4 2-2 .4 1.8 2-.2-.7 2.4 1 .4-4 3.2.5 1.6-3.1-.5.1 3.2h-.8l.1-3.2-3.1.5.5-1.6-4-3.2 1-.4-.7-2.4 2 .2.4-1.8 2 2-.7-4 1.5.8z"/>',
  JP: '<rect width="30" height="20" fill="white"/><circle cx="15" cy="10" r="6" fill="#bc002d"/>',
  BR:
    '<rect width="30" height="20" fill="#009c3b"/><path fill="#ffdf00" d="M15 2.4 27.4 10 15 17.6 2.6 10z"/>' +
    '<circle cx="15" cy="10" r="4.9" fill="#002776"/>' +
    '<path fill="none" stroke="white" stroke-width=".9" d="M10.15 9.1a11 11 0 0 1 9.7 2.1"/>',
};

export function countryFlag(country) {
  if (Object.hasOwn(flags, country))
    return `<svg viewBox="0 0 30 20" aria-hidden="true">${flags[country].replace("%stars%", country === "US" ? stars() : "")}</svg>`;
  return String.fromCodePoint(...Array.from(country, (letter) => letter.codePointAt(0) + 127397));
}
