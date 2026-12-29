"""Check page tops and camera controls against the viewer's own layout with bundled photos."""
import argparse
import json
from pathlib import Path
import sys
from urllib.parse import parse_qs, urlsplit

from playwright.sync_api import expect, sync_playwright

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "lib"))
from guarded_browser import browser
from viewer_looks import LOOKS, stored_look
from viewer_made_up_days import HISTORY, MadeUpStatus, answer_days, answer_picture
from viewer_of_tree import PAGE_PATH, send_art, tree_page

ORIGIN = "http://viewer.test"
SIZES = {320: 640, 1024: 768, 1280: 800, 1369: 900, 1440: 900, 1920: 1080}
STYLES = ("calma-light", "calma-dark", "vidrio")
CAMERA = "iPhone · 4ce6"
SILENT = "Android · 1d65"
# The alert names only reporting phones in trouble: this one's recordings fail. A silent phone's card says so instead.
TROUBLED = "Ventana"
LONG_NAME = "Patio del fondo junto a la ventana del jardín y al comedero de la terraza · e831"
NAMES = {"Patio": CAMERA, "Jardín": SILENT, "iPhone · e831": LONG_NAME}
SECTIONS = {"home": "#homeHead", "visits": ".visit-list-head", "favorites": ".visit-list-head",
            "species": ".album-header", "stats": ".stats-head", "settings": "#settingsDialog"}


def routes(html, errors):
    status = MadeUpStatus([{**row, "cam": NAMES.get(row["cam"], row["cam"])} for row in HISTORY])

    def serve(route):
        url = urlsplit(route.request.url)
        if url.netloc != urlsplit(ORIGIN).netloc:
            errors.append("External request " + url.netloc)
            route.abort()
        elif url.path == PAGE_PATH:
            route.fulfill(body=html, content_type="text/html; charset=utf-8")
        elif url.path == "/_visits":
            route.fulfill(status=405, body="")
        elif url.path == "/_status":
            query = parse_qs(url.query, keep_blank_values=True)
            answer = status.answer({"actual": "v142", "lines": [], "shots": []}, query)
            for phone in answer["camaras"]:
                phone["cam"] = NAMES.get(phone["cam"], phone["cam"])
                if phone["cam"] in (CAMERA, LONG_NAME):
                    phone.update(version="v141")
                elif phone["cam"] == SILENT:
                    phone.update(noSignal=True, reportAge=90, hace=121)
                elif phone["cam"] == TROUBLED:
                    phone.update(cameraIssue="recorder")
            route.fulfill(json=answer)
        elif url.path.startswith("/_art/"):
            send_art(route)
        elif url.path.startswith(("/_shots/", "/_videos/")):
            answer_picture(route)
        elif url.path == "/_days":
            answer_days(route, status.history)
        else:
            route.fulfill(json={})

    return serve


