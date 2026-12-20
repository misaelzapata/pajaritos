"""Opt-in, model-free camera plumbing for browser regressions.

Keep the app's fetch, preparation, camera, recording and pairing paths. Only the
basic finder manifest and predictions are synthetic. The normal private runs
continue to use real files. The recording checks install their own predictions.
"""
import os

FINDER = r"""(() => {
  const realFetch = window.fetch.bind(window);
  window.fetch = (input, ...args) => {
    const url = new URL(input.url || input, location.href);
    if (url.origin === location.origin && url.pathname.endsWith('/models/coco/round34/model.json'))
      return Promise.resolve(Response.json({weightsManifest: []}));
    return realFetch(input, ...args);
  };
  const NativeWorker = window.Worker;
  window.Worker = class extends NativeWorker {
    constructor(url, ...args) {
      if (String(url).endsWith('coco-ssd-worker.js')) throw new Error('Synthetic page finder');
      super(url, ...args);
    }
  };
  window.tf ??= {env:()=>({set(){},getNumber:()=>0,getBool:()=>false}),ready:async()=>{},
    getBackend:()=> 'cpu', io:{http:()=>({})}};
  window.cocoSsd ??= {load:async()=>({detect:async()=>[]})};
})()"""


def install_finder(context):
    if os.environ.get("PAJARITOS_SYNTHETIC_FINDER") == "1":
        print("Synthetic basic finder, no model inference", flush=True)
        context.add_init_script(FINDER)
