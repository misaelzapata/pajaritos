// The square a person drags around a bird on the photo when the finder found none.
import { canvasPoint } from "./photo-view.js";

// A square smaller than this many screen pixels is a tap, not a square: the drag goes on.
const SMALLEST_SIDE_CSS_PX = 24;

// The square from where the drag started to where it is now, in the photo's pixels: as wide as the longer of the two
// moves, towards the side the finger went, and kept inside the photo.
export function squareFromDrag(startX, startY, endX, endY, width, height) {
  const side = Math.min(Math.max(Math.abs(endX - startX), Math.abs(endY - startY)), width, height),
    left = endX >= startX ? startX : startX - side,
    top = endY >= startY ? startY : startY - side;
  return {
    x: Math.min(Math.max(0, left), width - side),
    y: Math.min(Math.max(0, top), height - side),
    w: side,
    h: side,
  };
}

// Lets the person drag a square on the canvas. onDrag(square) is called as it changes. Resolves to the square when
// the finger lifts with one large enough, or null when cancel() is called.
export function markSquare(canvas, onDrag) {
  let start = null,
    pointer = null,
    finish;
  const done = new Promise((resolve) => (finish = resolve));
  const handleDown = (event) => {
    if (start || event.isPrimary === false || event.button > 0) return;
    start = canvasPoint(canvas, event.clientX, event.clientY);
    if (!start) return;
    event.preventDefault();
    pointer = event.pointerId;
    canvas.setPointerCapture?.(pointer);
  };
  const squareAt = (event) => {
    const point = canvasPoint(canvas, event.clientX, event.clientY, true);
    return point && squareFromDrag(start.x, start.y, point.x, point.y, canvas.width, canvas.height);
  };
  const handleMove = (event) => {
    if (start && event.pointerId === pointer) onDrag(squareAt(event));
  };
  const handleUp = (event) => {
    if (!start || event.pointerId !== pointer) return;
    // Touchscreens can coalesce moves. The last position is the one the person released.
    const square = squareAt(event),
      isLargeEnough = square && square.w * start.scale >= SMALLEST_SIDE_CSS_PX;
    start = null;
    if (isLargeEnough) {
      onDrag(square);
      stop(square);
    } else onDrag(null);
  };
  const interrupt = (event) => {
    if (start && event.pointerId === pointer) stop(null);
  };
  const events = {
    pointerdown: handleDown,
    pointermove: handleMove,
    pointerup: handleUp,
    pointercancel: interrupt,
    lostpointercapture: interrupt,
  };
  const stop = (result) => {
    for (const [name, handler] of Object.entries(events)) canvas.removeEventListener(name, handler);
    if (pointer != null && canvas.hasPointerCapture?.(pointer)) canvas.releasePointerCapture(pointer);
    start = null;
    canvas.classList.remove("is-marking");
    if (!result) onDrag(null);
    finish(result);
  };
  for (const [name, handler] of Object.entries(events)) canvas.addEventListener(name, handler);
  canvas.classList.add("is-marking");
  return { done, cancel: () => stop(null) };
}
