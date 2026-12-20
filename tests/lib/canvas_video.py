"""Expose the pixels of a canvas camera when WebKit cannot read the captured stream through a video element."""

CANVAS_VIDEO = """cameraCanvas => {
  const blank = document.createElement('canvas');
  const source = input => {
    if (!(input instanceof HTMLVideoElement)) return input;
    if (!input.srcObject) return input;
    const canvas = cameraCanvas();
    if (canvas) return canvas;
    blank.width = input.videoWidth || 2;
    blank.height = input.videoHeight || 2;
    return blank;
  };
  const nativeBitmap = window.createImageBitmap;
  if (nativeBitmap) window.createImageBitmap = (input, ...args) => nativeBitmap(source(input), ...args);
  const contexts = [CanvasRenderingContext2D, window.OffscreenCanvasRenderingContext2D].filter(Boolean);
  for (const context of contexts) {
    const nativeDraw = context.prototype.drawImage;
    context.prototype.drawImage = function(input, ...args) { return nativeDraw.call(this, source(input), ...args); };
  }
  for (const context of [window.WebGLRenderingContext, window.WebGL2RenderingContext].filter(Boolean)) {
    for (const method of ['texImage2D', 'texSubImage2D']) {
      const nativeTexture = context.prototype[method];
      context.prototype[method] = function(...args) { return nativeTexture.apply(this, args.map(source)); };
    }
  }
}"""
