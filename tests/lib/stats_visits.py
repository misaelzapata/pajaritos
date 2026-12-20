"""Visits for the charts of Estadísticas: page.evaluate(SEED_STATS_VISITS, n) stores n visits as the app stores them,
on random days of the last two weeks and at random hours of the day, mostly house sparrows, so that every chart and
the species table have numbers to show. The record fields and the Spanish species names are the app's stored format.
"""
import json

SPECIES = [("Passer domesticus", "House Sparrow", "Gorrión común")] * 6 + [
    ("Zonotrichia capensis", "Rufous-collared Sparrow", "Chingolo"),
    ("Molothrus bonariensis", "Shiny Cowbird", "Tordo renegrido"),
    ("Gnorimopsar chopi", "Chopi Blackbird", "Chopí")]

SEED_STATS_VISITS = """async n => { const d = await new Promise((ok, fail) => { const r = indexedDB.open('pajaritos', 2);
    r.onsuccess = () => ok(r.result); r.onerror = () => fail(r.error); });
  const now = Date.now(), sp = %s;
  await new Promise((ok, fail) => { const tx = d.transaction('clips', 'readwrite'), st = tx.objectStore('clips');
    for (let k = 0; k < n; k++) { const days = Math.floor(Math.random() * 14), hour = 6 + Math.floor(Math.random() * 14), t0 = new Date(now - days * 864e5);
      t0.setHours(hour, Math.floor(Math.random() * 60)); const s = sp[k %% sp.length], t = t0.getTime() + k;
      st.put({id: t, recordedAt: t, durationSeconds: 3 + (k %% 40), blob: null, distanceMeters: 1.5 + (k %% 5) * 0.4, maxBirds: 1 + (k %% 3 === 0),
        species: {i: 0, sci: s[0], en: s[1], es: s[2], confidence: 0.8, sure: true}, otherSpecies: [], extras: [], photos: [], saved: false}); }
    tx.oncomplete = ok; tx.onabort = tx.onerror = () => fail(tx.error); }); d.close(); }""" % json.dumps(SPECIES)
