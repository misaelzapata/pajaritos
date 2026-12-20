// Reads everything a page's origin holds: the localStorage entries as text, every record of every database
// with its key, and the names of the caches.
//
// A value is returned as JSON can carry it: a Blob becomes {"(blob)": {type, size}}, a date {"(date)": text},
// raw bytes {"(bytes)": length}, and a property that is there with no value {"(undefined)": true}.
async () => {
  function carried(value) {
    if (value === undefined) return {'(undefined)': true};
    if (value === null || typeof value !== 'object') return value;
    if (value instanceof Blob) return {'(blob)': {type: value.type, size: value.size}};
    if (value instanceof Date) return {'(date)': value.toISOString()};
    if (value instanceof ArrayBuffer || ArrayBuffer.isView(value)) return {'(bytes)': value.byteLength};
    if (Array.isArray(value)) return value.map(carried);
    if (value instanceof Map) return Object.fromEntries([...value].map(([key, item]) => [String(key), carried(item)]));
    if (value instanceof Set) return [...value].map(carried);
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, carried(item)]));
  }
  const done = request => new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });

  const stored = {};
  for (const key of Object.keys(localStorage).sort()) stored[key] = localStorage.getItem(key);

  const databases = {};
  for (const {name} of await indexedDB.databases()) {
    const database = await done(indexedDB.open(name));
    const stores = {};
    for (const storeName of [...database.objectStoreNames].sort()) {
      const store = database.transaction(storeName).objectStore(storeName);
      const [keys, values] = await Promise.all([done(store.getAllKeys()), done(store.getAll())]);
      const records = keys.map((key, index) => ({key, value: carried(values[index])}));
      stores[storeName] = {keyPath: store.keyPath, records};
    }
    databases[name] = {version: database.version, stores};
    database.close();
  }

  const cacheNames = window.caches ? (await caches.keys()).sort() : [];
  return {localStorage: stored, databases, cacheNames};
}
