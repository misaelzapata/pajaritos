"""Isolated phone fixture for camera controls, tab placement and synthetic visit actions."""
from pathlib import Path
import sys

PROBE = Path(__file__).with_suffix(".js").read_text()
VIEWPORTS = (
    (390,844), (320,640), (412,915), (844,390), (768,1024),
    (1032,1376), (1024,768), (1376,920), (1376,950), (1376,1032),
)
SEED = """async () => {
    const frame = document.getElementById('camera-view');
    frame.classList.add('is-watching','has-camera');
    const {visits, visitsLoadPromise} = await phoneTaps.importModule('./storage/visit-store.js');
    await visitsLoadPromise;
    if (visits.length) throw Error('Requires an empty test profile');
    const now = Date.now();
    for (let i=1;i<=10;i++) {
        visits.push({id:i,recordedAt:now-i*1000,thumb:'img/examples/rufous-hornero-573966082.webp',
            durationSeconds:6,species:{es:'Ave '+i,en:'Bird '+i,sci:'Species '+i,sure:true},
            photos:[],extras:[],otherSpecies:[],blob:new Blob([], {type:'video/mp4'}),metadataStripped:true,
            saved:'photos'});
    }
    const {renderVisitsNow} = await phoneTaps.importModule('./screens/visits-list.js');
    renderVisitsNow();
}"""
ROWS = """() => {
    const bands = new Map();
    [...document.querySelectorAll(".visit-card .actions")].forEach((actions,i) => {
        const box = actions.getBoundingClientRect();
        const top = Math.round(box.top);
        if (box.height>0 && !bands.has(top)) bands.set(top,i);
    });
    return [...bands.values()];
}"""


def camera_fields(walk):
    page = walk.page
    page.evaluate(SEED)
    groups = walk.result.setdefault("fieldGeometry", [])
    failures = []
    for width,height in VIEWPORTS:
        page.set_viewport_size({"width":width, "height":height})
        for tab in ("settings","visits"):
            walk.tab(tab)
            if tab == "settings":
                walk.wait("document.querySelector('#settings-tab-camera').getAttribute('aria-selected') === 'true'")
            else:
                walk.wait("document.querySelectorAll('.visit-card .actions').length === 10")
            page.evaluate("""async name => {
                await document.fonts.ready;
                document.getElementById("panel-"+name).scrollTop = 0;
                window.scrollTo({top:0,behavior:'instant'});
                await new Promise(resolve=> requestAnimationFrame(()=>requestAnimationFrame(resolve)));
            }""",tab)
            phases = ["initial","center","device"]
            if tab == "visits":
                rows = page.evaluate(ROWS)
                assert rows and rows[0] == 0, (width,height,rows)
                phases = ["visits-entry", *[f"visits-{i}" for i in rows]]
            for phase in phases:
                sample = page.evaluate(PROBE, phase)
                assert sample["viewport"] == [width,height], sample["viewport"]
                groups.append(sample)
                if sample["failures"]:
                    failures.append([width,height,phase,sample["failures"]])
                if phase in ("initial","center","device","visits-entry") or sample["failures"]:
                    page.screenshot(path=walk.out / f"{width}x{height}-{phase}.png", scale="css")
            if any("preview-unreachable" in s["failures"] for s in groups[-len(phases):]):
                walk.tab("watch")
            else:
                walk.tap("#back-to-watch", """document.querySelector('#tab-watch').getAttribute('aria-selected') === 'true'
                    && document.querySelector('#back-to-watch').hidden""")
            walk.wait("phoneTaps.mediaRequests===0 && !document.querySelector('#camera-video').srcObject")
    assert len(groups)>=4*len(VIEWPORTS)
    assert not failures, failures


def main():
    if "--repo" not in sys.argv:
        raise SystemExit("Use --repo PHONE_REPO --app APP_FOLDER --browser webkit --out EMPTY_DIR")
    source = Path(sys.argv[sys.argv.index("--repo")+1]).resolve()
    sys.path.insert(0, str(source / "tests/e2e"))
    import phone_taps_check as runner
    runner.CASES = ("camera_fields",)
    runner.Walk.camera_fields = camera_fields
    return runner.main()


if __name__ == "__main__":
    sys.exit(main())
