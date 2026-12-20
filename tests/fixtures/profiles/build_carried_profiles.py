"""Builds the carried profiles: one browser profile that lived through app v92, v97, v103, v104, v105 and v106,
each of those versions serving its own page and writing its own visits, with a copy kept after each version.

    build_carried_profiles.py export --repo <repository> --to <folder>     where the repository is
    build_carried_profiles.py build --versions <folder> --out <folder> --clip <file> [--overlay <folder>]
                                    [--port N]                             on the test computer

--clip     the camera's picture: a .y4m clip of a feeder, some seconds of empty yard and then a bird
--overlay  a folder with the files the old versions lack in git (models), served for all of them. v106 looks
           for its second finder there (the file buscadores.json names for "afinado")

Rules: no record is written by this script. Every stored visit, change, setting and flag is written by the old
       version's own page while a scripted person uses it: this script taps, drags and waits, and the stand-in
       home server answers. The old versions are served from copies taken out of git, never from the tree.
       A session's clock runs in the past (v92 twelve days before the build, v106 on the day of the build), so
       the visits have the ages the app's rules look at when the profile is opened later.
       In the last sitting with visits the person chooses every setting away from the default of its control, so
       a candidate that does not restore one shows it.
"""
import argparse
import json
import pathlib
import shutil
import subprocess
import sys
import time

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[2] / "lib"))
from profile_browser import open_profile  # noqa: E402
from recording_home_server import BLANK_PAGE_PATH, VISIT_UPLOAD_PATH, RecordingHomeServer  # noqa: E402
from stored_visits import (CHANGE_PREFIX, COMMAND_BUILT_IN_FINDER, COMMAND_FORGET, COMMAND_UPDATE,  # noqa: E402
                               COMMANDS_DONE_KEY, DOWNLOADED, KEY_VALUE_STORE, NOT_A_BIRD_MARKS_FIELD, NOT_SAVED,
                               PERSON_MARK_KIND, PERSON_MARKS_FIELD, RESUME_KEY, SAVE_STATE_FIELD, SAVED_TO_FOLDER,
                               SAVED_TO_GALLERY, SETTINGS_KEY, SHARED, CONFIRMATION_FIELD, UNCONFIRMED_FIELD,
                               VISITS_STORE, WAITING_TO_BE_SAVED, save_states, visit_fields)

# The app versions of the family's phones whose stored visits must stay readable, and their commits.
VERSIONS = {"v92": "89afa25", "v97": "e5dc143", "v103": "701e52b", "v104": "c73550f", "v105": "eddc9e0",
            "v106": "e439078"}
DAY_MS = 86400 * 1000
HOUR_MS = 3600 * 1000
# The settings chosen in the last sitting with visits, each away from the default of its control in v106's page.
# "Full screen" is on by default on Android, the device of the sittings. The finder is downloaded through its
# button and the language chosen with its flag (FINDER, LANGUAGE); "wait before watching" is 0 since v92.
CHOSEN_SETTINGS = {
    "sens": "40", "post": "6", "max": "60", "conf": "60", "modeloEsp": "aiy", "tema": "claro",
    "arg": False, "especie": False, "debug": False, "auto": False, "mascotas": False, "completa": False,
    "lenta": True, "conDatos": True, "soloZona": False, "nitida": True, "revisarFin": True}
FINDER, LANGUAGE = "liviano", "en"
# A control set the way a tap or a drag sets it: it takes the value and the page hears it change. It works for
# the rows a page hides on a computer whose camera cannot film in 4K or at 60 frames a second.
SET_CONTROL_SCRIPT = """([id, value]) => {
  const control = document.getElementById(id);
  if (control.type === 'checkbox') { if (control.checked !== value) control.click(); return; }
  control.value = value;
  control.dispatchEvent(new Event('input', {bubbles: true}));
  control.dispatchEvent(new Event('change', {bubbles: true}));
}"""
# A profile belongs to one address; the port is far from the ones the test runs and the home server use.
DEFAULT_PORT = 8650
# The bird clip starts with this many seconds of empty yard.
EMPTY_YARD_SECONDS = 8
VISIT_TIMEOUT_SECONDS = 120
WATCH_START_SECONDS = 120
# Chrome writes localStorage to disk a few seconds after the page wrote it.
STORAGE_FLUSH_SECONDS = 6


