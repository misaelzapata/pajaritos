// The identified photo on screen: drawn with a square on each bird, and screen points turned into its pixels.
import { picturePoint } from "../core/geometry.js";
import { drawMarker } from "../screens/bird-marker.js";

// Photo pixels under a finger and the scale in screen pixels per photo pixel.
export function canvasPoint(canvas, clientX, clientY, dragging = false) {
  return picturePoint(canvas.getBoundingClientRect(), canvas.width, canvas.height, clientX, clientY, dragging);
}

// The photo with a square on each bird. birds: [{ x, y, w, h, label }]; the selected one is drawn as the bird, the
// others as choices; a square being dragged is drawn as an unsure bird.
export function drawPhoto(canvas, photo, birds, selectedIndex, draggedSquare = null) {
  const context = canvas.getContext("2d"),
    widthPx = photo.width,
    heightPx = photo.height;
  if (canvas.width !== widthPx || canvas.height !== heightPx) {
    canvas.width = widthPx;
    canvas.height = heightPx;
  }
  context.drawImage(photo, 0, 0);
  // Markers are sized for the screen: the canvas is shown smaller than its pixels.
  const drawScale =
    canvas.clientWidth && canvas.clientHeight
      ? Math.max(widthPx / canvas.clientWidth, heightPx / canvas.clientHeight)
      : Math.max(widthPx, heightPx) / 600;
  // Reserve all the birds before painting any tags. A redraw starts with a fresh set after selection or resize.
  const occupied = birds.slice();
  if (draggedSquare) occupied.push(draggedSquare);
  birds.forEach((bird, index) => {
    if (index !== selectedIndex) drawBird(context, "choice", bird, widthPx, heightPx, drawScale, occupied);
  });
  if (birds[selectedIndex]) drawBird(context, "bird", birds[selectedIndex], widthPx, heightPx, drawScale, occupied);
  if (draggedSquare)
    drawBird(context, "unsure", { ...draggedSquare, label: "" }, widthPx, heightPx, drawScale, occupied);
}

function drawBird(context, kind, bird, widthPx, heightPx, drawScale, occupied) {
  drawMarker(context, kind, bird.x, bird.y, bird.w, bird.h, bird.label || "", widthPx, heightPx, drawScale, occupied);
}
