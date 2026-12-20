// Summary video rendering and export.
import { nextFrame } from "../core/dom.js";
import { formatTime } from "../i18n/format.js";
import { visitLabel } from "../visits/visit-info.js";
import { reelCancelled } from "../screens/reel-dialog.js";
function roundedRectPath(context, leftPx, topPx, widthPx, heightPx, radiusPx) {
  context.beginPath();
  context.moveTo(leftPx + radiusPx, topPx);
  context.arcTo(leftPx + widthPx, topPx, leftPx + widthPx, topPx + heightPx, radiusPx);
  context.arcTo(leftPx + widthPx, topPx + heightPx, leftPx, topPx + heightPx, radiusPx);
  context.arcTo(leftPx, topPx + heightPx, leftPx, topPx, radiusPx);
  context.arcTo(leftPx, topPx, leftPx + widthPx, topPx, radiusPx);
  context.closePath();
}
export function drawContained(context, source, sourceWidthPx, sourceHeightPx, targetWidthPx, targetHeightPx) {
  const scale = Math.min(targetWidthPx / sourceWidthPx, targetHeightPx / sourceHeightPx),
    widthPx = sourceWidthPx * scale,
    heightPx = sourceHeightPx * scale;
  context.drawImage(source, (targetWidthPx - widthPx) / 2, (targetHeightPx - heightPx) / 2, widthPx, heightPx);
}
const REEL_FONT = "ui-rounded,-apple-system,system-ui,sans-serif";
let logoImage;
export function initReelLogoImage() {
  logoImage = new Image();
}
export function initReelLogo() {
  logoImage.src = "icons/icon-28.png";
}
export async function drawTitleCard(context, widthPx, heightPx, scale, lines, durationMs, backgroundImage) {
  const startedAt = performance.now();
  while (performance.now() - startedAt < durationMs && !reelCancelled) {
    context.fillStyle = "#1d3326";
    context.fillRect(0, 0, widthPx, heightPx);
    if (backgroundImage) {
      context.globalAlpha = 0.3;
      drawContained(context, backgroundImage, backgroundImage.width, backgroundImage.height, widthPx, heightPx);
      context.globalAlpha = 1;
    }
    context.textAlign = "center";
    if (logoImage.naturalWidth) {
      const artSizePx = logoImage.naturalWidth,
        logoSizePx = artSizePx * Math.max(1, Math.round((96 * scale) / artSizePx));
      context.save();
      context.imageSmoothingEnabled = false;
      context.drawImage(
        logoImage,
        Math.round((widthPx - logoSizePx) / 2),
        Math.round(heightPx / 2 - ((lines.length - 1) / 2) * 58 * scale - 54 * scale - logoSizePx - 6 * scale),
        logoSizePx,
        logoSizePx,
      );
      context.restore();
    }
    lines.forEach((line, lineIndex) => {
      context.font = lineIndex
        ? `400 ${Math.round(30 * scale)}px ${REEL_FONT}`
        : `800 ${Math.round(54 * scale)}px ${REEL_FONT}`;
      context.fillStyle = lineIndex ? "#e3eadc" : "#ffffff";
      context.fillText(
        line,
        widthPx / 2,
        heightPx / 2 + (lineIndex - (lines.length - 1) / 2) * 58 * scale + (lineIndex ? 0 : -6 * scale),
        widthPx - 80 * scale,
      );
    });
    context.textAlign = "left";
    await nextFrame();
  }
}
export function drawCaption(context, visit, visitIndex, visitCount, playbackRate, widthPx, heightPx, scale) {
  const title = visitLabel(visit),
    subtitle =
      formatTime(visit.recordedAt) +
      (visit.species && visit.species.sure && visit.species.sci ? " · " + visit.species.sci : "");
  const titleFontSizePx = Math.round(40 * scale),
    subtitleFontSizePx = Math.round(24 * scale),
    paddingPx = 18 * scale,
    leftPx = 24 * scale;
  context.font = `800 ${titleFontSizePx}px ${REEL_FONT}`;
  const titleWidthPx = context.measureText(title).width;
  context.font = `400 ${subtitleFontSizePx}px ${REEL_FONT}`;
  const subtitleWidthPx = context.measureText(subtitle).width;
  // long multi-species names shrink instead of running off the frame
  const maxTextWidthPx = widthPx - 2 * leftPx - 2 * paddingPx;
  const captionWidthPx = Math.min(Math.max(titleWidthPx, subtitleWidthPx), maxTextWidthPx) + paddingPx * 2,
    captionHeightPx = titleFontSizePx + subtitleFontSizePx + paddingPx * 2.2,
    topPx = heightPx - captionHeightPx - 24 * scale;
  context.fillStyle = "rgba(0,0,0,.6)";
  roundedRectPath(context, leftPx, topPx, captionWidthPx, captionHeightPx, 14 * scale);
  context.fill();
  context.fillStyle = "#fff";
  context.font = `800 ${titleFontSizePx}px ${REEL_FONT}`;
  context.fillText(title, leftPx + paddingPx, topPx + paddingPx + titleFontSizePx * 0.85, maxTextWidthPx);
  context.fillStyle = "#ffbe2e";
  context.font = `400 ${subtitleFontSizePx}px ${REEL_FONT}`;
  context.fillText(
    subtitle,
    leftPx + paddingPx,
    topPx + paddingPx + titleFontSizePx + subtitleFontSizePx * 1.05,
    maxTextWidthPx,
  );
  const progressText = `${visitIndex + 1}/${visitCount}` + (playbackRate > 1 ? ` · ×${playbackRate}` : "");
  context.font = `700 ${Math.round(24 * scale)}px ${REEL_FONT}`;
  const progressWidthPx = context.measureText(progressText).width;
  context.fillStyle = "rgba(0,0,0,.5)";
  roundedRectPath(
    context,
    widthPx - progressWidthPx - 48 * scale,
    20 * scale,
    progressWidthPx + 28 * scale,
    40 * scale,
    20 * scale,
  );
  context.fill();
  context.fillStyle = "#fff";
  context.fillText(progressText, widthPx - progressWidthPx - 34 * scale, 48 * scale);
}