class ScriptedPerson:
    """A person using a page of an old version, by the ids those versions gave their controls."""

    def __init__(self, session, server):
        self.session = session
        self.page = session.page
        self.server = server

    def open_app(self):
        self.page.goto(self.server.url + "?diag", wait_until="load")
        self.session.wait(2)
        for button in ("#tSaltar", "#novOk", "#instalarX"):
            if self.page.locator(button).is_visible():
                self.page.click(button)
                self.session.wait(0.5)

    def open_tab(self, name):
        self.page.click(f"#ir-{name}")
        self.session.wait(0.6)

    def clock_ms(self):
        return self.page.evaluate("Date.now()")

    def save_states(self):
        return save_states(self.page)

    def stored_json(self, key):
        return json.loads(self.page.evaluate("key => localStorage.getItem(key)", key) or "{}")

    def start_without_delay(self):
        """The default is to wait ten seconds before watching, for the person to step away."""
        self.open_tab("ajustes")
        self.page.click("details:has(#ini) > summary")
        self.page.fill("#ini", "0")
        self.session.wait(0.3)

    def pick_folder(self):
        self.open_tab("ajustes")
        self.page.click("#carpeta")
        self.session.wait_until(lambda: "Cambiar" in self.page.inner_text("#carpeta"), 10, "the folder is chosen")

    def turn_logo_off(self):
        """With the logo on, v92 and v97 copy a video through a canvas before the share sheet opens."""
        self.open_tab("ajustes")
        self.page.uncheck("#marca")
        self.session.wait(0.3)

    def mark_zone(self):
        self.open_tab("vigilar")
        self.page.click("#zona")
        self.session.wait(3)
        box = self.page.locator("#vista").bounding_box()
        left, top = box["x"] + box["width"] * 0.04, box["y"] + box["height"] * 0.35
        right, bottom = box["x"] + box["width"] * 0.96, box["y"] + box["height"] * 0.95
        self.page.mouse.move(left, top)
        self.page.mouse.down()
        self.page.mouse.move((left + right) / 2, (top + bottom) / 2, steps=5)
        self.page.mouse.move(right, bottom, steps=5)
        self.page.mouse.up()
        self.session.wait_until(lambda: any((self.stored_json(SETTINGS_KEY).get("zonas") or {}).values()), 10,
                                "the zone is stored")

    def start_watching(self):
        """The watch has started when its button says something else: the finder is loaded first."""
        self.open_tab("vigilar")
        idle_text = self.page.inner_text("#go")
        self.page.click("#go")
        self.session.wait_until(lambda: self.page.inner_text("#go") != idle_text, WATCH_START_SECONDS,
                                "the watch started")

    def record_visits(self):
        """Watches until a visit is stored, then stops. Returns the ids of the new visits, oldest first: the
        bird's eight seconds can come out as two visits, and stopping stores one that was being recorded."""
        before = set(self.save_states())
        self.start_watching()
        self.session.wait_until(lambda: set(self.save_states()) - before, VISIT_TIMEOUT_SECONDS, "a visit is stored")
        self.page.click("#go")
        self._wait_for_steady_visits()
        new = sorted(set(self.save_states()) - before, key=int)
        self._wait_for_uploads(new)
        return new

    def _wait_for_steady_visits(self):
        seen, steady_since = None, time.monotonic()
        while time.monotonic() - steady_since < 4:
            now = self.save_states()
            if now != seen:
                seen, steady_since = now, time.monotonic()
            self.session.wait(0.5)

    def _wait_for_uploads(self, visit_ids):
        def all_sent():
            sent = {request["query"].get("id") for request in self.server.requests_since(path=VISIT_UPLOAD_PATH)}
            return set(visit_ids) <= sent
        self.session.wait_until(all_sent, 60, "the new visits were sent to the home server")
        self.session.wait(2)

    def wait_for_save_state(self, visit_ids, state):
        self.session.wait_until(lambda: all(self.save_states().get(visit) == state for visit in visit_ids), 30,
                                f"visits {visit_ids} are \"{state}\"")

    def save_pending_visits(self, visit_ids):
        """The one button of the visits tab that saves every visit not saved yet. A tap before the stored
        videos were checked takes fewer of them, so the button is tapped until all have gone."""
        self.open_tab("visitas")
        for _ in range(4):
            self.session.wait_until(lambda: "Guardar" in self.page.inner_text("#pendientes"), 30, "the save button")
            self.page.click("#pendientes")
            self.session.wait(5)
            if all(self.save_states().get(visit) == SAVED_TO_GALLERY for visit in visit_ids):
                return
        raise TimeoutError(f"visits {visit_ids} were not saved to the gallery")

    def save_from_dialog(self, visit_id):
        """Opens one visit and taps its save button: a share sheet where there is one, a download otherwise."""
        self.open_tab("visitas")
        newest_first = sorted(self.save_states(), key=int, reverse=True)
        card = self.page.locator("#lista .clip").nth(newest_first.index(visit_id))
        card.locator(".acc button").first.click()
        self.session.wait_until(lambda: self.page.locator("#bajar").is_enabled(), 30, "the visit's video is ready")
        self.page.click("#bajar")

    def close_dialog(self):
        self.page.click("#cerrar")
        self.session.wait(0.5)

    def give_command(self, word):
        """The home server keeps a command with the time it was given; a page runs it once."""
        given_at = self.clock_ms()
        commands = {**self.server.instructions["ordenes"], word: given_at}
        self.server.instructions = {**self.server.instructions, "ordenes": commands}
        return given_at

    def wait_for_command(self, word, given_at):
        self.session.wait_until(lambda: self.stored_json(COMMANDS_DONE_KEY).get(word) == given_at, 40,
                                f"the command \"{word}\" is done")

    def choose_settings(self):
        """Every setting away from its default: the controls, the finder (downloaded first) and the language,
        which is chosen last because the steps of this script read some Spanish words of the page."""
        self.open_tab("ajustes")
        for name, value in CHOSEN_SETTINGS.items():
            if name == "conDatos":
                # turning it on asks for a confirmation
                self.page.once("dialog", lambda dialog: dialog.accept())
            self.page.evaluate(SET_CONTROL_SCRIPT, [name, value])
            self.session.wait(0.3)
        self.page.click(f'.opBusc[data-id="{FINDER}"] [data-acc="bajar"]')
        self.session.wait_until(lambda: self.stored_json(SETTINGS_KEY).get("buscador") == FINDER, 120,
                                f"the finder \"{FINDER}\" is downloaded and chosen")
        self.page.click(f'#tarjetaIdioma [data-idioma="{LANGUAGE}"]')
        wanted = {**CHOSEN_SETTINGS, "buscador": FINDER, "idioma": LANGUAGE, "ini": "0"}
        self.session.wait_until(
            lambda: all(self.stored_json(SETTINGS_KEY).get(name) == value for name, value in wanted.items()), 20,
            "every chosen setting is stored")

    def wait_until_folded(self, visit_id):
        """From v106 on a visit the home server marks as not a bird is kept, folded as unconfirmed."""
        self.session.wait_until(
            lambda: visit_fields(self.page, [UNCONFIRMED_FIELD]).get(visit_id, {}).get(UNCONFIRMED_FIELD) is True,
            40, f"visit {visit_id} is folded as unconfirmed")

    def wait_until_decided(self, visit_ids):
        """{visit id: folded as unconfirmed}, once v106's second look at each visit is over: the page decides
        by the second finder's score, which this script does not choose."""
        def decided():
            fields = visit_fields(self.page, [UNCONFIRMED_FIELD, CONFIRMATION_FIELD])
            looking = [visit for visit in visit_ids if isinstance(fields[visit][CONFIRMATION_FIELD], dict)
                       and fields[visit][CONFIRMATION_FIELD].get("pending")]
            return None if looking else {visit: fields[visit][UNCONFIRMED_FIELD] is True for visit in visit_ids}
        return self.session.wait_until(decided, 90, f"v106 has decided on visits {visit_ids}")

    def give_marks(self, marks):
        self.server.instructions = {**self.server.instructions, "cajas": list(marks)}

        def all_stored():
            settings = self.stored_json(SETTINGS_KEY)
            stored = [mark.get("id") for field in (PERSON_MARKS_FIELD, NOT_A_BIRD_MARKS_FIELD)
                      for marks_of_orientation in (settings.get(field) or {}).values() for mark in marks_of_orientation]
            return all(mark["id"] in stored for mark in marks)
        self.session.wait_until(all_stored, 40, "the marks are stored")


