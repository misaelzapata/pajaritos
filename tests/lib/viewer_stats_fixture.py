"""Synthetic Statistics data and controlled late replies."""
import datetime
import importlib.util
import json
import pathlib
from urllib.parse import parse_qs, urlsplit

from viewer_keyboard_check import ORIGIN, SyntheticViewer, TODAY
from viewer_made_up_days import chosen_days, day_lines, periods, summary, visit

FIT = pathlib.Path(__file__).with_name('fit_probe.js')


class StatsViewer(SyntheticViewer):
    def __init__(self):
        super().__init__()
        self.counts = [1, None]
        self.large = False
        self.hold_next = False
        self.pending = None
        self.requests = []
        self.status_reads = 0

    def records(self):
        rows = []
        for index in range(1234 if self.large else 2):
            row = visit(TODAY, '14:00', 'Hornero' if index % 2 == 0 else 'Benteveo', 'made-up-dark.png', new=index == 0)
            row['f'] = f'confirmed-{index}.mp4'
            count = 1 if self.large else self.counts[index]
            if count is not None:
                row['birdCount'] = count
            rows.append(row)
        if not self.large:
            for index, (day, camera) in enumerate([(TODAY, 'Ventana'), (TODAY - datetime.timedelta(days=1), 'Patio')]):
                row = visit(day, '12:00', 'Hornero', 'made-up-dark.png', camera, new=True)
                row.update(f=f'other-{index}.mp4', birdCount=5)
                rows.append(row)
        for index in range(13):
            row = visit(TODAY, '11:00', 'Hornero', 'made-up-dark.png', new=True)
            row.update(f=f'unconfirmed-{index}.mp4', birdCount=9, unconfirmed=True)
            rows.append(row)
        excluded = visit(TODAY, '10:00', 'Hornero', 'made-up-dark.png', new=True)
        excluded.update(f='explicit-no-bird.mp4', birdCount=9999, noave=True)
        return [*rows, excluded]

    def selected(self, query, dates=True):
        first = lambda key, default='': query.get(key, [default])[0]
        unknown = first('unconfirmed', '0') == '1'
        rows = [row for row in self.records() if not row.get('noave') and bool(row.get('unconfirmed')) == unknown]
        for key in ('cam', 'vcam'):
            if first(key):
                rows = [row for row in rows if row['cam'] == first(key)]
        if dates:
            start, end = chosen_days(first('vdia'))
            rows = [row for row in rows if not start or start <= row['dia'] <= end]
        return rows

    def answer(self, query):
        state = self.status.answer({'lines': [], 'shots': []}, query)
        first = lambda key, default='': query.get(key, [default])[0]
        base = self.selected(query)
        listed = base
        if first('vsp'):
            listed = [row for row in listed if row['nombre'] == first('vsp')]
        if first('nuevas') == '1':
            listed = [row for row in listed if row['nueva']]
        if first('fav') == '1':
            listed = [row for row in listed if row['fav']]
        count = max(12, int(first('vmax', '12')))
        all_days = self.selected(query, dates=False)
        camera_query = {key: value for key, value in query.items() if key != 'vcam'}
        camera_rows = self.selected(camera_query)
        period = summary(base)
        period['birds'] = 999
        state.update({'visitas': listed[:count], 'masVisitas': len(listed) > count, 'totalVisitas': len(listed),
                      'totalTodas': len(all_days), 'hoy': period, 'unconfirmed': 13,
                      'nuevas': sum(bool(row['nueva']) for row in self.selected({})),
                      'nuevasLista': sum(bool(row['nueva']) for row in listed),
                      'porCamara': {name: sum(row['cam'] == name for row in camera_rows) for name in ('Patio', 'Ventana')},
                      'dias': [{'dia': day, 'n': sum(row['dia'] == day for row in all_days),
                                'nuevas': sum(row['dia'] == day and row['nueva'] for row in all_days)}
                               for day in sorted({row['dia'] for row in all_days}, reverse=True)],
                      'periods': periods(all_days)})
        if first('vdia') in ('semana', 'mes'):
            state['dayLines'] = day_lines(listed)
        return state

    def release(self):
        route, answer = self.pending
        self.pending = None
        route.fulfill(json=answer)

    def route(self, route):
        request, address = route.request, urlsplit(route.request.url)
        query = parse_qs(address.query, keep_blank_values=True)
        self.requests.append({'method': request.method, 'path': address.path, 'query': query})
        if address.netloc != urlsplit(ORIGIN).netloc:
            return super().route(route)
        if request.method == 'GET' and address.path == '/_status':
            self.status_reads += 1
            answer = self.answer(query)
            if self.hold_next:
                self.hold_next = False
                self.pending = (route, json.loads(json.dumps(answer)))
            else:
                route.fulfill(json=answer)
        elif request.method == 'GET' and address.path == '/_days':
            rows = self.selected(query, dates=False)
            route.fulfill(json={'today': TODAY.isoformat(), 'days': [
                {'day': day, 'visits': sum(row['dia'] == day for row in rows),
                 'new': sum(row['dia'] == day and row['nueva'] for row in rows)}
                for day in sorted({row['dia'] for row in rows}, reverse=True)]})
        else:
            super().route(route)


