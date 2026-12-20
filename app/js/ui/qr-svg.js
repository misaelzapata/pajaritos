// A QR code as an SVG drawing: dark modules on white, with the light margin a reader needs around it.
import { qrCode } from "./qr-code.js";

const SVG = "http://www.w3.org/2000/svg";
// The light margin a reader needs around a code, in modules.
const QUIET_ZONE = 4;

// The drawing of `text`'s code, or null when there is nothing to draw.
export function qrSvg(text) {
  const code = text ? qrCode(text) : null;
  if (!code) return null;
  const side = code.size + 2 * QUIET_ZONE;
  const svg = document.createElementNS(SVG, "svg");
  svg.setAttribute("viewBox", `0 0 ${side} ${side}`);
  svg.setAttribute("shape-rendering", "crispEdges");
  const background = document.createElementNS(SVG, "rect");
  background.setAttribute("width", side);
  background.setAttribute("height", side);
  background.setAttribute("fill", "#fff");
  const modules = document.createElementNS(SVG, "path");
  let path = "";
  code.modules.forEach((row, y) =>
    row.forEach((dark, x) => {
      if (dark) path += `M${x + QUIET_ZONE} ${y + QUIET_ZONE}h1v1h-1z`;
    }),
  );
  modules.setAttribute("d", path);
  modules.setAttribute("fill", "#000");
  svg.append(background, modules);
  return svg;
}
