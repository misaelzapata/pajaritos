// A fixture camera and timing markers for the first visible frame and successful bird detection.
(photo) => {
  if (window !== window.top || !navigator.mediaDevices) return;
  localStorage.setItem("pajaritos-tour", "1");
  if (!localStorage.getItem("pajaritos-settings"))
    localStorage.setItem("pajaritos-settings", JSON.stringify({ finderId: "basic", startDelaySeconds: "0", fullScreenWhileWatching: false }));

  const probe = (window.watchBoot = { frame: null, firstLook: null, detection: null, longTasks: [] });
  // Read live state from the page's module graph in both directly served and published builds.
  probe.importModule = (name) => {
    const entry = document.querySelector('script[type="module"][src$="js/main.js"]');
    return import(new URL(name, entry.src).href);
  };
  performance.setResourceTimingBufferSize(2000);
  new PerformanceObserver((entries) => probe.longTasks.push(...entries.getEntries()))
    .observe({ type: "longtask", buffered: true });

  navigator.mediaDevices.getUserMedia = async () => {
    const picture = new Image();
    picture.src = photo;
    await picture.decode();
    const canvas = document.createElement("canvas");
    canvas.width = picture.width;
    canvas.height = picture.height;
    const context = canvas.getContext("2d");
    const stream = canvas.captureStream(15);
    const draw = () => {
      if (stream.active) {
        context.drawImage(picture, 0, 0);
        requestAnimationFrame(draw);
      }
    };
    draw();
    const video = document.getElementById("camera-video");
    video.requestVideoFrameCallback((now) => {
      if (!probe.frame && video.checkVisibility()) probe.frame = now;
    });
    return stream;
  };

  const NativeWorker = window.Worker;
  window.Worker = class extends NativeWorker {
    constructor(url, options) {
      super(url, options);
      if (!String(url).endsWith("coco-ssd-worker.js")) return;
      this.addEventListener("message", ({ data }) => {
        if (!document.querySelector("#watch-toggle.is-on") || !data.ok || !Array.isArray(data.ps)) return;
        probe.firstLook ??= performance.now();
        if (!probe.detection && data.ps.some((item) => item.class === "bird")) probe.detection = performance.now();
      });
    }
  };
};
