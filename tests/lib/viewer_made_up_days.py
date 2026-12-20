"""Three made-up days of visits for the Multivista viewer's checks, and the viewer's status answered from them as the
engine would (tools/multivista/status.py and the Go engine's additions): the day, species, camera, «Nuevas» and
favourites filters, the limit, each day's count, the summary of the period being looked at, this week's and this month's
counts with a line for each day of them, and every day's visits (/_days). The photos are the app's public example photos, or a bright
or a dark picture made here for the day's best visit, so the backdrop shows its extremes. Four made-up phones report
with example pictures too, so the viewer needs no phone and no seeded visits.
"""
import datetime
import io
import pathlib
from urllib.parse import parse_qs, unquote, urlsplit

from viewer_looks import status_only

EXAMPLES = pathlib.Path(__file__).resolve().parents[2] / "app" / "img" / "examples"
TODAY = datetime.date.today()
YESTERDAY = TODAY - datetime.timedelta(days=1)
EARLIER = TODAY - datetime.timedelta(days=3)
# the day's best photo for the contrast runs: a picture that is only light, or only dark
GROUNDS = {"bright": (250, 250, 246), "dark": (12, 14, 12)}
# name, battery, caption, seconds since its report, picture
PHONES = [("Patio", "78c", "bird - · no bird", 3, "great-kiskadee-225023154.webp"),
          ("Ventana", "15", "bird 71 % · keeps recording", 3, "chalk-browed-mockingbird-50458740.webp"),
          ("Jardín", "na", "bird - · no bird", 7300, "rufous-hornero-573966082.webp"),
          ("iPhone · e831", "62", "bird - · no bird", 3, "glittering-bellied-emerald-606161831.webp")]


def visit(day, time, species, photo, camera="Patio", favourite=False, new=False, birds=1, more=(), distance=""):
    """One visit as the engine lists it."""
    return {"f": f"{day:%Y%m%d}_{time.replace(':', '')}00_made-up.json", "nombre": species, "poster": photo,
            "ave": photo, "avemini": photo, "aves": list(more), "hora": time + ":00", "dia": day.isoformat(),
            "estado": "listo", "dur": 12, "cam": camera, "fav": favourite, "nueva": new, "birds": birds, "mb": 1,
            "fps": 30, "d": distance, "fav_bajado": 0, "cuantos": birds}


# Newest first, as the engine lists them. Today holds a session (three Hornero visits at the Patio within ten
# minutes), a visit with several photos, two birds at once, an unnamed visit and two cameras; ★ on some of every day.
HISTORY = [
    visit(TODAY, "14:50", "", "great-kiskadee-225023154.webp", "Ventana"),
    visit(TODAY, "14:20", "Cardenal", "red-crested-cardinal-445222630.webp", "Ventana", new=True, birds=2),
    visit(TODAY, "13:15", "Zorzal colorado", "rufous-bellied-thrush-12698109.webp", "iPhone · e831", new=True,
          more=["rufous-bellied-thrush-12698109.webp", "great-kiskadee-188781851.webp",
                "chalk-browed-mockingbird-50458740.webp"], distance="1,2 m"),
    visit(TODAY, "11:30", "Calandria", "chalk-browed-mockingbird-50458740.webp"),
    visit(TODAY, "10:14", "Hornero", "rufous-hornero-703057388.webp"),
    visit(TODAY, "10:09", "Hornero", "rufous-hornero-573966082.webp", favourite=True),
    visit(TODAY, "10:05", "Hornero", "rufous-hornero-172570900.webp"),
    visit(TODAY, "08:40", "Benteveo", "great-kiskadee-188781851.webp", favourite=True),
    visit(TODAY, "07:12", "Picaflor común", "glittering-bellied-emerald-606161831.webp"),
    visit(YESTERDAY, "18:05", "Naranjero", "blue-and-yellow-tanager-98228359.webp", "Ventana", favourite=True),
    visit(YESTERDAY, "16:40", "Benteveo", "great-kiskadee-225023154.webp"),
    visit(YESTERDAY, "12:00", "Hornero", "rufous-hornero-573966082.webp", "Jardín"),
    visit(YESTERDAY, "09:25", "Zorzal colorado", "rufous-bellied-thrush-12698109.webp", "iPhone · e831"),
    visit(EARLIER, "17:30", "Cardenal", "red-crested-cardinal-445222630.webp", "Ventana", favourite=True, birds=3),
    visit(EARLIER, "08:10", "Calandria", "chalk-browed-mockingbird-50458740.webp"),
]


