// Fills an origin's storage before the app is opened there: localStorage entries, and the visits database.
//
// Called on a page of the origin that is not the app. `profile` is {localStorage: {key: text}, visits: [...],
// keyValues: {key: value}}. In a visit, `video` is {type, bytes}: what its stored Blob holds; `photo` likewise.
// The database's name, version and stores are the app's own, which never change: an older page must open what
// a newer one wrote.
async (profile) => {
  for (const [key, text] of Object.entries(profile.localStorage)) localStorage.setItem(key, text);
  if (!profile.visits.length && !Object.keys(profile.keyValues).length) return;

  const blobOf = (part) => new Blob([Uint8Array.from(part.bytes)], {type: part.type});
  const database = await new Promise((resolve, reject) => {
    const request = indexedDB.open('pajaritos', 2);
    request.onupgradeneeded = () => {
      request.result.createObjectStore('clips', {keyPath: 'id'});
      request.result.createObjectStore('kv');
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  await new Promise((resolve, reject) => {
    const transaction = database.transaction(['clips', 'kv'], 'readwrite');
    for (const visit of profile.visits) {
      const {video, photo, ...fields} = visit;
      transaction.objectStore('clips').put({...fields, blob: blobOf(video), foto: photo ? blobOf(photo) : undefined});
    }
    for (const [key, value] of Object.entries(profile.keyValues)) transaction.objectStore('kv').put(value, key);
    transaction.oncomplete = resolve;
    transaction.onerror = transaction.onabort = () => reject(transaction.error);
  });
  database.close();
}
