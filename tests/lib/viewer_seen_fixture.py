"""Mutable synthetic visits and deferred seen replies; no engine or private media."""
import datetime
from urllib.parse import parse_qs, urlsplit

from viewer_keyboard_check import ORIGIN, SyntheticViewer, TODAY
from viewer_made_up_days import MadeUpStatus, chosen_days, summary, visit


class SeenStatus(MadeUpStatus):
    """Intersect confirmation, dates, species and camera exactly before pagination."""

    def __init__(self):
        history = []
        for index in range(61):
            time = f"{14 - index // 60:02}:{59 - index % 60:02}"
            history.append(visit(TODAY, time, "Hornero", "made-up-dark.png", new=True))
        history.append(visit(TODAY - datetime.timedelta(days=1), "14:00", "Hornero", "made-up-dark.png", new=True))
        for index in range(5):
            history.append(visit(TODAY, f"12:{index:02}", "Hornero", "made-up-dark.png", "Ventana", new=True))
        for index in range(4):
            history.append(visit(TODAY, f"11:{index:02}", "Hornero", "made-up-dark.png", "Patio" if index < 3 else "Ventana"))
        for index in range(2):
            history.append(visit(TODAY, f"10:{index:02}", "", "made-up-dark.png", new=True))
        for row in history:
            row["f"] = row["f"].removesuffix(".json") + ".mp4"
        history.sort(key=lambda row: (row["dia"], row["hora"]), reverse=True)
        super().__init__(history)

    def selected(self, query, dates=True):
        first = lambda key, default="": query.get(key, [default])[0]
        confirmed = first("unconfirmed", "0") != "1"
        rows = [row for row in self.history if bool(row["nombre"]) == confirmed]
        for key in ("cam", "vcam"):
            if first(key):
                rows = [row for row in rows if row["cam"] == first(key)]
        if first("vsp"):
            rows = [row for row in rows if row["nombre"] == first("vsp")]
        if dates:
            start, end = chosen_days(first("vdia"))
            rows = [row for row in rows if not start or start <= row["dia"] <= end]
        return rows

    def answer(self, state, query):
        self.asked.append(query)
        original = self.history
        confirmed = query.get("unconfirmed", ["0"])[0] != "1"
        self.history = [row for row in original if bool(row["nombre"]) == confirmed]
        try:
            answer = super().answer(state, query)
        finally:
            self.history = original
        base = self.selected(query)
        listed = [row for row in base if row["nueva"]] if query.get("nuevas", ["0"])[0] == "1" else base
        limit = max(12, int(query.get("vmax", ["60"])[0] or 60))
        answer.update({"visitas": listed[:limit], "totalVisitas": len(listed), "masVisitas": len(listed) > limit,
                       "nuevasLista": sum(bool(row["nueva"]) for row in listed), "hoy": summary(base)})
        all_days = self.selected(query, dates=False)
        answer["dias"] = [{"dia": day, "n": sum(row["dia"] == day for row in all_days),
                           "nuevas": sum(row["dia"] == day and row["nueva"] for row in all_days)}
                          for day in sorted({row["dia"] for row in all_days}, reverse=True)]
        answer["unconfirmed"] = sum(not row["nombre"] for row in original)
        return answer


class SeenViewer(SyntheticViewer):
    """Retain only synthetic seen POST routes until the check releases their reply."""

    def __init__(self):
        super().__init__()
        self.status = SeenStatus()
        self.pending = []
        self.seen = []
        self.requests = []

    def release(self, success):
        route, file = self.pending.pop(0)
        if success:
            next(row for row in self.status.history if row["f"] == file)["nueva"] = False
        route.fulfill(status=200 if success else 503, json={"ok": success})

    def route(self, route):
        request, address = route.request, urlsplit(route.request.url)
        self.requests.append((request.method, address.path))
        if address.netloc != urlsplit(ORIGIN).netloc:
            return super().route(route)
        if request.method == "POST" and address.path == "/_seen":
            file = parse_qs(address.query)["f"][0]
            self.seen.append(file)
            self.pending.append((route, file))
        elif request.method == "GET" and address.path == "/_days":
            rows = self.status.selected(parse_qs(address.query, keep_blank_values=True), dates=False)
            route.fulfill(json={"today": TODAY.isoformat(), "days": [
                {"day": day, "visits": sum(row["dia"] == day for row in rows),
                 "new": sum(row["dia"] == day and row["nueva"] for row in rows)}
                for day in sorted({row["dia"] for row in rows}, reverse=True)]})
        elif request.method == "GET" and address.path.startswith("/_videos/") and not address.path.endswith(".png"):
            route.fulfill(status=404, body="Synthetic visit has no video")
        else:
            super().route(route)


def snapshot(page):
    return page.evaluate("""() => ({new:Number(newVisitsCount),total:totalVisits,archive:allVisitsCount,
      show:{...visitShowCounts},cameras:{...visitsByCamera},days:structuredClone(daysWithVisits),
      calendar:[...calendarUnseen],limit:visitLimit,scroll:scrollY,maximumScroll:Math.max(0,document.scrollingElement.scrollHeight-innerHeight),
      badge:document.getElementById('newVisitsBadge').textContent,expectedBadge:innerWidth < 760 ? groupedNumber(newVisitsCount) : text('archive.unseen', counted(newVisitsCount)),
      focused:document.activeElement?.dataset.focus,
      files:[...document.querySelectorAll('#visits .visit-tile-poster')].map(openerVisit),
      listed:listedVisits.map(row=>row.f),filters:[visitDay,visitCamera,onlyNewVisits,onlyUnconfirmed],
      address:location.hash})""")



def counts(after, before, delta):
    assert after["new"] == before["new"] + delta, (before, after)
    assert after["badge"] == after["expectedBadge"], after
    assert after["show"]["new"] == before["show"]["new"] + delta, (before, after)
    assert after["show"]["all"] == before["show"]["all"] and after["archive"] == before["archive"], (before, after)
    assert after["cameras"].get("Ventana") == before["cameras"].get("Ventana"), (before, after)
    assert after["cameras"].get("Patio") == before["cameras"].get("Patio") + delta, (before, after)
    assert [(row["dia"], row["n"]) for row in after["days"]] == [(row["dia"], row["n"]) for row in before["days"]], (before, after)



def mobile_return(page, fixture, open_pending, back, poll):
    """Repeat the same middle-list transition after resizing the existing context to a phone."""
    page.set_viewport_size({"width": 400, "height": 844})
    page.mouse.wheel(0, -120)
    file = page.evaluate("listedVisits[20].f")
    before, pending = open_pending(page, fixture, file)
    counts(pending, before, -1)
    returned = back(page, file, before)
    counts(returned, before, -1)
    fixture.release(True)
    poll(page, fixture)
    acknowledged = snapshot(page)
    counts(acknowledged, before, -1)
    assert file not in acknowledged["files"], acknowledged
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth"), "Phone page overflows horizontally"
    return {"before": before, "pending": pending, "returned": returned, "acknowledged": acknowledged}


def assert_return_scroll(after, before, terminal=False):
    """Middle returns stay exact; removing the final row cannot exceed the document's new scroll limit."""
    expected = min(before["scroll"], after["maximumScroll"]) if terminal else before["scroll"]
    assert abs(after["scroll"] - expected) <= 2, (before["scroll"], after["scroll"], after["maximumScroll"])
    if terminal:
        after["scrollBound"] = {"requested": before["scroll"], "maximum": after["maximumScroll"], "expected": expected}
