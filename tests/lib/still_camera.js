// The camera of the screen walk: one still picture, sky over ground, 1280x720.
// With nothing moving and no bird in it, a page that is watching stays as it is.
(() => {
  if (!navigator.mediaDevices) return;
  // WebKit may drop navigator.mediaDevices, and the stand-in with it, while nothing holds it
  window.__heldMediaDevices = navigator.mediaDevices;
  navigator.mediaDevices.getUserMedia = async () => {
    const canvas = document.createElement('canvas');
    canvas.width = 1280;
    canvas.height = 720;
    const pen = canvas.getContext('2d');
    // A stream made from a canvas delivers a frame only when the canvas is drawn: the same picture, every frame.
    (function draw() {
      pen.fillStyle = '#9db8c8';
      pen.fillRect(0, 0, 1280, 720);
      pen.fillStyle = '#7a9a6a';
      pen.fillRect(0, 504, 1280, 216);
      requestAnimationFrame(draw);
    })();
    return canvas.captureStream(15);
  };
})();