def assembled(tree):
    spec = importlib.util.spec_from_file_location('stats_before', tree / 'tools/multivista/viewer.py')
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module.assemble().replace('__VER_ID__', '')


def idle(page):
    for _ in range(3):
        page.wait_for_function('!pollInProgress')
        page.evaluate('() => new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))')
        if page.evaluate('!pollInProgress'):
            break
    page.evaluate('clearTimeout(nextPoll)')


def poll(page, fixture):
    idle(page)
    before = fixture.status_reads
    page.evaluate('pollStatus()')
    idle(page)
    assert fixture.status_reads > before


def wait_pending(page, fixture):
    for _ in range(100):
        if fixture.pending:
            return
        page.wait_for_timeout(10)
    raise AssertionError('The controlled late status was not retained')


def visit_state(page):
    return page.evaluate("""() => {
      const ids=['summary','visits','visitCount','markAllSeen','moreVisits','lateArrivals','visitStates',
        'visitDayFilter','visitFilterButtons','downloadNewFavorites','downloadAllFavorites','favoriteQuality'];
      const clean=e=>{const c=e.cloneNode(true);c.querySelectorAll('.glass-rim-glint,.hero-glass-sample').forEach(n=>n.remove());
        [c,...c.querySelectorAll('*')].forEach(n=>{n.removeAttribute('data-glass-rim-ready');n.removeAttribute('data-glass-rim-host');});return c.innerHTML;};
      return{dom:ids.map(id=>{const e=document.getElementById(id);return[id,e.hidden,clean(e),e.title];}),
        model:JSON.stringify({todayDate,daysWithVisits,datePeriods,periodDayLines,hasMoreVisits,totalVisits,allVisitsCount,
          visitsByCamera,cameraLastDays,speciesOptions,speciesOptionsVisits,listedCounts,totalUnconfirmed,totalFavs,
          favQuality,newFavoritesCount,visitShowCounts,visitCountsUnavailable,visitDateCountsUnavailable,
          onlyNewVisits,onlyUnconfirmed,visitSaveFilter,visitSpecies,visitLimit,seenDateScopeSnapshot})};
    }""")


def fit(page):
    issues = page.evaluate(FIT.read_text())
    assert not issues, issues
    return issues


def go(page, tab):
    page.click('#go-' + tab)
    page.wait_for_function('tab=>selectedTab===tab', arg=tab)
    idle(page)



def language(page, value):
    page.click('#settingsButton')
    with page.expect_navigation(wait_until='load'):
        page.locator('label:has(input[name="viewerLanguage"][value="' + value + '"])').click()
    page.wait_for_function('value=>pageLanguage===value&&selectedTab==="stats"&&!pollInProgress', arg=value)
    idle(page)
