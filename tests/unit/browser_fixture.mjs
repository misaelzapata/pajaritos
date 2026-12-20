// Browser boundaries for tests that exercise the app's modules without opening a window.
export function installBrowserFixture() {
  const elements = new Map();
  const element = (id = '') => ({
    id,
    checked: false,
    value: '',
    style: {},
    videoWidth: 1920,
    videoHeight: 1080,
    getContext: () => ({}),
  });
  const document = {
    addEventListener() {},
    documentElement: { dataset: { version: 'v113' } },
    createElement: () => element(),
    getElementById(id) {
      if (!elements.has(id)) elements.set(id, element(id));
      return elements.get(id);
    },
  };
  const stored = new Map();
  for (const [name, value] of Object.entries({
    document,
    window: { isSecureContext: true },
    navigator: { userAgent: 'Synthetic browser', mediaDevices: {} },
    addEventListener() {},
    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
    location: { hostname: 'pajaritos.app', search: '', origin: 'https://pajaritos.app' },
    localStorage: {
      getItem: (key) => stored.get(key) ?? null,
      setItem: (key, value) => stored.set(key, String(value)),
      removeItem: (key) => stored.delete(key),
    },
  })) Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
  return { document, elements, stored };
}
