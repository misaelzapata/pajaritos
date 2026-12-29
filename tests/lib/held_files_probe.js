// What a page of the app holds at this moment, for the update checks: the bytes it is given when it asks for each
// file of the app, the bytes every cache keeps, the version the host names, and whether a service worker controls it.
// Rules: a file is asked for as the page's own code asks, with a plain fetch, so the answer comes from wherever the
// page's files come from (its service worker, the browser's own copies, the host). Only sw.js is asked of the host
// past every copy, as the app does to learn which version is served.
async paths => {
  const hex = buffer => Array.from(new Uint8Array(buffer), byte => byte.toString(16).padStart(2, '0')).join('');
  const digestOf = async response => hex(await crypto.subtle.digest('SHA-256', await response.arrayBuffer()));
  const base = new URL('.', location.href).pathname;

  const given = [];
  for (const path of paths) {
    try {
      const response = await fetch(path);
      given.push({path, status: response.status, digest: response.ok ? await digestOf(response) : null});
    } catch (error) {
      given.push({path, status: 0, digest: null});
    }
  }

  const kept = [];
  for (const name of await caches.keys()) {
    const cache = await caches.open(name);
    for (const request of await cache.keys()) {
      const path = new URL(request.url).pathname.slice(base.length);
      kept.push({cache: name, path, digest: await digestOf(await cache.match(request))});
    }
  }

  let hostVersion = null;
  try {
    const text = await (await fetch('sw.js', {cache: 'no-store'})).text();
    hostVersion = (text.match(/'pajaritos-(v\d+(?:\.\d+(?:\.\d+(?:-rc\.\d+)?)?)?)'/) || [])[1] || null;
  } catch (error) {
    // the host does not answer: it names no version
  }

  return {given, kept, hostVersion, workerControls: !!(navigator.serviceWorker && navigator.serviceWorker.controller)};
}
