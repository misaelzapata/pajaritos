"""Update harness regressions without a browser, a server, or the Playwright package.

The phone uses a supplied page and the rows use a supplied phone. Only Playwright's exception type is replaced.
The planted cases keep old-cache assertions strict and model activation finishing before a harness call returns.
A supplied page's waits move the phone's clock, and deliver the load event of a reload that destroyed a script's
context: the browser reports that event after the script's error, and may record the reload's answer before it.
"""
import pathlib
import dataclasses
import sys
import tempfile
import types
from unittest.mock import patch

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1] / 'lib'))
# Only the exception type is needed; the probe below supplies a page instead of a browser.
package = types.ModuleType('playwright')
api = types.ModuleType('playwright.sync_api')
api.Error = type('BrowserError', (Exception,), {})
sys.modules['playwright'] = package
sys.modules['playwright.sync_api'] = api
import release_phone
from release_phone import Phone, Worker
from release_marks import compared_with_today, mixes
from releases import Release, digest, page_paths
import update_rows
import update_page_rows
from update_page_rows import NotApplicable, a_tap_on_start_while_the_install_completes

class Clock:
    """The phone's clock: it moves only while a supplied page waits."""
    now = 0.0
    @classmethod
    def monotonic(cls): return cls.now


class Reload:
    """A reload that destroys a script's context once the script has started. Its answer is recorded while the phone
    waits after the error, or before the script began (`answer_first`); its load event fires while the phone waits.
    With `loads` False no document ever loads."""
    def __init__(self, phone, loads=True, answer_first=False):
        self.phone, self.loads, self.answer_waits, self.pending = phone, loads, not answer_first, False
        if loads and answer_first:
            phone._page_digests.append(new_release.digests['index.html'])
    def start(self):
        self.pending = self.loads
    def wait_for_timeout(self, milliseconds):
        Clock.now += milliseconds / 1000
        if self.pending:
            self.pending = False
            if self.answer_waits:
                self.phone._page_digests.append(new_release.digests['index.html'])
            self.phone._count_document(None)


def new_phone(page_digests):
    phone = object.__new__(Phone)
    phone._page_digests, phone._documents = list(page_digests), 1
    return phone


def answer_for(page, body):
    request = types.SimpleNamespace(is_navigation_request=lambda: True, frame=page.main_frame)
    return types.SimpleNamespace(request=request, status=200, body=body)


phone = new_phone([])
phone.page = types.SimpleNamespace(main_frame=object())


def old_document_body():
    phone._keep_page(answer_for(phone.page, lambda: b"new document"))
    return b"old document"


phone._keep_page(answer_for(phone.page, old_document_body))
assert phone._page_digests == [digest(b"old document"), digest(b"new document")]
print("PASS: a slower response body cannot replace the newer navigation's digest")