class Build:
    """The whole chain: the sessions in order, one working profile, a copy after each version."""

    def __init__(self, versions_dir, out_dir, bird_camera, overlay_dir, port):
        self.versions_dir = pathlib.Path(versions_dir)
        self.out = pathlib.Path(out_dir)
        self.bird_camera = pathlib.Path(bird_camera)
        self.overlay_dir = overlay_dir
        self.work = self.out / "work"
        self.profile = self.work / "profile"
        self.port = port
        self.anchor_ms = int(time.time() * 1000)
        self.empty_camera = self.out / "camera" / "empty_yard.mjpeg"
        self.instructions = {"cajas": [], "sinGuardia": 0, "ordenes": {}}
        self.received_visit_ids = []
        self.refused_visit_ids = set()
        self.visits = {}
        self.marks = []

    def run(self, playwright):
        shutil.rmtree(self.out, ignore_errors=True)
        self.work.mkdir(parents=True)
        self._make_empty_camera()
        self.playwright = playwright
        self._session("v92", -12 * DAY_MS, self._v92_with_a_folder, has_folder_picker=True)
        self._session("v92", -12 * DAY_MS + 3 * HOUR_MS, self._v92_with_a_share_sheet, has_share_sheet=True)
        self._keep_copy("after-v92", ["v92"])
        self._session("v97", -8 * DAY_MS, self._v97, has_share_sheet=True)
        self._keep_copy("after-v97", ["v92", "v97"])
        self._session("v103", -4 * DAY_MS, self._v103)
        self._keep_copy("after-v103", ["v92", "v97", "v103"])
        self._session("v104", -3 * DAY_MS, self._v104, has_share_sheet=True)
        self._keep_copy("after-v104", ["v92", "v97", "v103", "v104"])
        self._session("v105", -6 * HOUR_MS, self._v105, has_share_sheet=True)
        self._keep_copy("after-v105", ["v92", "v97", "v103", "v104", "v105"])
        self._session("v106", 0, self._v106, has_share_sheet=True)
        self._session("v106", HOUR_MS, self._v106_stopped_in_an_update, has_share_sheet=True, camera=self.empty_camera)
        self._keep_copy("after-v106", ["v92", "v97", "v103", "v104", "v105", "v106"])
        shutil.rmtree(self.work)

    def _make_empty_camera(self):
        self.empty_camera.parent.mkdir(parents=True)
        subprocess.run(["ffmpeg", "-nostdin", "-v", "error", "-y", "-i", str(self.bird_camera), "-t",
                        str(EMPTY_YARD_SECONDS), "-q:v", "3", "-f", "mjpeg", str(self.empty_camera)], check=True)

    def _session(self, version, clock_offset_ms, steps, camera=None, **environment):
        print(f"== {version}: {steps.__name__.strip('_').replace('_', ' ')}", flush=True)
        server = RecordingHomeServer(self.versions_dir / version / "app", self.port, self.overlay_dir)
        server.instructions = self.instructions
        server.received_visit_ids = self.received_visit_ids
        server.refused_visit_ids = self.refused_visit_ids
        with server:
            session = open_profile(self.playwright, self.profile, clock_ms=self.anchor_ms + clock_offset_ms,
                                   camera_file=camera or self.bird_camera,
                                   downloads_dir=self.work / "downloads", **environment)
            try:
                person = ScriptedPerson(session, server)
                person.open_app()
                steps(person, version)
                session.wait(STORAGE_FLUSH_SECONDS)
            finally:
                session.close()
            self.instructions = server.instructions
        if session.page_errors:
            raise RuntimeError(f"the {version} page threw: {session.page_errors}")

    def _note(self, version, visit_ids, save_state, unconfirmed=False):
        for visit in visit_ids:
            self.visits[visit] = {"version": version, "save_state": save_state,
                                  **({"unconfirmed": True} if unconfirmed else {})}
            print(f"   visit {visit}: {save_state}{', folded as unconfirmed' if unconfirmed else ''}", flush=True)

    def _v92_with_a_folder(self, person, version):
        person.start_without_delay()
        person.pick_folder()
        person.mark_zone()
        saved = person.record_visits() + person.record_visits()
        person.wait_for_save_state(saved, SAVED_TO_FOLDER)
        self._note(version, saved, SAVED_TO_FOLDER)
        person.wait_for_command(COMMAND_FORGET, person.give_command(COMMAND_FORGET))

    def _v92_with_a_share_sheet(self, person, version):
        person.turn_logo_off()
        saved = person.record_visits()
        person.save_pending_visits(saved)
        self._note(version, saved, SAVED_TO_GALLERY)
        shared = person.record_visits()
        person.save_from_dialog(shared[0])
        person.wait_for_save_state(shared[:1], SHARED)
        person.close_dialog()
        self._note(version, shared[:1], SHARED)
        self._note(version, shared[1:] + person.record_visits(), NOT_SAVED)

    def _v97(self, person, version):
        pending = [visit for visit, state in person.save_states().items() if state in WAITING_TO_BE_SAVED]
        person.save_pending_visits(pending)
        self._note("v92", pending, SAVED_TO_GALLERY)
        shared = person.record_visits()
        person.save_from_dialog(shared[0])
        person.wait_for_save_state(shared[:1], SHARED)
        person.close_dialog()
        self._note(version, shared[:1], SHARED)
        self._note(version, shared[1:] + person.record_visits(), NOT_SAVED)
        self.marks.append({"x": 0.62, "y": 0.1, "w": 0.2, "h": 0.5, "pos": "h", "tipo": PERSON_MARK_KIND,
                           "id": f"g{person.clock_ms()}0"})
        person.give_marks(self.marks)
        person.wait_for_command(COMMAND_BUILT_IN_FINDER, person.give_command(COMMAND_BUILT_IN_FINDER))

    def _v103(self, person, version):
        downloaded = person.record_visits()
        person.save_from_dialog(downloaded[0])
        person.wait_for_save_state(downloaded[:1], DOWNLOADED)
        person.close_dialog()
        self._note(version, downloaded[:1], DOWNLOADED)
        self._note(version, downloaded[1:], NOT_SAVED)
        person.server.refuses_uploads = True
        never_sent = person.record_visits()
        self.refused_visit_ids.update(never_sent)
        person.server.refuses_uploads = False
        self._note(version, never_sent, NOT_SAVED)
        not_a_bird = person.record_visits()
        self._note(version, not_a_bird[1:], NOT_SAVED)
        self.marks.append({"x": 0.05, "y": 0.6, "w": 0.12, "h": 0.1, "pos": "h", "id": not_a_bird[0]})
        person.give_marks(self.marks)
        person.session.wait_until(lambda: not_a_bird[0] not in person.save_states(), 20,
                                  "the visit marked as not a bird is deleted")

    def _v104(self, person, version):
        shared = person.record_visits()
        person.save_from_dialog(shared[0])
        person.wait_for_save_state(shared[:1], SHARED)
        person.close_dialog()
        self._note(version, shared[:1], SHARED)
        self._note(version, shared[1:] + person.record_visits(), NOT_SAVED)
        self.marks.append({"x": 0.4, "y": 0.2, "w": 0.1, "h": 0.1, "pos": "h", "id": f"n{person.clock_ms()}"})
        person.give_marks(self.marks)

    def _v105(self, person, version):
        shared = person.record_visits()
        person.save_from_dialog(shared[0])
        person.wait_for_save_state(shared[:1], SHARED)
        person.close_dialog()
        self._note(version, shared[:1], SHARED)
        self._note(version, shared[1:] + person.record_visits(), NOT_SAVED)

    def _v106(self, person, version):
        """v106 confirms each new visit, by a usual visitor's name or by its second finder, and writes how; the
        home server marks one visit as not a bird, and v106 keeps it, folded as unconfirmed. Then the person
        chooses every setting away from its default."""
        visits = person.record_visits() + person.record_visits()
        self.marks.append({"x": 0.3, "y": 0.6, "w": 0.12, "h": 0.1, "pos": "h", "id": visits[0]})
        person.give_marks(self.marks)
        person.wait_until_folded(visits[0])
        for visit, folded in person.wait_until_decided(visits).items():
            self._note(version, [visit], NOT_SAVED, unconfirmed=folded)
        person.choose_settings()

    def _v106_stopped_in_an_update(self, person, version):
        """The update command arrives while the page watches: the page notes that the watch must resume and
        reloads. The reload never ends and the browser is closed, so the note stays in the profile."""
        person.start_watching()
        person.server.holds_page.set()
        person.wait_for_command(COMMAND_UPDATE, person.give_command(COMMAND_UPDATE))
        person.session.wait_until(lambda: person.page.evaluate("key => localStorage.getItem(key)", RESUME_KEY), 10,
                                  "the pending resume is noted")

    def _keep_copy(self, name, versions):
        """A copy of the profile as it is now, with what it holds read from a blank page and what the home
        server will answer when the copy is opened."""
        stored_state = self._read_stored_state()
        target = self.out / name
        shutil.copytree(self.profile, target / "profile", symlinks=True)
        stores = stored_state["database"]["stores"]
        visits = {visit: facts for visit, facts in self.visits.items() if visit in stores[VISITS_STORE]}
        for visit, record in stores[VISITS_STORE].items():
            change = stores[KEY_VALUE_STORE].get(CHANGE_PREFIX + visit, {})
            stored = str(change.get(SAVE_STATE_FIELD, record[SAVE_STATE_FIELD])).lower()
            folded = change.get(UNCONFIRMED_FIELD, record.get(UNCONFIRMED_FIELD)) is True
            meant = visits.get(visit, {})
            if meant.get("save_state") != stored or meant.get("unconfirmed", False) != folded:
                raise RuntimeError(f"visit {visit} is stored as \"{stored}\"{', folded' if folded else ''}, the "
                                   f"session meant {meant}")
        manifest = {
            "name": name,
            "versions": versions,
            "address": f"http://127.0.0.1:{self.port}/",
            "port": self.port,
            "built_at_ms": self.anchor_ms,
            "open_at_ms": self._noon_of_the_next_day_ms(),
            "empty_camera": str(self.empty_camera.relative_to(self.out)),
            "visits": dict(sorted(visits.items(), key=lambda item: int(item[0]))),
            "never_sent_visit_ids": sorted(self.refused_visit_ids & set(visits)),
            "home_server": self._home_server_answers(sorted(visits, key=int)),
            "stored_state": stored_state,
        }
        (target / "manifest.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=1), encoding="utf-8")
        print(f"-- kept {name}: {len(visits)} visits", flush=True)

    def _read_stored_state(self):
        with RecordingHomeServer(self.versions_dir / "v104" / "app", self.port) as server:
            session = open_profile(self.playwright, self.profile, clock_ms=self.anchor_ms,
                                   camera_file=self.empty_camera, downloads_dir=self.work / "downloads")
            try:
                session.page.goto(server.url.rstrip("/") + BLANK_PAGE_PATH)
                return session.stored_state()
            finally:
                session.close()

    def _noon_of_the_next_day_ms(self):
        """The time a check opens the profile at: the visits of the build's day are under two days old, the
        others older, and no midnight passes while the check runs."""
        built = time.localtime(self.anchor_ms / 1000)
        noon = time.mktime((built.tm_year, built.tm_mon, built.tm_mday + 1, 12, 0, 0, 0, 0, -1))
        return int(noon * 1000)

    def _home_server_answers(self, visit_ids):
        """What the stand-in answers when a check opens this copy. The first question about the stored visits
        gets a server that trimmed one old visit and wants it back, deleted another, never got the newest
        one and lacks the photo of the one before it; the second gets a server that wants every visit."""
        wanted, deleted_there = visit_ids[1], visit_ids[2]
        missing, without_photo = visit_ids[-1], visit_ids[-2]
        absent = {wanted, deleted_there, missing} | self.refused_visit_ids
        listed = [visit for visit in visit_ids if visit not in absent]
        nothing = {"ids": [], "quiero": [], "horas": [], "horasSinId": [], "sinFoto": [], "nfotos": {}}
        some = {**nothing, "ids": listed, "quiero": [wanted], "sinFoto": [without_photo]}
        every = {**nothing, "quiero": list(visit_ids)}
        # The newest mark is no longer listed: a mark the server dropped stays on the phone.
        instructions = {**self.instructions, "cajas": self.marks[:-1] if len(self.marks) > 1 else list(self.marks)}
        return {"instructions": instructions, "stored_visits": {"some_missing": some, "all_wanted": every}}


def export_versions(repository, target):
    """Takes each version's app out of git into `target/<version>/app`."""
    for version, commit in VERSIONS.items():
        folder = pathlib.Path(target) / version
        folder.mkdir(parents=True, exist_ok=True)
        archive = subprocess.run(["git", "-C", str(repository), "archive", commit, "app"], check=True,
                                 capture_output=True)
        subprocess.run(["tar", "-x", "-C", str(folder)], input=archive.stdout, check=True)
        print(f"{version} ({commit}) -> {folder / 'app'}")


def main():
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    commands = parser.add_subparsers(dest="command", required=True)
    export = commands.add_parser("export", help="take the old versions out of git")
    export.add_argument("--repo", required=True)
    export.add_argument("--to", required=True)
    build = commands.add_parser("build", help="write the profiles (on the test computer)")
    build.add_argument("--versions", required=True, help="the folder `export` wrote")
    build.add_argument("--out", required=True, help="where the profiles go; emptied first")
    build.add_argument("--clip", required=True, help="the camera's picture, a .y4m clip with a bird in it")
    build.add_argument("--overlay", help="a folder with the files the old versions lack in git")
    build.add_argument("--port", type=int, default=DEFAULT_PORT)
    arguments = parser.parse_args()
    if arguments.command == "export":
        return export_versions(arguments.repo, arguments.to)
    if not pathlib.Path(arguments.clip).is_file():
        parser.error(f"no such clip: {arguments.clip}")
    from playwright.sync_api import sync_playwright
    with sync_playwright() as playwright:
        Build(arguments.versions, arguments.out, arguments.clip, arguments.overlay, arguments.port).run(playwright)


if __name__ == "__main__":
    main()
