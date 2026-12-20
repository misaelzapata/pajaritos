"""The actual observing loop records again across engine/network faults and a suspended GPU frame capture.

Camera frames are a moving synthetic canvas. The deterministic detector replaces model inference;
the observing loop, motion worker, MediaRecorder and persisted visit are the app's own.
"""
import argparse
import json
import pathlib
import ssl
import sys
import time
import urllib.parse
import urllib.request

from playwright.sync_api import sync_playwright

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1] / "lib"))
from direct_site import serve_app
from ci_finder import install_finder
from guarded_browser import browser
from network_faults import TCPRelay
from resilience_engine import DesktopEngine


SYNTHETIC_CAMERA = r"""(() => {
  localStorage.setItem('pajaritos-tour','1');
  localStorage.setItem('pajaritos-sin-instalar','1');
  localStorage.setItem('pajaritos-device','wake');
  localStorage.setItem('pajaritos-settings',JSON.stringify({finderId:'basic',nameSpecies:false,
    fullScreenWhileWatching:false,startDelaySeconds:0,postrollSeconds:1,checkAtEnd:false,
    sharpPhotos:false,recordSound:false,motionSensitivity:95,minScore:50}));
  window.__birdVisible=false; window.__lookCount=0; window.__hangNextMotion=false; window.__motionHangs=0;
  window.__hidden=false;
  Object.defineProperty(document,'visibilityState',{get:()=>__hidden?'hidden':'visible'});
  Object.defineProperty(document,'hidden',{get:()=>__hidden});
  window.tf={env:()=>({set(){},getNumber:()=>0,getBool:()=>false}),ready:async()=>{},getBackend:()=> 'cpu',
    io:{http:()=>({})}};
  window.cocoSsd={load:async()=>({detect:async()=>{
    window.__lookCount++;
    return __birdVisible?[{class:'bird',score:0.99,bbox:[150+(Date.now()%40),140,95,70]}]:[];
  }})};
  const nativeBitmap=window.createImageBitmap.bind(window);
  window.createImageBitmap=(source,...rest)=>{
    if(window.__hangNextMotion && source?.id==='camera-video'){
      window.__hangNextMotion=false; window.__motionHangs++;
      return new Promise(()=>{});
    }
    return nativeBitmap(source,...rest);
  };
  let canvas;
  navigator.mediaDevices.getUserMedia=async()=>{
    if(!canvas){
      canvas=document.createElement('canvas'); canvas.width=640; canvas.height=360;
      const context=canvas.getContext('2d'); let frame=0;
      setInterval(()=>{
        frame++; context.fillStyle='#426253'; context.fillRect(0,0,640,360);
        context.fillStyle='#f5c057'; context.fillRect(100+(frame%80),100,100,75);
        context.fillStyle='#eeeeee'; context.fillRect(400,frame%250,50,50);
      },50);
    }
    return canvas.captureStream(20);
  };
  navigator.mediaDevices.enumerateDevices=async()=>[
    {kind:'videoinput',deviceId:'synthetic-camera',label:'Synthetic camera'}];
})()"""


def wait_for(page, expression, seconds):
    deadline = time.monotonic() + seconds
    while time.monotonic() < deadline:
        if page.evaluate(expression):
            return True
        page.wait_for_timeout(100)
    return False


def pair(engine):
    invitation = engine.local("POST", "/_app/invitation")
    code = urllib.parse.parse_qs(urllib.parse.urlsplit(invitation["url"]).fragment)["i"][0]
    request = urllib.request.Request(engine.phone_url + "_pairing/request", method="POST",
                                     data=json.dumps({"invitation": code, "name": "Android · wake"}).encode(),
                                     headers={"Content-Type": "application/json"})
    with urllib.request.urlopen(request, context=ssl._create_unverified_context(), timeout=10) as response:
        asked = json.load(response)
    engine.local("POST", "/_app/join-requests/approve?id=" + urllib.parse.quote(asked["request"]))
    with urllib.request.urlopen(engine.phone_url + "_pairing/request?id=" + urllib.parse.quote(asked["request"]),
                                context=ssl._create_unverified_context(), timeout=10) as response:
        return json.load(response)["token"]