with tempfile.TemporaryDirectory() as work, patch.object(release_phone, 'time', Clock):
    root = pathlib.Path(work)
    old = root / 'old'; new = root / 'new'
    old.mkdir(); new.mkdir()
    (old / 'sw.js').write_text("const CORE = ['./', 'index.html', 'finder.js'];")
    (new / 'sw.js').write_text("const CORE = ['./', 'index.html', 'finder.js', 'main.js'];")
    old_release = Release('old', old, 'v7', 1,
                          {'index.html': digest(b'old page'), 'finder.js': digest(b'old finder')})
    new_release = Release('new', new, 'v8', 2,
                          {'index.html': digest(b'new page'), 'finder.js': digest(b'new finder'),
                           'main.js': digest(b'modules')})
    releases = (old_release, new_release)
    assert 'main.js' not in page_paths(releases, old_release.digests['index.html'])
    assert 'main.js' in page_paths(releases, new_release.digests['index.html'])
    assert 'main.js' in page_paths(releases, 'unknown')

    class Page:
        finder_digest = None
        def wait_for_load_state(self, *args): pass
        def evaluate(self, script, paths):
            assert 'main.js' not in paths
            given = [{'path': path, 'digest': old_release.digests[path]} for path in paths]
            kept = [{'cache': 'pajaritos-v7', 'path': 'finder.js',
                     'digest': self.finder_digest or old_release.digests['finder.js']},
                    {'cache': 'pajaritos-v7', 'path': 'main.js', 'digest': new_release.digests['main.js']}]
            return {'given': given, 'kept': kept, 'hostVersion': 'v8', 'workerControls': True}
    phone = new_phone([old_release.digests['index.html']])
    phone.page = Page(); phone.releases = releases
    assert not mixes(phone.view().marked)
    for wrong in (new_release.digests['finder.js'], '0' * 64):
        phone.page.finder_digest = wrong
        assert any('MIX in the cache pajaritos-v7' in line for line in mixes(phone.view().marked))

    class InterruptedProbe(Page):
        def __init__(self, phone, failures):
            self.phone, self.failures, self.paths, self.reload = phone, list(failures), [], None
        def evaluate(self, script, paths):
            self.paths.append(tuple(paths))
            if self.failures:
                message, reloads = self.failures.pop(0)
                self.reload = Reload(self.phone, loads=reloads)
                self.reload.start()
                raise api.Error(message)
            given = [{'path': path, 'digest': new_release.digests[path]} for path in paths]
            return {'given': given, 'kept': [], 'hostVersion': 'v8', 'workerControls': True}
        def wait_for_timeout(self, milliseconds):
            self.reload.wait_for_timeout(milliseconds)

    lost_context = 'Execution context was destroyed, most likely because of a navigation'
    for failures, allowed in (
            ([(lost_context, True)], True),
            ([(lost_context, False)], False),
            ([('TypeError: planted probe failure', True)], False),
            ([(lost_context, True), (lost_context, True)], False)):
        phone = new_phone([old_release.digests['index.html']])
        phone.releases = releases
        phone.page = InterruptedProbe(phone, failures)
        try:
            view = phone.view()
        except api.Error:
            assert not allowed, failures
        else:
            assert allowed, failures
            assert view.page_releases == frozenset({'new'})
            assert 'main.js' not in phone.page.paths[0] and 'main.js' in phone.page.paths[1]
    transition = update_rows.RELEASE_ROWS[0]
    assert update_rows.accepts_whole_layout_transition(transition, releases, [])
    for findings in (['the phone did not arrive'], ['MIX in the page'], ['a version is waiting']):
        assert not update_rows.accepts_whole_layout_transition(transition, releases, findings)
    same_shape = dataclasses.replace(new_release, digests={key: value for key, value in new_release.digests.items()
                                                         if key != 'main.js'})
    assert not update_rows.accepts_whole_layout_transition(transition, (old_release, same_shape), [])
    assert not update_rows.accepts_whole_layout_transition(update_rows.RELEASE_ROWS[3], releases, [])
    assert not update_rows.accepts_whole_layout_transition(update_rows.WORKER_ROWS[0], releases, [])
print('PASS: actual Phone.view selects loaded page files, ignores foreign extras, detects wrong original bytes')
print('PASS: a probe interrupted by one reload restarts with the new page files once it has loaded; other errors fail')
print('PASS: only whole natural transitions with changed file sets can lose the old layout known faults')

class Window:
    def wait_for_timeout(self, milliseconds): pass
class AutoPhone:
    loads = 1
    def __init__(self): self.thresholds = []; self.silent = False
    def open(self): return Worker.IN_CONTROL
    def view(self): pass
    def look_for_update(self): pass
    def install_ends(self): self.loads += 1; return 'none'
    def ask_to_take_over(self): return None
    def wait_for_load(self, after, seconds, **options): self.thresholds.append(after); return self.loads > after
    def settle(self): return Worker.IN_CONTROL
    def open_window(self, answer_updates=True): self.silent = not answer_updates; return Window()
    def version_of(self, page): return 'v8'
    def wait_for_version(self, page, version, seconds): return 'v8'
class Host:
    def serve(self, release): pass
    def serve_when_asked(self, path, release): pass
new = types.SimpleNamespace(version='v8')
for row in (update_rows.a_changed_file_carries_an_older_date,
            update_rows.a_waiting_version_and_one_window, update_rows.a_waiting_version_and_two_windows):
    phone = AutoPhone()
    _, _, faults = row(phone, Host(), object(), new)
    assert not faults, (row.__name__, faults)
    assert phone.thresholds[0] == 1, (row.__name__, phone.thresholds)
print('PASS: three worker rows preserve the pre-update load count when activation already reloaded the page')
class SilentPhone(AutoPhone):
    def look_for_update(self): assert self.silent
    def install_ends(self): return 'waiting'
    def ask_to_take_over(self): return {'type': 'refused'} if self.silent else None
    def settle(self): return Worker.WAITING
