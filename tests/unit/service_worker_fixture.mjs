// Executes the real service worker against synthetic browser caches and network answers.
import { createHash, webcrypto } from 'node:crypto';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

export const SCOPE = 'https://pajaritos.app/app/';
export const digest = (value) => createHash('sha256').update(value).digest('hex');

class MemoryCache {
  entries = new Map();
  constructor(scope) { this.scope = scope; }
  key(request) { return new URL(request.url ?? request, this.scope).href; }
  async match(request) { return this.entries.get(this.key(request))?.clone(); }
  async put(request, response) { this.entries.set(this.key(request), response.clone()); }
  async delete(request) { return this.entries.delete(this.key(request)); }
  async keys() { return [...this.entries.keys()].map((url) => new Request(url)); }
}

// Two real releases can share storage during a transition. The fixture never touches browser data. `script` is the
// worker's own address, in its files' folder; the site registers it for a wider scope than that folder.
export function serviceWorker(scope = SCOPE, { held = new Map(), source, script = scope } = {}) {
  const handlers = new Map();
  const state = { clients: [], requests: [], activations: 0, claims: 0 };
  const caches = {
    async keys() { return [...held.keys()]; },
    async delete(name) { return held.delete(name); },
    async open(name) {
      if (!held.has(name)) held.set(name, new MemoryCache(script));
      return held.get(name);
    },
  };
  const self = {
    registration: { scope, update: async () => { state.updates = (state.updates || 0) + 1; } },
    clients: {
      matchAll: async () => state.clients,
      claim: async () => { state.claims++; },
    },
    skipWaiting: async () => { state.activations++; },
    addEventListener: (name, callback) => handlers.set(name, callback),
  };
  class ReplyChannel {
    port1 = { onmessage: null };
    port2 = { postMessage: (data) => queueMicrotask(() => this.port1.onmessage?.({ data })) };
  }
  source ??= readFileSync(new URL('../../app/sw.js', import.meta.url), 'utf8');
  const context = vm.createContext({
    self, caches, location: new URL(script), crypto: webcrypto,
    URL, Response, Request, MessageChannel: ReplyChannel, clearTimeout,
    // A missing page answer exercises the same timeout branch without holding the test for two seconds.
    setTimeout: (callback, delay) => setTimeout(callback, delay === 2000 ? 5 : delay),
    fetch: async (request, init) => {
      state.requests.push({ request, init });
      if (!state.fetch) throw new TypeError('Synthetic offline network');
      return state.fetch(request, init);
    },
  });
  vm.runInContext(source + `
    globalThis.worker = {
      VERSION, CORE, ARGENTINA, REGIONAL, WORLD, optionalHashes, fetchChecked, saveOwn, saveShared, saveVersion,
      answer, takeOverIfAllAgree, isWhole,
      releasePrefix: typeof releasePrefix === 'string' ? releasePrefix : '',
      releaseHashes: typeof releaseHashes === 'undefined' ? new Map() : releaseHashes,
    };`, context);
  const worker = context.worker;
  return {
    ...worker, caches, handlers, state,
    async complete() { await (await caches.open(worker.VERSION)).put('./', new Response('synthetic page')); },
    useManifest(files) {
      worker.CORE.splice(0, worker.CORE.length, ...Object.entries(files).map(([path, bytes]) => [path, digest(bytes)]));
      worker.ARGENTINA.splice(0);
      state.fetch = async (request) => {
        const path = typeof request === 'string' ? request : new URL(request.url).pathname.slice(new URL('./', script).pathname.length);
        return path in files ? new Response(files[path]) : new Response('', { status: 404 });
      };
    },
    async activate() {
      let completion;
      handlers.get('activate')({ waitUntil: (promise) => { completion = promise; } });
      await completion;
    },
  };
}
