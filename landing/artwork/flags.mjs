// Use the app's local flags and draw the stars and Union Jack in detail at the larger size.
import { countryFlag } from "../../app/js/country/flags.js";

const unionJack = `<svg viewBox="0 0 60 30" width="60" height="30">
  <rect width="60" height="30" fill="#012169"/>
  <path stroke="white" stroke-width="6" d="M0 0 60 30M60 0 0 30"/>
  <clipPath id="diagonals"><path d="M0 0v15h60v15zM60 0H30v30H0z"/></clipPath>
  <path clip-path="url(#diagonals)" stroke="#c8102e" stroke-width="4" d="M0 0 60 30M60 0 0 30"/>
  <path stroke="white" stroke-width="10" d="M30 0v30M0 15h60"/>
  <path stroke="#c8102e" stroke-width="6" d="M30 0v30M0 15h60"/>
</svg>`;

// https://www.pmc.gov.au/sites/default/files/2023-01/flag-infosheet-recreate-flag.pdf
function star(x, y, radius, points = 7) {
  const vertices = Array.from({ length: 2 * points }, (_, i) => {
    const angle = (i * Math.PI) / points;
    const r = i % 2 === 0 ? radius : (radius * 4) / 9;
    return [x + r * Math.sin(angle), y - r * Math.cos(angle)].join(",");
  });
  return `<polygon fill="white" points="${vertices.join(" ")}"/>`;
}

function starsAndStripes() {
  const stripes = Array.from({ length: 7 }, (_, i) => `M0 ${i * 20 + 5}h247`).join("");
  const stars = [];
  for (let row = 0; row < 9; row++) {
    for (let column = 0; column < 6 - (row % 2); column++) {
      const x = ((1 + column * 2 + (row % 2)) * 98.8) / 12;
      stars.push(star(x, (row + 1) * 7, 4, 5));
    }
  }
  return `<svg viewBox="0 0 247 130">
    <rect width="247" height="130" fill="white"/>
    <path stroke="#b22234" stroke-width="10" d="${stripes}"/>
    <rect width="98.8" height="70" fill="#3c3b6e"/>${stars.join("")}
  </svg>`;
}

function flag(country) {
  if (country === "US") return starsAndStripes();
  if (country === "GB") return unionJack;
  if (country !== "AU") return countryFlag(country);
  return `<svg viewBox="0 0 120 60">
    <rect width="120" height="60" fill="#012169"/>
    ${unionJack}
    ${star(30, 45, 9)}
    ${star(90, 50, 60 / 14)}${star(75, 26.25, 60 / 14)}
    ${star(90, 10, 60 / 14)}${star(90 + 120 / 9, 22, 60 / 14)}${star(96, 32.5, 2.5, 5)}
  </svg>`;
}

const artwork = process.argv.slice(2).map((locale) => {
  const country = new Intl.Locale(locale).maximize().region;
  return { country, flag: flag(country) };
});
console.log(JSON.stringify(artwork));