def with_best_photo(history, ground):
    """The history with today's best visit (its first named one, the large tile) showing the bright or dark
    picture."""
    if not ground:
        return history
    first_named = next(one for one in history if one["dia"] == TODAY.isoformat() and one["nombre"])
    picture = f"made-up-{ground}.png"
    return [{**one, "ave": picture, "avemini": picture, "poster": picture} if one is first_named else one
            for one in history]


def species_of(one):
    return one["nombre"].replace(" y ", ", ").split(", ") if one["nombre"] else ["Sin identificar"]


def summary(visits):
    """The engine's summary: the visits, each species' visits, and the visits of each hour."""
    species, hours = {}, [0] * 24
    for one in visits:
        for name in species_of(one):
            species[name] = species.get(name, 0) + 1
        hours[int(one["hora"][:2])] += 1
    return {"total": len(visits), "birds": sum(one["birds"] for one in visits), "especies": species, "horas": hours}


def chosen_days(asked):
    """The first and last day a status query names: «hoy», «ayer», this week from Monday («semana»), this month
    («mes»), a date, or none for every day."""
    if asked == "semana":
        return (TODAY - datetime.timedelta(days=TODAY.weekday())).isoformat(), TODAY.isoformat()
    if asked == "mes":
        return TODAY.replace(day=1).isoformat(), TODAY.isoformat()
    day = {"hoy": TODAY.isoformat(), "ayer": YESTERDAY.isoformat()}.get(asked, asked)
    return day, day


def periods(visits):
    """This week's and this month's visits, with their first and last days, as the Go engine counts them."""
    counted = {}
    for name, asked in (("week", "semana"), ("month", "mes")):
        first, last = chosen_days(asked)
        counted[name] = {"from": first, "to": last, "visits": sum(1 for one in visits if first <= one["dia"] <= last)}
    return counted


def day_lines(visits):
    """A line for each day of a week or a month: its counts and its newest six visits with a photo."""
    lines = []
    for day in sorted({one["dia"] for one in visits}, reverse=True):
        of_day = [one for one in visits if one["dia"] == day]
        named = {name for one in of_day for name in species_of(one) if name != "Sin identificar"}
        lines.append({"day": day, "visits": len(of_day), "birds": sum(one["birds"] for one in of_day),
                      "species": len(named), "unidentified": sum(1 for one in of_day if not one["nombre"]),
                      "best": [one for one in of_day if one["ave"]][:6]})
    return lines