phone = SilentPhone()
worker, _, faults = update_rows.a_window_that_does_not_answer(phone, Host(), object(), new)
assert worker is Worker.WAITING and phone.loads == 1 and not faults
print('PASS: the silent window is established before the update can request activation')
phone = AutoPhone(); phone.films_a_bird = False
try:
    a_tap_on_start_while_the_install_completes(phone, Host(), object(), new)
except NotApplicable:
    print('PASS: missing camera fixture ends the camera row before starting or waiting')
else:
    raise AssertionError('camera-less row ran')

class ReloadingPage:
    def __init__(self, phone, error, reload):
        self.error, self.reload = error, reload
    def evaluate(self, script):
        self.reload.start()
        raise self.error
    def wait_for_load_state(self, state): pass
    def wait_for_timeout(self, milliseconds): self.reload.wait_for_timeout(milliseconds)

lost_context = 'Execution context was destroyed, most likely because of a navigation'
with patch.object(release_phone, 'time', Clock):
    for message, reload, allowed in (
            (lost_context, {}, True),
            # the reload's answer was recorded before the script began: its load event still comes after the error
            (lost_context, {'answer_first': True}, True),
            (lost_context, {'loads': False}, False),
            ('TypeError: planted application failure', {}, False)):
        phone = new_phone(['old page'])
        phone.page = ReloadingPage(phone, api.Error(message), Reload(phone, **reload))
        started = Clock.now
        try:
            phone.look_for_update()
        except api.Error:
            assert not allowed, (message, reload)
        else:
            assert allowed, (message, reload)
        waited = Clock.now - started
        assert waited < 1 if allowed or 'TypeError' in message else waited >= release_phone.NEW_DOCUMENT_SECONDS
print('PASS: update evaluation accepts only context loss followed by a loaded document, whenever its answer came')


class InterruptedReload:
    def __init__(self, error, navigation):
        self.error, self.navigation = error, navigation
    def reload(self, **options):
        self.navigation.start()
        raise self.error
    def wait_for_timeout(self, milliseconds):
        self.navigation.wait_for_timeout(milliseconds)


with patch.object(release_phone, 'time', Clock):
    for message, loads, accepted in (
            ('Page.reload: NS_BINDING_ABORTED', True, True),
            ('Page.reload: NS_BINDING_ABORTED', False, False),
            ('Page.reload: a network error', True, False)):
        phone = new_phone(['old page'])
        phone.page = InterruptedReload(api.Error(message), Reload(phone, loads=loads))
        try:
            phone.load_again()
        except api.Error:
            assert not accepted, (message, loads)
        else:
            assert accepted, (message, loads)
print('PASS: an aborted Firefox reload still requires a newly loaded document')

class NoWorkerPhone:
    films_a_bird = True
    def __init__(self): self.calls = []; self.loads = 1
    def open(self): self.calls.append('open'); return Worker.NONE
    def load_again(self): self.calls.append('load_again'); self.loads += 1
    def settle(self): self.calls.append('settle'); return Worker.NONE
class NoWorkerHost:
    def __init__(self): self.served = []
    def serve(self, release): self.served.append(release)

for row in (*update_rows.WORKER_ROWS, *(row for row in update_page_rows.PAGE_ROWS if row.needs_worker)):
    phone, host = NoWorkerPhone(), NoWorkerHost()
    copies = [object() for copy in row.copies]
    worker, _, faults = row.run(phone, host, *copies)
    assert worker is Worker.NONE and not faults, row.name
    assert phone.calls == ['open'] and not host.served, (row.name, phone.calls)
print('PASS: every worker-required row stops before update actions when the phone has no worker')

phone, host = NoWorkerPhone(), NoWorkerHost()
first, second = object(), object()
worker, _, faults = update_page_rows.a_worker_from_before_the_rule(phone, host, first, second)
assert worker is Worker.NONE and not faults
assert phone.calls == ['open', 'load_again', 'settle'] and host.served == [second]
print('PASS: the legacy-worker row reloads a phone without a worker once and skips takeover waits')

rollback = update_rows.RELEASE_ROWS[1]
expected = rollback.today['dated', False]
findings = [update_rows.MIXED_PAGE, update_rows.FALSELY_UNCHANGED, update_rows.NOT_ARRIVED]
assert compared_with_today(findings, expected) == ([], [])
assert compared_with_today(findings[1:], expected)[1] == [update_rows.MIXED_PAGE]
assert compared_with_today([*findings, update_rows.MIXED_CACHE], expected)[0] == [update_rows.MIXED_CACHE]
print('PASS: dated rollback without a worker requires its exact three known findings and rejects extra faults')
print('RESULT: PASS')
