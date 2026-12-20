// Stores a day of visits the way the app stores them, so that every list, card, dialog and chart has something to
// show: sure and unsure species, a visit with no species, one with two species and two birds, a long one, and each
// way a visit can have been saved. Times are counted back from nine in the morning of the page's own day.
// `video` is an MP4 in base64 and `thumbnail` a picture as a data URL.
// Every visit says its photos were already looked at again (`revisada`, `contada`): an idle app looks again at the
// photos of the visits that do not say so, one every few seconds, and may rename them while the walk goes on.
// The database, the store, the field names and the Spanish species names are the app's stored format.
async ({video, thumbnail}) => {
  const clip = new Blob([Uint8Array.from(atob(video), character => character.charCodeAt(0))], {type: 'video/mp4'});
  const species = (es, en, sci, sure = true) => ({i: 0, sci, en, es, conf: 0.91, seguro: sure});
  // A stored name with two accented letters: a stored text must reach the screen letter by letter.
  const sparrow = species('Gorri\u00f3n com\u00fan', 'House Sparrow', 'Passer domesticus');
  const kiskadee = species('Benteveo', 'Great Kiskadee', 'Pitangus sulphuratus');
  const chingolo = species('Chingolo', 'Rufous-collared Sparrow', 'Zonotrichia capensis');
  const thrush = species('Zorzal colorado', 'Rufous-bellied Thrush', 'Turdus rufiventris');
  const hornero = species('Hornero', 'Rufous Hornero', 'Furnarius rufus');
  const unsureMockingbird = species('Calandria grande', 'Chalk-browed Mockingbird', 'Mimus saturninus', false);
  const usual = [sparrow, sparrow, sparrow, kiskadee, chingolo, thrush, hornero];
  const savedAs = [false, 'carpeta', 'descarga', 'compartido'];
  const nine = new Date();
  nine.setHours(9, 0, 0, 0);
  const visits = [];
  for (let k = 0; k < 30; k++) {
    const start = nine.getTime() - k * 30 * 60 * 1000;
    const twoSpecies = k === 3;
    visits.push({
      id: start,
      fecha: start,
      dur: k === 2 ? 75 : 4 + k % 20,
      thumb: thumbnail,
      conf: 0.9,
      especie: k === 7 ? null : k === 8 ? unsureMockingbird : usual[k % 7],
      otras: twoSpecies ? [kiskadee] : [],
      fotoNombre: twoSpecies ? sparrow.es : null,
      guardado: savedAs[k % 4],
      distancia: k % 5 ? 2.7 : 0.6,
      maxAves: twoSpecies ? 2 : 1,
      dudosa: k === 5,
      limpio: true,
      revisada: start + 60 * 1000,
      contada: start + 60 * 1000,
      fotos: twoSpecies ? [{thumb: thumbnail, t: start + 2000, especies: [sparrow.es, kiskadee.es], aves: 2}] : [],
      extras: twoSpecies
        ? [{sci: kiskadee.sci, en: kiskadee.en, es: kiskadee.es, t: start + 3000, thumb: thumbnail}]
        : [],
    });
  }
  const database = await new Promise((resolve, reject) => {
    const opening = indexedDB.open('pajaritos', 2);
    opening.onsuccess = () => resolve(opening.result);
    opening.onerror = () => reject(opening.error);
  });
  const store = withVideo => new Promise((resolve, reject) => {
    const writing = database.transaction('clips', 'readwrite');
    for (const visit of visits) writing.objectStore('clips').put({...visit, blob: withVideo ? clip : null});
    writing.oncomplete = () => resolve();
    writing.onerror = writing.onabort = () => reject(writing.error);
  });
  // A browser that refuses a video in the database of a throwaway profile gets the same visits without video.
  let withVideo = true;
  try {
    await store(true);
  } catch (refused) {
    withVideo = false;
    await store(false);
  }
  database.close();
  return {visits: visits.length, withVideo};
}