class MadeUpStatus:
    """Answers the viewer's /_status from the made-up history, on the engine's own answer (version, storage, page
    id); it notes the queries it answered."""

    def __init__(self, history=HISTORY):
        self.history = history
        self.asked = []

    def answer(self, state, query):
        first = lambda key, default="": query.get(key, [default])[0]
        camera, (day, last) = first("cam"), chosen_days(first("vdia"))
        favourites, unseen = first("fav", "0") == "1", first("nuevas", "0") == "1"
        limit = max(12, int(first("vmax", "60") or 60))
        everything = [one for one in self.history if not camera or one["cam"] == camera]
        if favourites:
            listed = [one for one in everything if one["fav"]]
        elif unseen:
            listed = [one for one in everything if one["nueva"]]
        else:
            listed = [one for one in everything if not day or day <= one["dia"] <= last]
        if first("vsp") and not favourites:
            listed = [one for one in listed if first("vsp") in species_of(one)]
        by_camera = {}
        for one in listed:
            by_camera[one["cam"]] = by_camera.get(one["cam"], 0) + 1
        if first("vcam") and not favourites:
            listed = [one for one in listed if one["cam"] == first("vcam")]
        days = {}
        for one in everything:
            days[one["dia"]] = days.get(one["dia"], 0) + 1
        looked_at = [one for one in everything if not day or day <= one["dia"] <= last]
        state["camaras"] = [{"cam": name, "t": caption, "hace": age, "f": "made-up-" + picture,
                             "version": state.get("actual", ""), "bateria": battery}
                            for name, battery, caption, age, picture in PHONES]
        state.update({
            "visitas": listed[:limit], "masVisitas": len(listed) > limit, "totalVisitas": len(listed),
            "totalTodas": len(everything), "porCamara": by_camera, "hoy": summary(looked_at),
            "fecha": TODAY.isoformat(), "dias": [{"dia": one, "n": n} for one, n in sorted(days.items(), reverse=True)],
            "nuevas": sum(1 for one in everything if one["nueva"]), "nuevasLista": sum(1 for one in listed if one["nueva"]),
            "unconfirmed": 0, "favs": sum(1 for one in everything if one["fav"]), "periods": periods(everything)})
        # a week or a month comes in day lines, even on its first day; the engine's own lines never pass
        state.pop("dayLines", None)
        if first("vdia") in ("semana", "mes"):
            state["dayLines"] = day_lines(listed)
        if favourites:
            state.update({"favQuality": {"hd": len(listed), "720": 0, "aparte": 0},
                          "favNuevos": sum(1 for one in listed if not one["fav_bajado"])})
        return state

    def __call__(self, route):
        try:
            response = route.fetch(headers={**route.request.headers, "accept": "application/json"})
        except Exception:
            return  # the page closed while it asked
        query = parse_qs(urlsplit(route.request.url).query, keep_blank_values=True)
        self.asked.append(query)
        route.fulfill(response=response, json=self.answer(response.json(), query))


def picture(name):
    """An example photo by its file name, or one of the made-up grounds: (content type, bytes)."""
    for ground, colour in GROUNDS.items():
        if name == f"made-up-{ground}.png":
            # Viewers using only the bundled WebP photos do not need a raster generator.
            from PIL import Image

            out = io.BytesIO()
            Image.new("RGB", (640, 480), colour).save(out, "PNG")
            return "image/png", out.getvalue()
    return "image/webp", (EXAMPLES / name).read_bytes()


def answer_picture(route):
    """A visit's photo or a phone's picture, by the name after the path's last «/» (and «made-up-» for a phone). A made-up
    visit has no video: the visit page, which reads its video's first frame as it opens, is answered 404 for it."""
    name = unquote(urlsplit(route.request.url).path.rsplit("/", 1)[1])
    name = name if name.startswith("made-up-") and name.endswith(".png") else name.removeprefix("made-up-")
    if not name.endswith(".png") and not (EXAMPLES / name).is_file():
        route.fulfill(status=404, body="no")
        return
    content_type, body = picture(name)
    route.fulfill(content_type=content_type, body=body)


def answer_days(route, history=HISTORY):
    """/_days: every made-up day with visits, newest first, for the calendar."""
    days = {}
    for one in history:
        days[one["dia"]] = days.get(one["dia"], 0) + 1
    route.fulfill(json={"today": TODAY.isoformat(),
                        "days": [{"day": day, "visits": n} for day, n in sorted(days.items(), reverse=True)]})


def route_made_up_days(page, status):
    """The page's status, its calendar's days and the pictures answered from the made-up days; a visit marked as seen
    is answered too, and a visit's /_where as an engine's for a visit with no video (the visit page asks for it as it
    opens)."""
    status_only(page)
    page.route("**/_status?*", status)
    page.route("**/_days?*", lambda route: answer_days(route, status.history))
    page.route("**/_where?*", lambda route: route.fulfill(json={"trackMissing": "noVideo"}))
    page.route("**/_videos/*", answer_picture)
    page.route("**/_shots/made-up-*", answer_picture)
    page.route("**/_seen?*", lambda route: route.fulfill(status=200, body=""))
