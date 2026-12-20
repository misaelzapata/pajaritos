// Local synthetic state for specific control exercises only. No app modules are replaced.
function installPhoneControls(scene) {
  const test = globalThis.phoneTaps;
  if (!test?.isolated()) throw new Error("Install the isolated phone fixture first");
  if (scene !== "trial") {
    localStorage.setItem("pajaritos-settings", JSON.stringify({finderId:"basic"}));
  }
  if (scene === "options") {
    const box = {x:0.2, y:0.3, w:0.15, h:0.18};
    localStorage.setItem("pajaritos-settings", JSON.stringify({
      finderId:"basic", sharpPhotos:true, slowMotion:true, country:"AR", zoneOrientation:"portrait",
      zones:{portrait:box, landscape:null}, ignoredSpots:{portrait:[box], landscape:[]},
      notBirdSpots:{portrait:[], landscape:[box]},
    }));
    navigator.mediaDevices.enumerateDevices = async () =>
      ["front", "rear"].map(deviceId => ({kind:"videoinput", label:deviceId, deviceId}));
  }
  if (scene === "trial" || scene === "photos") {
    // Exercise detector errors with no inference, weight reads or service worker.
    const read = globalThis.fetch;
    test.refusedWeights = 0;
    globalThis.fetch = (resource, options) => {
      const path = new URL(resource?.url || resource, location.href).pathname;
      if (/\/models\/(?:coco\/|buscador\/)|\.(?:onnx|tflite)(?:\.|$)/.test(path)) {
        test.refusedWeights++;
        return Promise.reject(new TypeError("Synthetic offline model"));
      }
      return read(resource, options);
    };
    if (scene === "trial") {
      // Exercise a deliberate advanced choice whose model is missing, then switch back to the bundled finder.
      localStorage.setItem("pajaritos-settings", JSON.stringify({country:"AR",nameSpecies:false,finderId:"tuned",finderChoiceVersion:1}));
    }
  }
  if (scene === "options" || scene === "player") {
    // Report API requests, without changing the OS window or entering a native player.
    let active = null;
    test.windows = [];
    function enter(target) {
      active = target;
      test.windows.push(target ? target.id || target.tagName : "exit");
      document.dispatchEvent(new Event("fullscreenchange"));
      return Promise.resolve();
    }
    Object.defineProperties(document, {
      fullscreenEnabled:{configurable:true, value:true},
      fullscreenElement:{configurable:true, get:() => active},
      exitFullscreen:{configurable:true, value:() => enter(null)},
    });
    Object.defineProperty(Element.prototype, "requestFullscreen",
      {configurable:true, value:function() { return enter(this); }});
  }
  if (scene === "summary") {
    class SyntheticRecorder {
      static isTypeSupported(type) { return type === "video/mp4"; }
      constructor(stream) {
        if (!stream?.synthetic) throw new Error("Synthetic stream required");
        this.mimeType = "video/mp4";
      }
      start() { this.state = "recording"; }
      stop() {
        this.state = "inactive";
        this.ondataavailable({data:test.sample.blob});
        this.onstop();
      }
    }
    Object.defineProperty(window, "MediaRecorder", {configurable:true, value:SyntheticRecorder});
    Object.defineProperty(HTMLCanvasElement.prototype, "captureStream", {configurable:true, value() {
      if (this.id !== "reel-canvas") throw new Error("Unexpected capture");
      const track = {stop(){ test.reelStopped = true; }};
      return {synthetic:true, getVideoTracks:() => [track]};
    }});
  }
  if (["player", "album", "summary"].includes(scene)) {
    test.shares = [];
    test.downloads = 0;
    // Cancel the synthetic share sheet and block unexpected fallback downloads.
    const reject = () => new DOMException("Cancelled by synthetic phone", "AbortError");
    Object.defineProperties(navigator, {
      canShare:{configurable:true, value:({files}) => !!files?.length},
      share:{configurable:true, value:async ({files}) => {
        test.shares.push(files.map(file => ({type:file.type, length:file.size})));
        throw reject();
      }},
    });
    document.addEventListener("click", event => {
      if (!event.target.closest("a[download]")) return;
      event.preventDefault();
      test.downloads++;
    }, true);
  }
}
