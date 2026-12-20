"""Exercise the public PWA with a long, private, in-memory visit history and no camera or network."""
import argparse
from pathlib import Path
import sys

from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "tests/lib"))
from guarded_browser import BROWSERS, browser
from local_public_app import ORIGIN, local_copy

# The isolated page contains only synthetic records. Never load a server URL, home database or real camera.
SEED = """async () => {
    const entry = document.querySelector('script[type="module"][src$="js/main.js"]');
    const fromApp = name => import(new URL(name, entry.src).href);
    const {visits, visitsLoadPromise} = await fromApp("./storage/visit-store.js");
    await visitsLoadPromise;
    if (visits.length) throw Error("Expected a fresh browser profile");
    const {renderVisitsNow} = await fromApp("./screens/visits-list.js");
    const {videoStates} = await fromApp("./visits/stored-video.js");
    const {dateStamp} = await fromApp("./i18n/format.js");
    const absent = new Date();
    absent.setDate(absent.getDate() - 2);
    const step = (i) => i < 30 ? 0 : 1 + Math.floor((i - 30) / 12) * 2;
    for (let i = 0; i < 2400; i++) {
        const time = new Date();
        time.setDate(time.getDate() - step(i));
        time.setHours(15, 45 - i % 30, 0, 0);
        visits.push({
            id: i + 1, recordedAt: time.getTime(), durationSeconds: 6,
            thumb: "img/examples/rufous-hornero-573966082.webp",
            species: i % 2
              ? {es: "Benteveo", en: "Great Kiskadee", sci: "Pitangus sulphuratus", sure: true}
              : {es: "Hornero", en: "Rufous Hornero", sci: "Furnarius rufus", sure: true},
            otherSpecies: [], extras: [], photos: [], saved: i % 3 ? false : "photos",
            blob: new Blob([], {type:"video/mp4"}), metadataStripped: true,
        });
    }
    videoStates.set("5", {kind: "missing"});
    visits.push({...visits[0], id: 5000, unconfirmed: true, saved: false});
    renderVisitsNow();
    const priorMonth = new Date();
    priorMonth.setDate(0);
    return {
        priorMonth: dateStamp(priorMonth).slice(0, 7),
        today: dateStamp(visits[0].recordedAt), previous: dateStamp(visits[30].recordedAt),
        absent: dateStamp(absent), oldest: dateStamp(visits[2399].recordedAt)
    };
}"""


# The delayed stored-video scan used to redraw seven unchanged cards. In mobile WebKit the first play
# target moved from y=215 to y=605. Check identity separately from layout and hit testing.
SCAN_CHECK = """async () => {
    const entry = document.querySelector('script[type="module"][src$="js/main.js"]');
    const fromApp = name => import(new URL(name, entry.src).href);
    const {visits, storedBlobs, visitsLoadPromise} = await fromApp("./storage/visit-store.js");
    const {renderVisitsNow} = await fromApp("./screens/visits-list.js");
    const {videoStates} = await fromApp("./visits/stored-video.js");
    const {checkStoredVideos} = await fromApp("./visits/unreadable-videos.js");
    await visitsLoadPromise;
    if (visits.length) throw Error("Expected an isolated empty profile");
    const frame = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const time = new Date();
    time.setHours(14, 0, 0, 0);
    const firstPlay = () => document.querySelector("#visit-list .visit-card .actions button");
    try {
        for (let i = 0; i < 7; i++) {
            const blob = new Blob([new Uint8Array([0x1a, 0x45, 0xdf, 0xa3]), new Uint8Array(64)], {type:"video/webm"});
            storedBlobs.add(blob);
            visits.push({
                id: 6000 + i, recordedAt: time.getTime() - 30000 * i, durationSeconds: 8,
                thumb: "img/examples/rufous-hornero-573966082.webp",
                species: {es:"Hornero", en:"Rufous Hornero", sci:"Furnarius rufus", sure:true},
                otherSpecies: [], extras: [], photos: [], saved: "photos", blob, metadataStripped: true
            });
        }
        renderVisitsNow();
        await document.fonts.ready;
        await frame();
        const target = firstPlay();
        target.scrollIntoView({block:"center", behavior:"instant"});
        await frame();
        const position = button => {
            const bounds = button.getBoundingClientRect();
            const x = bounds.x + bounds.width / 2, y = bounds.y + bounds.height / 2;
            return {x, y, scroll:scrollY, hit:button.contains(document.elementFromPoint(x,y))};
        };
        const before = position(target);
        await checkStoredVideos();
        await frame();
        return {
            same: target === firstPlay() && target.isConnected,
            ready: visits.filter(visit => videoStates.get(String(visit.id))?.kind === "ready").length,
            before, after: position(firstPlay())
        };
    } finally {
        for (const visit of visits) {
            storedBlobs.delete(visit.blob);
            videoStates.delete(String(visit.id));
        }
        visits.length = 0;
        renderVisitsNow();
    }
}"""


