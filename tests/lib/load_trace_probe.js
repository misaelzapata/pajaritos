// Records what a page's scripts do to the outside while the page loads, in order: every listener, every `on…`
// handler assigned, every localStorage call, request, timer, worker, database opening and service worker
// registration. It runs before any script of the page; the check reads window.__loadTrace afterwards.
//
// An entry is {script, kind, what, shown, code, site, within}:
//   script  true when it was made while a script of the page was being evaluated (the part whose order is exact);
//           false when it was made later (an answer arrived, a timer fired), where the order depends on timing
//   what    the call, written so that two versions of the app give the same text for the same call: an element
//           is named by its place in the page, which a rename of its id does not change
//   shown   the same call as a person reads it, with the element's id when it has one
//   code    for a listener, a handler or a timer: the shape of its function (see shapeOf), to tell two
//           listeners of one event apart
//   site    for a listener or a handler: the place in the source that registered it
//   within  for a listener or a handler: the named function of the page it was registered in, or ''
(() => {
  const entries = [];
  window.__loadTrace = entries;

  // ---- which entries belong to the evaluation of a script ----
  // A run of code is a "turn": it ends when the browser reaches its next microtask checkpoint, which this file
  // notices with a microtask of its own, queued by the turn's first entry. A turn is a script's evaluation when
  // it starts under a script element that has not been seen yet (the microtasks that follow a script run under
  // the same element). A module graph is evaluated with no current script, in one turn, after the parser has
  // finished and before DOMContentLoaded: the first turn there that is not a timer or an event is that graph.
  const queueMicrotaskNow = window.queueMicrotask.bind(window);
  const seenScripts = new WeakSet();
  let turnOpen = false, turnIsScript = false, contentLoaded = false, modulesEvaluated = false, timersRunning = 0;
  document.addEventListener('DOMContentLoaded', () => { contentLoaded = true; }, true);

  function startsScript() {
    if (contentLoaded) return false;
    const script = document.currentScript;
    if (script) {
      if (seenScripts.has(script)) return false;
      seenScripts.add(script);
      return true;
    }
    const parsed = document.readyState !== 'loading';
    const inCallback = timersRunning || window.event;
    if (parsed && !modulesEvaluated && !inCallback && document.querySelector('script[type=module]')) {
      modulesEvaluated = true;
      return true;
    }
    return false;
  }

  function note(kind, what, more) {
    if (!turnOpen) {
      turnOpen = true;
      turnIsScript = startsScript();
      queueMicrotaskNow(() => { turnOpen = false; });
    }
    entries.push({script: turnIsScript, kind, what, shown: what, ...more});
  }

  // ---- how a call is written ----
  const rootPath = location.pathname.replace(/[^/]*$/, '');

  function addressOf(address) {
    let url;
    try { url = new URL(String(address), document.baseURI); } catch (error) { return String(address); }
    const names = [...new Set(url.searchParams.keys())].sort().join('&');
    const path = url.origin === location.origin && url.pathname.startsWith(rootPath)
      ? url.pathname.slice(rootPath.length) || './' : url.origin + url.pathname;
    return path + (names ? '?' + names : '');
  }

  // The elements that only deliver code and style are not counted in a place: where the code is kept is what
  // a rebuild changes on purpose.
  const DELIVERY = new Set(['script', 'style', 'link', 'noscript']);

  function placeOfElement(element) {
    if (!element.isConnected) return `(detached) ${element.localName}`;
    const steps = [];
    for (let node = element; node.parentElement; node = node.parentElement) {
      const counted = [...node.parentElement.children].filter(child => !DELIVERY.has(child.localName));
      steps.unshift(counted.indexOf(node) + 1);
    }
    return `${element.localName} at ${steps.join('.') || 'the root'}`;
  }

  // A target as {place, label}: what is compared, and what a person reads.
  function targetOf(target) {
    const named = name => ({place: name, label: name});
    if (target == null || target === window) return named('window');
    if (target === document) return named('document');
    if (target instanceof Element) {
      const place = placeOfElement(target);
      return {place, label: target.id ? '#' + target.id : place};
    }
    if (window.MediaQueryList && target instanceof MediaQueryList) return named(`matchMedia(${target.media})`);
    if (navigator.mediaDevices && target === navigator.mediaDevices) return named('navigator.mediaDevices');
    if (navigator.serviceWorker && target === navigator.serviceWorker) return named('navigator.serviceWorker');
    return named((target.constructor && target.constructor.name) || Object.prototype.toString.call(target));
  }

  // The shape of a function: its body with every name, text and number replaced by a mark, so that renaming a
  // variable or changing a text leaves it as it was, while two different functions still differ. Comments and
  // layout are not part of it, and neither is the way the function is introduced (`function f(e)` or `e =>`).
  const KEYWORDS = new Set(('async await break case catch class const continue debugger default delete do else export '
    + 'extends finally for function if import in instanceof let new of return static super switch this throw try '
    + 'typeof var void while with yield null true false undefined').split(' '));

  function tokensOf(source) {
    const tokens = [];
    const regexMayStart = () => {
      const last = tokens[tokens.length - 1];
      return last === undefined || !(last === 'I' || last === 'N' || last === 'S' || last === 'T' || last === 'R'
        || last === ')' || last === ']' || last === '}' || last === 'this' || last === 'super');
    };
    let at = 0;
    while (at < source.length) {
      const char = source[at], next = source[at + 1];
      if (/\s/.test(char)) { at++; continue; }
      if (char === '/' && next === '/') { while (at < source.length && source[at] !== '\n') at++; continue; }
      if (char === '/' && next === '*') {
        const end = source.indexOf('*/', at + 2);
        at = end < 0 ? source.length : end + 2;
        continue;
      }
      if (char === '"' || char === "'") {
        at++;
        while (at < source.length && source[at] !== char) at += source[at] === '\\' ? 2 : 1;
        at++; tokens.push('S'); continue;
      }
      if (char === '`') {
        // A template is one text, whatever it holds: its expressions are skipped with it.
        let depth = 0; at++;
        while (at < source.length && (depth || source[at] !== '`')) {
          if (source[at] === '\\') { at += 2; continue; }
          if (source[at] === '$' && source[at + 1] === '{') { depth++; at += 2; continue; }
          if (depth && source[at] === '{') depth++;
          if (depth && source[at] === '}') depth--;
          at++;
        }
        at++; tokens.push('T'); continue;
      }
      if (char === '/' && regexMayStart()) {
        let inClass = false; at++;
        while (at < source.length && (inClass || source[at] !== '/')) {
          if (source[at] === '\\') { at += 2; continue; }
          if (source[at] === '[') inClass = true;
          if (source[at] === ']') inClass = false;
          at++;
        }
        at++;
        while (/[a-z]/i.test(source[at] || '')) at++;
        tokens.push('R'); continue;
      }
      if (/[0-9]/.test(char) || (char === '.' && /[0-9]/.test(next || ''))) {
        while (/[0-9a-zA-Z_.]/.test(source[at] || '')) at++;
        tokens.push('N'); continue;
      }
      if (/[A-Za-z_$]/.test(char) || char > '\x7f') {
        const start = at;
        while (/[A-Za-z0-9_$]/.test(source[at] || '') || source[at] > '\x7f') at++;
        const word = source.slice(start, at);
        tokens.push(KEYWORDS.has(word) ? word : 'I'); continue;
      }
      tokens.push(char); at++;
    }
    return tokens;
  }

  function bodyOf(tokens) {
    let depth = 0;
    for (let index = 0; index < tokens.length; index++) {
      const token = tokens[index];
      if (token === '(' || token === '[') depth++;
      else if (token === ')' || token === ']') depth--;
      else if (!depth && token === '=' && tokens[index + 1] === '>') return tokens.slice(index + 2);
      else if (!depth && token === '{') return tokens.slice(index);
    }
    return tokens;
  }

  function shapeOf(code) {
    if (typeof code !== 'function') return code === null ? 'null' : typeof code;
    let source;
    try { source = Function.prototype.toString.call(code); } catch (error) { return 'function'; }
    if (/\{\s*\[native code\]\s*\}$/.test(source)) return 'native';
    let body = bodyOf(tokensOf(source));
    if (body[0] === '{' && body[body.length - 1] === '}') body = body.slice(1, -1);
    // FNV-1a over the marks: short, and the same in every browser
    let hash = 0x811c9dc5;
    for (const token of body) {
      for (let k = 0; k < token.length; k++) hash = Math.imul(hash ^ token.charCodeAt(k), 0x01000193);
    }
    return `${body.length}:${(hash >>> 0).toString(16)}`;
  }

  // Where a registration was made: the innermost place in the stack that is a file of the page (this probe has
  // no address of its own), and the nearest named function of the page around it, if there is one: a
  // registration with none was made by a statement of the script itself, not by a function it called. The
  // page is named without its parameters, so one place is one place however the page was opened.
  function placeOf() {
    const frames = [];
    for (const line of (new Error().stack || '').split('\n')) {
      const found = /(https?:\/\/[^\s()]+?):(\d+):(\d+)/.exec(line);
      if (!found) continue;
      const path = new URL(found[1]).pathname;
      const file = path.startsWith(rootPath) ? path.slice(rootPath.length) || 'page' : path;
      // "at name (address)" in Chrome, "name@address" in Safari and Firefox
      const named = /^\s*at (?:async )?([\w$.]+) \(/.exec(line) || /^([\w$.]+)@/.exec(line);
      frames.push({site: `${file}:${found[2]}:${found[3]}`, name: named ? named[1] : ''});
    }
    if (!frames.length) return {site: '', within: ''};
    const outer = frames.find(frame => frame.name && !/^(global code|module code|eval code)$/.test(frame.name));
    return {site: frames[0].site, within: outer ? outer.name : ''};
  }

  // ---- the calls ----
  const addListener = EventTarget.prototype.addEventListener;
  EventTarget.prototype.addEventListener = function (type, listener, options) {
    const flags = options === true ? ['capture'] : !options || typeof options !== 'object' ? []
      : ['capture', 'once', 'passive'].filter(flag => options[flag]);
    const target = targetOf(this), rest = [type, ...flags].join(' ');
    const shown = `${target.label} ${rest}`;
    note('listener', `${target.place} ${rest}`, {shown, code: shapeOf(listener), ...placeOf()});
    return addListener.apply(this, arguments);
  };

  function watchHandlers(owner) {
    for (const name of Object.getOwnPropertyNames(owner)) {
      if (!name.startsWith('on')) continue;
      const property = Object.getOwnPropertyDescriptor(owner, name);
      if (!property || !property.set || !property.configurable) continue;
      Object.defineProperty(owner, name, {...property, set(handler) {
        const target = targetOf(this);
        const shown = `${target.label} ${name}`;
        note('handler', `${target.place} ${name}`, {shown, code: shapeOf(handler), ...placeOf()});
        return property.set.call(this, handler);
      }});
    }
  }
  watchHandlers(window);
  for (const name of Object.getOwnPropertyNames(window)) {
    if (!/^[A-Z]/.test(name)) continue;
    let prototype = null;
    try {
      prototype = typeof window[name] === 'function' && window[name].prototype;
    } catch (error) {
      // some names of the window cannot be read: they have no handlers to watch
    }
    if (prototype && typeof prototype === 'object') watchHandlers(prototype);
  }

  // The names inside a stored JSON object are part of what is written: " {a,b}", or '' for any other text.
  function fieldsOf(text) {
    let parsed = null;
    try {
      parsed = JSON.parse(text);
    } catch (error) {
      return '';
    }
    const named = parsed && typeof parsed === 'object' && !Array.isArray(parsed);
    return named ? ` {${Object.keys(parsed).sort().join(',')}}` : '';
  }

  function isLocalStorage(storage) {
    try {
      return storage === window.localStorage;
    } catch (error) {
      // a page with no storage of its own: nothing to record
      return false;
    }
  }

  for (const call of ['getItem', 'setItem', 'removeItem', 'clear', 'key']) {
    const original = Storage.prototype[call];
    Storage.prototype[call] = function (key, value) {
      if (isLocalStorage(this)) {
        const named = call === 'clear' ? '' : ` ${key}`;
        note('storage', `localStorage.${call}${named}${call === 'setItem' ? fieldsOf(value) : ''}`);
      }
      return original.apply(this, arguments);
    };
  }

  const fetchNow = window.fetch;
  window.fetch = function (resource, options) {
    const request = resource && typeof resource === 'object' && 'url' in resource ? resource : null;
    const method = ((options && options.method) || (request && request.method) || 'GET').toUpperCase();
    const cache = options && options.cache ? ` (cache: ${options.cache})` : '';
    note('request', `fetch ${method} ${addressOf(request ? request.url : resource)}${cache}`);
    return fetchNow.apply(this, arguments);
  };

  for (const timer of ['setTimeout', 'setInterval', 'requestAnimationFrame', 'requestIdleCallback']) {
    const original = window[timer];
    if (!original) continue;
    window[timer] = function (callback, delay, ...rest) {
      const timed = timer === 'setTimeout' || timer === 'setInterval';
      note('timer', timed ? `${timer} ${Number(delay) || 0} ms` : timer, {code: shapeOf(callback)});
      if (typeof callback !== 'function') return original.apply(this, arguments);
      const counted = function () {
        timersRunning++;
        try { return callback.apply(this, arguments); } finally { timersRunning--; }
      };
      return original.call(this, counted, delay, ...rest);
    };
  }

  if (window.Worker) {
    window.Worker = new Proxy(window.Worker, {construct(target, parts, newTarget) {
      note('worker', `new Worker ${addressOf(parts[0])}`);
      return Reflect.construct(target, parts, newTarget);
    }});
  }

  if (window.IDBFactory) {
    const open = IDBFactory.prototype.open;
    IDBFactory.prototype.open = function (name, version) {
      note('database', `indexedDB.open ${name}${version === undefined ? '' : ' version ' + version}`);
      return open.apply(this, arguments);
    };
  }

  if (window.ServiceWorkerContainer) {
    const register = ServiceWorkerContainer.prototype.register;
    ServiceWorkerContainer.prototype.register = function (address, options) {
      const scope = options && options.scope ? ` (scope: ${addressOf(options.scope)})` : '';
      note('service worker', `serviceWorker.register ${addressOf(address)}${scope}`);
      return register.apply(this, arguments);
    };
  }
})();