MEASURE = """async ({state, selector}) => {
  await document.fonts.ready;
  await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  const panel = document.querySelector(selector);
  const main = document.querySelector('main.page'), nav = document.getElementById('appNav');
  const rect = el => el.getBoundingClientRect();
  const visible = el => el.getClientRects().length > 0;
  const describe = el => el.id || el.className || el.tagName;
  const box = rect(panel), sidebar = rect(nav), errors = [];
  const overlay = state === 'split' || state === 'fullscreen' || (state === 'photo' && innerWidth < 760);
  const side = !overlay && innerWidth >= 1100 && document.documentElement.dataset.nav === 'side';
  const columnTop = rect(main).top + parseFloat(getComputedStyle(main).paddingTop);
  if (!box.height || box.left < -1 || box.right > innerWidth + 1) errors.push('panel outside viewport');
  if (!overlay) {
    if (Math.abs(box.top - columnTop) > 0.5) errors.push('panel displaced from column top');
    if (side && (!sidebar.height || sidebar.right > box.left || Math.abs(box.top - sidebar.top) > 0.5))
      errors.push('sidebar alignment');
    if (!side && Math.abs(columnTop - sidebar.bottom - parseFloat(getComputedStyle(nav).marginBottom)) > 0.5)
      errors.push('unexpected space after navigation');
    // A banner may be a sibling of the tab, the screen or the panel itself.
    for (let node = panel; node !== main; node = node.parentElement) {
      for (let el = node.previousElementSibling; el; el = el.previousElementSibling) {
        if (visible(el) && rect(el).height && rect(el).right > box.left && rect(el).left < box.right)
          errors.push('before panel: ' + describe(el));
      }
    }
  }
  if (document.documentElement.scrollWidth > innerWidth + 1) errors.push('horizontal overflow');
  const row = {state, width:innerWidth, sidebarTop:side ? sidebar.top : null, panelTop:box.top,
    columnTop:overlay ? null : columnTop, delta:side ? box.top - sidebar.top : null, errors};
  if (!panel.matches('.camera-panel')) return row;
  const bar = panel.querySelector('.screen-bar'), header = rect(bar);
  if (!header.height || header.top < box.top || header.bottom > box.bottom ||
      header.left < box.left-1 || header.right > box.right+1) errors.push('header outside panel');
  const controls = [...bar.querySelectorAll('button,h2')].filter(visible);
  const camera = panel.id === 'phoneFrame' && !overlay;
  if (camera && controls.length !== (state === 'no-signal' ? 4 : 6)) errors.push('missing camera controls');
  const center = el => rect(el).top + rect(el).height/2;
  for (const el of controls) {
    const r = rect(el);
    if (el.tagName === 'BUTTON' && (r.width < 43.9 || r.height < 43.9)) errors.push(el.id+' target');
    if (el.scrollWidth > el.clientWidth+1 || el.scrollHeight > el.clientHeight+1 ||
        r.right > header.right+1 || r.left < header.left-1 || r.top < header.top-1 || r.bottom > header.bottom+1)
      errors.push(el.id+' clipped');
    if (innerWidth >= 1024 && Math.abs(center(el)-center(controls[0])) > 1) errors.push(el.id+' wrapped');
    if (el.tagName === 'H2' && state !== 'long-name' && r.height > parseFloat(getComputedStyle(el).lineHeight)+1)
      errors.push(el.id+' short title wraps');
  }
  // Include the switch rim and the action group as well as each button. A parent encloses its own controls.
  const items = [...bar.querySelectorAll('h2,button,.segments,.media-actions,.phone-status,.phone-status > *')]
    .filter(el => visible(el) && rect(el).width && rect(el).height);
  for (const [i, first] of items.entries()) {
    const a = rect(first);
    for (const second of items.slice(i+1)) {
      if (first.contains(second)) continue;
      const b = rect(second);
      if (a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top)
        errors.push(describe(first) + ' intersects ' + describe(second));
    }
  }
  if (camera) {
    const title = document.getElementById('phoneName'), name = rect(title);
    const back = rect(document.getElementById('backButton')), mode = rect(document.getElementById('phoneMode'));
    const status = rect(bar.querySelector('.phone-status'));
    const style = getComputedStyle(panel);
    if (Math.abs(name.left - box.left - parseFloat(style.paddingLeft) - parseFloat(style.borderLeftWidth)) > 0.5)
      errors.push('title not at the inner left edge');
    if (innerWidth >= 1024 && (name.right > back.left || back.right > mode.left)) errors.push('back button order');
    if (status.top < Math.max(...controls.map(el => rect(el).bottom))) errors.push('status above controls');
    const range = document.createRange();
    range.selectNodeContents(title);
    const lines = [...range.getClientRects()].filter(line => line.width > 0);
    if (!lines.length || lines.some(line => line.left < name.left-1 || line.right > name.right+1 ||
        !title.contains(document.elementFromPoint(line.left + line.width/2, line.top + line.height/2))))
      errors.push('title text covered or clipped');
    const alert = document.getElementById('cameraAlert');
    if (state === 'no-signal') {
      if (alert.textContent.includes(title.textContent) || document.getElementById('phoneState').textContent !== text('phone.noSignal'))
        errors.push('selected camera warning missing or repeated');
    } else {
      if (!visible(alert) || !(side ? nav.querySelector('.nav-reception') : panel).contains(alert))
        errors.push('other camera warning misplaced');
      if (!side && rect(alert).height > parseFloat(getComputedStyle(alert).lineHeight)
          + parseFloat(getComputedStyle(alert).paddingTop) + parseFloat(getComputedStyle(alert).paddingBottom) + 1)
        errors.push('other camera warning wraps');
      if (!bar.querySelector('.phone-status').contains(document.getElementById('phoneNotice')))
        errors.push('version outside status');
    }
    const hint = document.getElementById('phoneStageHint'), age = document.getElementById('phonePhotoAge');
    if (hint.textContent !== text(state === 'no-signal' ? 'phone.stageComputed' : 'phone.liveDescription') ||
        age.textContent !== text('phone.imageAge', {age:timeAgo(state === 'no-signal' ? 121 : 3)}) ||
        age.textContent === hint.textContent) errors.push('incorrect picture caption');
    Object.assign(row, {titleLines:lines.length, titleLeft:name.left, backLeft:back.left, statusTop:status.top,
      alert:alert.innerText, caption:[hint.innerText, age.innerText]});
  }
  const pictures = [...panel.querySelectorAll('.phone-screen-frame,.enlarged-photo-frame')].filter(visible);
  if (pictures.length !== 1 || rect(pictures[0]).height < 1 || rect(pictures[0]).top < header.bottom-1)
    errors.push('header covers media');
  for (const tile of panel.querySelectorAll('.camera-tv-tile')) {
    const picture = rect(tile.querySelector('img'));
    const label = rect(tile.querySelector('.camera-tv-label'));
    const status = tile.querySelector('.camera-tv-state');
    if (!picture.height || picture.top < label.bottom-1 || (visible(status) && picture.bottom > rect(status).top+1))
      errors.push('label covers media');
  }
  return {...row, headerBottom:header.bottom, pictureTop:pictures.length ? rect(pictures[0]).top : null};
}"""