def check_scan_position(page):
    previous = page.viewport_size
    page.set_viewport_size({"width": 844, "height": 390})
    try:
        page.evaluate("""() => {
            window.scanPosition = null;
            (""" + SCAN_CHECK + """)().then(value => window.scanPosition = value,
                error => window.scanPosition = {error:String(error)});
        }""")
        page.wait_for_function("window.scanPosition !== null", timeout=8000)
        result = page.evaluate("window.scanPosition")
        assert "error" not in result and result["ready"] == 7 and result["same"], result
        before, after = result["before"], result["after"]
        assert before["hit"] and after["hit"], result
        assert all(abs(before[key] - after[key]) <= 1 for key in ("x", "y", "scroll")), result
        print("Stored video scan kept the play button", result)
    finally:
        page.set_viewport_size(previous)


def set_filter(page, key, option):
    compact = page.locator("#visit-filters").is_visible()
    page.locator("#visit-filters" if compact else "#visit-open-" + key).click()
    page.locator(option).click()
    if compact:
        page.locator("#filter-apply").click()


def check_size(page, where):
    problems = page.evaluate((ROOT / "tests/lib/fit_probe.js").read_text())
    assert not problems, (where, page.viewport_size, problems[:5])
    bad = page.locator("#panel-visits").evaluate("""panel => {
        const tiny = [...panel.querySelectorAll("button, select, input[type=date]")]
          .filter(button => button.getClientRects().length)
          .filter(button => button.getBoundingClientRect().height < 43.9 || button.getBoundingClientRect().width < 43.9);
        return tiny.map(button => button.id || button.className);
    }""")
    assert not bad, (where, bad[:5])


# Place the first two cards' actions where a floating camera previously intercepted a tap.
# Use a real point on every action, without invoking save or delete. The page still has no camera.
PREVIEW_POINTS = """async () => {
    const frame = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const bounds = selector => document.querySelector(selector).getBoundingClientRect();
    const box = node => node.getBoundingClientRect();
    const reachable = button => {
        const r = box(button);
        return [.25,.5,.75].every(fraction => {
            const x = r.left + r.width * fraction, y = r.top + r.height / 2;
            return button.contains(document.elementFromPoint(x, y));
        });
    };
    await document.fonts.ready;
    await frame();
    const cards = [...document.querySelectorAll('#visit-list .visit-card .actions')]
        .filter(card => box(card).height).slice(0,2);
    const targets = cards.flatMap(card => [...card.querySelectorAll('button')].filter(el => box(el).height));
    const nav = bounds('nav.tabs');
    const panel = document.querySelector('#panel-visits');
    const report = [];
    for (const row of cards) {
        const delta = box(row).bottom - (Math.min(nav.top, box(panel).bottom) - 8);
        panel.scrollBy({top:delta,behavior:'instant'});
        await frame();
        const video = bounds('#camera-video'), canvas = bounds('#camera-overlay');
        const preview = bounds('#camera-view'), back = document.querySelector('#back-to-watch');
        const missed = [...row.querySelectorAll('button')].filter(el => box(el).height && !reachable(el));
        report.push({
            failed:missed.map(el => el.getAttribute('aria-label') || el.textContent || el.className),
            back:reachable(back) && preview.height >= 44, target:Math.round(box(row).bottom), safeEdge:Math.round(nav.top),
            previewBottom:Math.round(preview.bottom), rowTop:Math.round(box(row).top),
            aligned:video.width > 0 && video.height > 0 &&
                ['left','top','width','height'].every(key => Math.abs(video[key]-canvas[key]) < 1)
        });
    }
    return {count:targets.length, report, moved:panel.scrollTop > 0};
}"""


