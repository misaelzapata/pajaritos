"""Controlled storage status and deferred replies over the viewer's existing synthetic fixture."""
import importlib.util
import json
from urllib.parse import parse_qs, urlsplit

from viewer_keyboard_check import ORIGIN, SyntheticViewer


class StorageViewer(SyntheticViewer):
    """Never forward a write; keep the status replica independently controllable from its acknowledgement."""

    def __init__(self):
        super().__init__()
        self.storage = {"usado": 1000000000, "libre": 9000000000, "tope": 5000000000,
                        "visitsShare": 37, "calidad": "hd", "recorta": False, "lleno": False}
        self.pending_write = None
        self.pending_read = None
        self.hold_next_status = False
        self.requests = []
        self.status_reads = 0
        self.writes = []

    def reply_write(self, answer):
        route, query = self.pending_write
        self.pending_write = None
        route.fulfill(json=answer)
        return query

    def reply_read(self):
        route, answer = self.pending_read
        self.pending_read = None
        route.fulfill(json=answer)

    def route(self, route):
        request, address = route.request, urlsplit(route.request.url)
        self.requests.append({"method": request.method, "path": address.path, "query": address.query})
        if address.netloc != urlsplit(ORIGIN).netloc:
            return super().route(route)
        if request.method == "POST" and address.path == "/_settings":
            query = parse_qs(address.query)
            assert len(query) == 1 and next(iter(query)) in ("visitsShare", "calidad"), query
            assert self.pending_write is None, "A second storage mutation escaped the disabled controls"
            self.pending_write = (route, query)
            self.writes.append(query)
        elif request.method == "GET" and address.path == "/_status":
            answer = self.status.answer({"lines": [], "shots": []}, parse_qs(address.query, keep_blank_values=True))
            answer["videos"] = dict(self.storage)
            self.status_reads += 1
            if self.hold_next_status:
                self.hold_next_status = False
                self.pending_read = (route, json.loads(json.dumps(answer)))
            else:
                route.fulfill(json=answer)
        else:
            super().route(route)


def assembled(tree):
    spec = importlib.util.spec_from_file_location("storage_before", tree / "tools/multivista/viewer.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module.assemble().replace("__VER_ID__", "")


def snapshot(page):
    return page.evaluate("""() => {
      const get=id=>document.getElementById(id),select=get('storageVisitsShare'),progress=get('storageUsageProgress');
      const host=get('savedVideos'),r=host.getBoundingClientRect(),error=get('storageSettingsError');
      return{share:select?.value,options:select?[...select.options].map(option=>option.value):[],
        shareHidden:get('storageShareRow')?.hidden,disabled:select?.disabled,
        quality:get('storageQualitySmall')?.getAttribute('aria-pressed'),hd:get('storageQualityHd')?.getAttribute('aria-pressed'),
        qualityDisabled:get('storageQualitySmall')?.disabled,busy:host.querySelector('.saved-videos')?.getAttribute('aria-busy'),
        progress:progress?{hidden:progress.hidden,value:progress.value,max:progress.max,label:progress.getAttribute('aria-label')}:null,
        oldBar:host.querySelector('.saved-videos-bar i')?.getAttribute('style'),text:host.innerText,
        cap:get('storageCap')?.textContent,error:{hidden:error?.hidden,text:error?.textContent},
        confirmed:typeof storageConfirmed==='undefined'?null:{...storageConfirmed},
        pending:typeof storagePending==='undefined'?null:storagePending&&{...storagePending},
        controls:[...host.querySelectorAll('select,button')].filter(node=>node.getClientRects().length).map(node=>{
          const box=node.getBoundingClientRect(),body=host.closest('.settings-body').getBoundingClientRect();
          return{id:node.id,left:box.left,right:box.right,top:box.top,bottom:box.bottom,
            bodyTop:body.top,bodyBottom:body.bottom,fitsText:node.scrollWidth<=node.clientWidth,
            hit:node.contains(document.elementFromPoint(box.x+box.width/2,box.y+box.height/2))};}),
        width:innerWidth,rect:{x:r.x,y:r.y,width:r.width,height:r.height},overflow:document.documentElement.scrollWidth>innerWidth};
    }""")


def settle(page):
    page.evaluate("() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))")


def wait_route(page, fixture, attribute):
    for _ in range(100):
        if getattr(fixture, attribute) is not None:
            return
        page.wait_for_timeout(10)
    raise AssertionError("Synthetic route was not retained: " + attribute)


def idle(page):
    page.wait_for_function("!pollInProgress")
    settle(page)


def poll(page, fixture):
    idle(page)
    count = fixture.status_reads
    page.evaluate("pollStatus()")
    idle(page)
    assert fixture.status_reads > count, "The explicit poll did not read status"


def reveal(page):
    page.locator("#savedVideos").scroll_into_view_if_needed()
    settle(page)


def assert_storage(value, share, busy=False):
    assert value["share"] == str(share) and not value["shareHidden"], value
    assert value["disabled"] == busy and value["qualityDisabled"] == busy, value
    assert value["busy"] == str(busy).lower(), value
    assert value["progress"] and not value["progress"]["hidden"], value
    assert abs(value["progress"]["value"] - .1) < .000001 and value["progress"]["max"] == 1, value
    assert not value["overflow"], value

    for control in value["controls"]:
        assert control["left"] >= 0 and control["right"] <= value["width"], control
        assert control["top"] >= control["bodyTop"] and control["bottom"] <= control["bodyBottom"], control
        assert control["fitsText"] and control["hit"], control