def run(arguments):
    app, work = pathlib.Path(arguments.app).resolve(), pathlib.Path(arguments.work).resolve()
    work.mkdir(parents=True, exist_ok=True)
    files, site = serve_app(app)
    engine = relay = None
    failed = []

    def check(case, subject, passed, detail=""):
        print(f"{'PASS' if passed else 'FAIL'} recording/{case}: {subject}" + (f" ({detail})" if detail else ""), flush=True)
        if not passed:
            failed.append(f"{case}/{subject}")

    try:
        engine = DesktopEngine(arguments.engine, app, work / "engine", site)
        token = pair(engine)
        relay = TCPRelay(("127.0.0.1", engine.port))
        with sync_playwright() as playwright, browser(playwright, arguments.browser, [
                "--disable-gpu", "--autoplay-policy=no-user-gesture-required"]) as started:
            for case in arguments.cases.split(","):
                context = started.new_context(ignore_https_errors=True, service_workers="block",
                                              user_agent="Synthetic Android")
                install_finder(context)
                context.add_init_script(SYNTHETIC_CAMERA)
                context.add_init_script("localStorage.setItem('pajaritos-pairing-token'," + json.dumps(token) + ");")
                page = context.new_page()
                try:
                    page.goto(f"https://127.0.0.1:{relay.port}/?diag&basicFinder=page")
                    page.wait_for_function("document.documentElement.hasAttribute('data-started')", timeout=30000)
                    page.evaluate("""async()=>{
                      window.testActivity=await import('/js/state/activity.js');
                      window.testMotion=await import('/js/motion/frame-reader.js');
                      window.testRecorder=await import('/js/recording/recorder.js');
                    }""")
                    page.locator("#watch-toggle").click()
                    watching = wait_for(page, "testActivity.watching && testMotion.motionFrameReader.ready", 20)
                    check(case, "observing and reading real motion frames", watching)
                    if not watching:
                        continue
                    before_looks = page.evaluate("__lookCount")
                    if case == "restart":
                        engine.restart()
                    elif case == "sleep":
                        page.evaluate("window.__hangNextMotion=true")
                        check(case, "a GPU capture is suspended", wait_for(page, "__motionHangs===1", 3))
                        page.evaluate("window.__hidden=true; document.dispatchEvent(new Event('visibilitychange'))")
                        relay.blocked = True
                        page.wait_for_timeout(60000)
                        relay.blocked = False
                        page.evaluate("""window.__hidden=false; document.dispatchEvent(new Event('visibilitychange'));
                          dispatchEvent(new Event('pageshow')); dispatchEvent(new Event('online'));""")
                    elif case == "wifi":
                        relay.switch(source_ip="127.0.0.2")
                        page.evaluate("dispatchEvent(new Event('online'))")
                    else:
                        raise ValueError("unknown case: " + case)
                    began = time.monotonic()
                    page.evaluate("window.__birdVisible=true")
                    resumed = wait_for(page, "testActivity.recording && __lookCount > " + str(before_looks), 8)
                    check(case, "records a new arrival without another tap", resumed, f"{time.monotonic()-began:.2f} s")
                    if not resumed:
                        print("EVIDENCE " + json.dumps(page.evaluate("""()=>({watching:testActivity.watching,
                          recording:testActivity.recording,motionBusy:testMotion.motionFrameReader.busy,
                          captured:__motionHangs,looks:__lookCount})""")), flush=True)
                        continue
                    page.wait_for_timeout(1500)
                    page.evaluate("window.__birdVisible=false; testRecorder.finishVisit()")
                    stored = wait_for(page, "window.__videos.clips().some(visit=>visit.blob?.size>100)", 15)
                    check(case, "the resumed recording produces stored video bytes", stored)
                finally:
                    context.close()
    finally:
        if relay:
            relay.close()
        if engine:
            engine.stop()
        files.shutdown()
    print("RESULT: " + ("FAIL " + "; ".join(failed) if failed else "PASS"), flush=True)
    return bool(failed)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--engine", required=True)
    parser.add_argument("--app", required=True)
    parser.add_argument("--work", required=True)
    parser.add_argument("--browser", choices=("chrome", "webkit"), default="chrome")
    parser.add_argument("--cases", default="restart,sleep,wifi")
    sys.exit(run(parser.parse_args()))