# The arrow and the right edge must work too, even if the field center is unobstructed.
SETTINGS_POINTS = """async () => {
    const frame = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const panel = document.getElementById('panel-settings');
    const preview = document.getElementById('camera-view');
    const back = document.getElementById('back-to-watch');
    const nav = document.querySelector('nav.tabs');
    const rect = el => el.getBoundingClientRect();
    const report = [];
    for (const id of ['setting-camera-id','setting-max-visit-seconds','setting-record-sound']) {
        const el = document.getElementById(id);
        el.scrollIntoView({block:'center',behavior:'instant'});
        await frame();
        const r = rect(el), p = rect(panel), v = rect(preview);
        const hits = [r.left+12, r.left+r.width/2, r.right-20].map(x => {
            const hit = document.elementFromPoint(x,r.top+r.height/2);
            return el.contains(hit) ? 'ok' : hit?.id || hit?.tagName;
        });
        const mid = document.elementFromPoint(v.left+v.width/2,v.top+v.height/2);
        const visible = p.top >= v.bottom-1 && p.bottom <= rect(nav).top+1 &&
            r.top >= p.top-1 && r.bottom <= p.bottom+1;
        report.push({id,hits,visible,back:v.height >= 44 && back.contains(mid),offset:panel.scrollTop});
    }
    return report;
}"""


def check_portrait_preview(page, language, shots, engine):
    previous = page.viewport_size
    try:
        page.evaluate("""() => document.querySelector('#camera-view').classList.add('is-watching','has-camera')""")
        for width, height in [(320, 640), (390, 844), (768, 1024)]:
            page.set_viewport_size({"width": width, "height": height})
            sample = page.evaluate(PREVIEW_POINTS)
            if shots:
                page.screenshot(path=shots / f"{engine}-{language}-{width}-watch-visits.png")
            assert sample["moved"] and sample["count"] >= 4 and len(sample["report"]) == 2, sample
            for row in sample["report"]:
                assert row["aligned"] and row["back"] and not row["failed"], (width, row)
                assert row["previewBottom"] < row["rowTop"] and row["target"] < row["safeEdge"], (width, row)
            print(f"Portrait {width} · live preview and visit actions", sample, flush=True)
        page.locator("#tab-settings").click()
        page.locator("#settings-tab-camera").click()
        for width, height in [(320, 568), (390, 844), (768, 1024)]:
            page.set_viewport_size({"width":width,"height":height})
            points = page.evaluate(SETTINGS_POINTS)
            for field in points:
                assert field["back"] and field["visible"] and field["hits"] == ["ok"] * 3, (width, field)
            if shots:
                page.screenshot(path=shots / f"{engine}-{language}-{width}-watch-settings.png")
        page.locator("#back-to-watch").click()
        expect(page.locator("#tab-watch")).to_have_attribute("aria-selected", "true")
        expect(page.locator("#back-to-watch")).to_be_hidden()
    finally:
        page.evaluate("""() => document.querySelector('#camera-view').classList.remove('is-watching','has-camera')""")
        page.set_viewport_size(previous)
        page.locator("#tab-visits").click()