def capture(page, look, out, records):
    width = page.viewport_size["width"]
    page.goto(f"{ORIGIN}{PAGE_PATH}?width={width}#tel=4ce6&live")
    theme, _, scheme, nav = LOOKS[look]
    for key, value in (("theme", theme), ("scheme", scheme), ("nav", nav)):
        expect(page.locator("html")).to_have_attribute("data-" + key, value)

    def record(state, selector="#phoneFrame"):
        name = f"{look}-{width}-{state}.png"
        row = page.evaluate(MEASURE, {"state": state, "selector": selector})
        if state not in SECTIONS or row["errors"]:
            page.screenshot(path=out / name, animations="disabled")
            row["screenshot"] = name
        records.append(dict(row, look=look))
        print(look, width, state, row["delta"], row["errors"], flush=True)

    def expect_camera(name, picture):
        expect(page.locator("#phoneName")).to_have_text(name)
        if name == SILENT:
            expect(page.locator("#phoneState")).to_have_text(no_signal)
            expect(page.locator("#phoneNotice")).to_be_hidden()
            expect(page.locator("#cameraAlert")).to_have_text(peer_warning)
        else:
            expect(page.locator("#phoneSplitScreen")).to_be_visible()
            expect(page.locator("#phoneNotice")).to_be_visible()
            expect(page.locator("#phoneNotice")).to_have_text(old_version)
            expect(page.locator("#cameraAlert")).to_have_text(peer_warning)
        # The last photo can still be loaded while the next camera is resolving.
        page.wait_for_function("""picture => {
          const img = document.getElementById('phonePhoto');
          return img.src.includes(picture) && img.complete && img.naturalWidth > 0;
        }""", arg=picture)

    no_signal = page.evaluate("text('phone.noSignal')")
    peer_warning = TROUBLED + " · " + page.evaluate("text('phone.recordingFailed')")
    old_version = page.evaluate("text('phone.oldVersion', {version:'v141', served:'v142'})")
    expect_camera(CAMERA, "great-kiskadee")
    record("camera")
    page.locator("#phoneFullScreen").click()
    expect(page.locator("#phoneFullScreen")).to_have_attribute("aria-pressed", "true")
    record("fullscreen")
    page.keyboard.press("Escape")
    page.locator("#phoneSplitScreen").click()
    expect(page.locator(".camera-tv-tile")).to_have_count(3)
    page.wait_for_function("[...document.querySelectorAll('.camera-tv-tile img')].every(img => img.naturalWidth)")
    record("split", "#enlargedPhoto .camera-panel")
    page.locator("#closePhoto").click()
    page.locator("#phonePhotoButton").click()
    page.wait_for_function("document.querySelector('.enlarged-photo-frame > img').naturalWidth > 0")
    record("photo", "#enlargedPhoto .camera-panel")
    page.locator("#closePhoto").click()
    page.locator("#backButton").click()
    page.locator(f'[data-live="{LONG_NAME}"]').click()
    expect_camera(LONG_NAME, "glittering-bellied-emerald")
    record("long-name")
    page.locator("#backButton").click()
    page.locator(f'[data-open="{SILENT}"]').click()
    expect_camera(SILENT, "rufous-hornero")
    record("no-signal")
    page.locator("#backButton").click()
    expect(page.locator("#cameraAlert")).to_have_text(peer_warning)
    for state, selector in SECTIONS.items():
        if state != "home":
            page.locator("#settingsButton" if state == "settings" else f"#go-{state}").click()
        expect(page.locator(selector)).to_be_visible()
        record(state, selector)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--browser", required=True, choices=("chrome", "webkit"))
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()
    out = args.out / args.browser
    out.mkdir(parents=True, exist_ok=True)
    html = tree_page("")
    records, errors = [], []
    try:
        with sync_playwright() as playwright, browser(playwright, args.browser) as started:
            for look in STYLES:
                context = started.new_context(locale="es-AR", device_scale_factor=1, reduced_motion="reduce")
                # Exercise the stable picture fallback without a phone, a camera permission or a native modal.
                context.add_init_script(stored_look(look) + """
                  localStorage.setItem('viewer-welcome-seen','1');
                  Object.defineProperty(window,'RTCPeerConnection',{value:undefined});
                  Object.defineProperty(Element.prototype,'requestFullscreen',{value:undefined});
                """)
                page = context.new_page()
                page.set_default_timeout(10000)
                page.on("pageerror", lambda error: errors.append(str(error)))
                page.route("**/*", routes(html, errors))
                for width, height in SIZES.items():
                    page.set_viewport_size({"width": width, "height": height})
                    capture(page, look, out, records)
                context.close()
    finally:
        (out / "measurements.json").write_text(json.dumps({"views": records, "errors": errors}, indent=2))
    failed = [row for row in records if row["errors"]]
    if failed or errors or len(records) != (6 + len(SECTIONS)) * len(SIZES) * len(STYLES):
        raise SystemExit(f"Failed panels {failed}, page errors {errors}, measured {len(records)}")
    print(f"PASS {len(records)} views, all sidebar offsets within 0.5 CSS px")


if __name__ == "__main__":
    main()