def exercise(page, language, shots, engine):
    page.locator("#tab-visits").click()
    check_scan_position(page)
    dates = page.evaluate(SEED)
    cards = page.locator("#visit-list > .visit-grid > .visit-card")
    day = page.locator("#visit-day")
    period = page.locator("#visit-period")
    pages = page.locator("#visit-page")
    selection = page.locator("#selection-text")

    expect(cards).to_have_count(24)
    check_portrait_preview(page, language, shots, engine)
    expect(pages.locator("option")).to_have_count(100)
    expect(page.locator("#visit-only-unconfirmed")).to_contain_text("1")
    if page.locator("#visit-filters").is_visible():
        page.locator("#visit-filters").click()
        page.locator("#filter-unconfirmed").click()
    else:
        page.locator("#visit-only-unconfirmed").click()
    expect(cards).to_have_count(1)
    expect(page.locator("#choose-visits")).to_be_hidden()
    expect(page.locator("#save-pending")).to_be_hidden()
    expect(page.locator("#save-panel")).to_be_hidden()
    page.locator("#visit-clear").click()
    expect(cards).to_have_count(24)
    pages.select_option("99")
    expect(page.locator("#visit-next-end")).to_be_disabled()
    expect(cards.last).to_be_visible()
    assert cards.last.evaluate("el => el._c.id") == 2400
    page.locator("#visit-previous-end").click()
    expect(pages).to_have_value("98")
    expect(pages).to_be_focused()

    page.locator("#visit-shortcuts [data-period=today]").click()
    expect(pages).to_have_value("0")
    expect(pages.locator("option")).to_have_count(2)
    expect(page.locator("#visit-list .is-unconfirmed")).to_have_count(0)
    expect(page.locator("#visit-save-scope")).to_be_visible()
    expect(page.locator("#saved-state-chips button").first).to_contain_text("30")
    expect(page.locator("#saved-state-chips button").nth(1)).to_contain_text("19")
    expect(page.locator("#saved-state-chips button").nth(2)).to_contain_text("10")
    set_filter(page, 'species', '#species-chips [data-species="Hornero"]')
    expect(cards).to_have_count(15)
    expect(page.locator("#saved-state-chips button").nth(1)).to_contain_text("9")
    set_filter(page, 'saved', '#saved-state-chips [data-species="unsaved"]')
    expect(cards).to_have_count(9)
    expect(page.locator("#species-chips button").first).to_contain_text("19")
    set_filter(page, 'species', '#species-chips [data-species="all"]')
    expect(cards).to_have_count(19)
    set_filter(page, 'saved', '#saved-state-chips [data-species="all"]')
    expect(cards).to_have_count(24)

    page.locator("#choose-visits").click()
    marker = page.locator("#visit-list .visit-card:not(.is-ineligible)").first
    toggle = marker.locator(".thumbnail-button")
    check = marker.locator(".selection-check")
    # The selection class is visible before the next frame replaces the thumbnails with toggle buttons.
    expect(toggle).to_have_attribute("aria-pressed", "false")
    expect(check).to_be_visible()
    expect(check).to_have_attribute("aria-hidden", "true")
    expect(page.locator("#visit-list .is-ineligible .selection-check:visible")).to_have_count(0)
    for selected in (True, False):
        toggle.press("Space")
        expect(toggle).to_have_attribute("aria-pressed", str(selected).lower())
        assert check.evaluate("""el => {
          const rect = el.getBoundingClientRect(), card = el.parentElement.getBoundingClientRect();
          const radius = parseFloat(getComputedStyle(el).borderRadius);
          const tick = getComputedStyle(el, "::after").content.includes("✓");
          return rect.left >= card.left && rect.top >= card.top && rect.right <= card.right &&
              rect.bottom <= card.bottom && radius > 0 && radius < rect.width / 2 &&
              tick === el.parentElement.classList.contains("is-chosen");
        }""")
    day_action = page.locator("#visit-list .choose-day").first
    expect(day_action).to_contain_text("19")
    day_action.click()
    expect(selection).to_contain_text("19")
    expect(page.locator("#show-photos")).to_be_disabled()
    page.locator("#visit-next").click()
    expect(cards).to_have_count(6)
    expect(day_action).to_have_attribute("aria-pressed", "true")
    page.locator("#visit-select-results").click()
    expect(selection).to_contain_text("29")
    page.locator("#visit-shortcuts .date-pick").click()
    expect(page.locator("#date-picker")).to_be_visible()
    previous_size = page.viewport_size
    for width in [320, 339, 340, 366, 367, 390]:
        page.set_viewport_size({"width": width, "height": 568})
        small = page.locator("#picker-days button").evaluate_all("""items => items.filter(button => {
          const rect = button.getBoundingClientRect();
          return rect.width < 43.9 || rect.height < 43.9 || rect.left < 0 || rect.right > innerWidth;
        }).map(button => button.dataset.day)""")
        assert not small, (width, small[:3])
        actions = page.locator("#date-picker .picker-actions")
        assert actions.evaluate("""el => {
          const box = el.getBoundingClientRect();
          return box.top >= 0 && box.bottom <= innerHeight;
        }"""), ("date actions off screen", width)
        if shots and width == 320:
            page.screenshot(path=shots / f"day-{engine}-{language}-{width}.png")
    month_picker = page.locator("#picker-month")
    six_rows = month_picker.evaluate("""el => [...el.options].map(option => option.value).find(key => {
      const [year, month] = key.split('-').map(Number);
      const offset = (new Date(year, month-1, 1).getDay() + 6) % 7;
      return offset + new Date(year, month, 0).getDate() > 35;
    })""")
    assert six_rows, "The fixture must cover at least one six-row month"
    page.set_viewport_size({"width": 320, "height": 568})
    month_picker.select_option(six_rows)
    assert page.locator("#picker-days").evaluate("el => el.childElementCount > 35")
    assert page.locator("#date-picker .picker-actions").evaluate("""el => {
      const box = el.getBoundingClientRect();
      return box.top >= 0 && box.bottom <= innerHeight;
    }"""), ("six-row calendar actions off screen", six_rows)
    if shots:
        page.screenshot(path=shots / f"day-six-{engine}-{language}-320.png")
    month_picker.select_option(dates["today"][:7])
    page.set_viewport_size(previous_size)
    page.locator('#picker-days button[aria-current="date"]').click()
    expect(day).to_have_value(dates["today"])
    page.locator("#visit-earlier").click()
    expect(day).to_have_value(dates["previous"])
    expect(cards).to_have_count(12)
    expect(page.locator("#visit-selection-note")).to_contain_text("29")
    cards.first.locator(".thumbnail-button").click()
    expect(selection).to_contain_text("30")
    for size in [(320, 568), (568, 320), (900, 601), (1369, 810)]:
        page.set_viewport_size({"width": size[0], "height": size[1]})
        check_size(page, "selection by day")
        if shots and size[0] in (320, 1369):
            page.screenshot(path=shots / f"visits-{engine}-{language}-{size[0]}.png")
    # A gap is disabled in the calendar. An interval containing just that date must be empty.
    page.locator("#visit-shortcuts .date-pick").click()
    page.locator("#picker-month").select_option(dates["absent"][:7])
    expect(page.locator('#picker-days [data-day="' + dates["absent"] + '"]')).to_be_disabled()
    page.locator("#picker-close").click()
    day.evaluate("(el, key) => {el.value = key; el.dispatchEvent(new Event('change'))}", dates["absent"])
    expect(cards).to_have_count(0)
    expect(page.locator("#visit-selection-note")).to_contain_text("30")
    expect(page.locator("#visit-list .notice")).to_be_visible()
    page.locator("#visit-review").click()
    expect(page.locator("#visit-list .is-chosen")).to_have_count(24)
    expect(page.locator("#visit-review")).to_have_attribute("aria-pressed", "true")
    cards.first.locator(".thumbnail-button").click()
    expect(selection).to_contain_text("29")
    page.locator("#visit-review").click()
    expect(cards).to_have_count(0)
    expect(day).to_have_value(dates["absent"])
    page.locator("#visit-later").click()
    expect(day).to_have_value(dates["previous"])
    page.locator("#finish-selection").click()
    expect(page.locator("#show-photos")).to_be_enabled()
    expect(page.locator("#visit-selection-tools")).to_be_hidden()

    page.locator("#visit-shortcuts [data-period=week]").click()
    week_count = 30 + 12 * ((page.evaluate("() => (new Date().getDay()+6)%7") + 1) // 2)
    expect(page.locator("#saved-state-chips button").first).to_contain_text(str(week_count))
    page.locator("#visit-earlier").click()
    expect(period).to_have_value("pastWeek")
    monday = page.evaluate("""() => {
        const date = new Date();
        date.setDate(date.getDate() - ((date.getDay()+6)%7) - 7);
        return [date.getFullYear(), date.getMonth()+1, date.getDate()].map(x => String(x).padStart(2,'0')).join('-');
    }""")
    # Reopening the period selects the actual week even if it began in another month.
    page.locator("#visit-day-label").click()
    expect(page.locator("#picker-by-week")).to_have_attribute("aria-pressed", "true")
    chosen_week = page.locator('#picker-weeks button[aria-pressed="true"]')
    expect(chosen_week).to_have_attribute("data-week", monday)
    for width, height in [(1376, 950), (320, 568), (844, 390)]:
        page.set_viewport_size({"width": width, "height": height})
        assert page.locator("#date-picker").evaluate("el => el.scrollWidth <= el.clientWidth + 1")
        if shots and height in (950, 568):
            page.screenshot(path=shots / f"week-{engine}-{language}-{width}.png")
    page.locator("#picker-by-day").click()
    expect(page.locator("#picker-days")).to_be_visible()
    page.locator("#picker-by-week").click()
    expect(chosen_week).to_have_attribute("data-week", monday)
    chosen_week.click()
    expect(period).to_have_value("pastWeek")
    expect(cards.first).to_be_visible()
    assert cards.evaluate_all("""(cards,key) => {
        const first = new Date(key + "T00:00:00"), end = new Date(first);
        end.setDate(end.getDate()+7);
        return cards.every(card => card._c.recordedAt >= +first && card._c.recordedAt < +end);
    }""", monday)
    page.locator("#visit-later").click()
    expect(period).to_have_value("week")
    expect(page.locator("#visit-later")).to_be_disabled()
    page.set_viewport_size({"width": 1376, "height": 950})
    page.locator("#visit-shortcuts [data-period=current]").click()
    expect(period).to_have_value("current")
    expect(page.locator("#visit-month")).to_be_visible()
    expect(page.locator("#visit-month")).to_have_value(dates["today"][:7])
    page.locator("#visit-earlier").click()
    expect(period).to_have_value("month")
    expect(page.locator("#visit-month")).to_have_value(dates["priorMonth"])
    check_size(page, "past month")
    if shots:
        page.screenshot(path=shots / f"month-{engine}-{language}-1376.png")
    page.locator("#visit-later").click()
    expect(period).to_have_value("current")
    expect(page.locator("#visit-month")).to_have_value(dates["today"][:7])
    page.locator("#visit-shortcuts .date-pick").click()
    page.locator("#picker-recent").click()
    expect(page.locator("#saved-state-chips button").first).to_contain_text("210")
    page.locator("#visit-shortcuts .date-pick").click()
    page.locator("#picker-full-month").click()
    month = page.locator("#visit-month")
    expect(month).to_be_visible()
    assert month.locator("option").count() >= 13
    month.select_option(value=dates["oldest"][:7])
    page.wait_for_function("""month => [...document.querySelectorAll('#visit-list .visit-card')]
        .every(card => {
          const t = new Date(card._c.recordedAt);
          return t.getFullYear() + '-' + String(t.getMonth()+1).padStart(2, '0') === month;
        })""", arg=dates["oldest"][:7])
    page.locator("#visit-shortcuts .date-pick").click()
    page.locator("#picker-interval").click()
    start = page.locator("#visit-from")
    end = page.locator("#visit-through")
    start.fill(dates["today"])
    start.dispatch_event("change")
    end.fill(dates["previous"])
    end.dispatch_event("change")
    expect(start).to_have_value(dates["previous"])
    expect(end).to_have_value(dates["today"])
    expect(page.locator("#saved-state-chips button").first).to_contain_text("42")
    page.locator("#show-photos").click()
    expect(page.locator("#saved-state-chips")).to_be_hidden()
    large = page.locator("#visit-list .visit-grid.is-large")
    expect(large).to_have_count(1)
    expect(large.locator(".photo-card")).to_have_count(24)
    expect(page.locator("#visit-pages")).to_be_visible()
    page.locator("#visit-next").click()
    expect(large).to_have_count(2)
    expect(large.first.locator(".photo-card")).to_have_count(6)
    expect(large.last.locator(".photo-card")).to_have_count(12)
    expect(page.locator("#visit-next")).to_be_disabled()
    page.locator("#visit-previous").click()
    expect(large.locator(".photo-card")).to_have_count(24)
    page.set_viewport_size({"width": 320, "height": 568})
    check_size(page, "photo date range")
    page.locator("#visit-clear").click()
    expect(period).to_have_value("all")
    expect(pages.locator("option")).to_have_count(100)
    page.locator("#show-videos").click()
    expect(cards).to_have_count(24)
    expect(page.locator("#saved-state-chips button").first).to_contain_text("2400")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--app", type=Path, default=ROOT / "app")
    parser.add_argument("--browser", choices=BROWSERS, default="chrome")
    parser.add_argument("--shots", type=Path)
    args = parser.parse_args()
    if args.shots:
        args.shots.mkdir(exist_ok=True, parents=True)
    with sync_playwright() as runtime, browser(runtime, args.browser) as started:
        for language, appearance in [("es-AR", "calm"), ("en-US", "glass")]:
            errors, requests = [], []
            context = started.new_context(locale=language, service_workers="block", reduced_motion="reduce",
                                          viewport={"width": 390, "height": 844}, timezone_id="America/Argentina/Cordoba")
            context.route("**/*", local_copy(args.app, requests))
            context.add_init_script("""
                localStorage.setItem("pajaritos-tour", "1");
                localStorage.setItem("pajaritos-settings", JSON.stringify({theme: "auto"}));
                window.cameraRequests = 0;
                Object.defineProperty(navigator.mediaDevices, 'getUserMedia', {value: async () => {
                    window.cameraRequests++;
                    throw Error("Unexpected camera request");
                }});
            """)
            try:
                page = context.new_page()
                page.on("pageerror", lambda error: errors.append(str(error)))
                page.on("download", lambda item: errors.append("unexpected download"))
                page.goto(ORIGIN)
                page.locator("#tab-settings").click()
                page.locator("#settings-tab-appearance").click()
                page.locator("#look-" + appearance).check()
                exercise(page, language, args.shots, args.browser)
                assert page.evaluate("window.cameraRequests") == 0
                assert not requests and not errors, (requests, errors[:3])
                print(f"{args.browser} · {language} · {appearance} · 2400 visits", flush=True)
            finally:
                context.close()
    print("RESULT: PASS", flush=True)


if __name__ == "__main__":
    main()
