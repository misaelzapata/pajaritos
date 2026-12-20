"""Chrome on a stored profile folder, as an Android phone at home: the clock, the camera and the ways a video
can leave the app are given by the caller; what the page stored is read back from outside the app.

Rules: service workers are blocked. A profile is carried from one app version to the next at one address, and
       a worker of the earlier version would serve the earlier page; how a phone gets a new version is the
       subject of the update checks, not of the stored data.
       Nothing here calls the app's own code: the stored state is read through `localStorage`, `indexedDB`,
       `caches` and the browser's private file system, the screen through the document.
"""
import json
import os
import time

from memory_guard import stop_if_memory_is_low, wait_for_memory
from stored_visits import DATABASE_NAME

PHONE_VIEWPORT = {"width": 393, "height": 852}
ANDROID_USER_AGENT = ("Mozilla/5.0 (Linux; Android 14; K) AppleWebKit/537.36 (KHTML, like Gecko) "
                      "Chrome/158.0.0.0 Mobile Safari/537.36")
LOCALE = "es-AR"
TIME_ZONE = "America/Argentina/Cordoba"
# A room estimate far above the app's low-space mark, and one under it.
PLENTY_OF_SPACE = {"quota": 64e9, "usage": 1e9}
LITTLE_SPACE = {"quota": 64e9, "usage": 64e9 - 100e6}

# Date and Date.now() run `shiftMs` away from the computer's clock; time passes at its own pace.
CLOCK_SCRIPT = """(() => {
  const shiftMs = %d;
  const RealDate = Date;
  function ShiftedDate(...parts) {
    if (!new.target) return new RealDate(RealDate.now() + shiftMs).toString();
    return Reflect.construct(RealDate, parts.length ? parts : [RealDate.now() + shiftMs], new.target);
  }
  Object.setPrototypeOf(ShiftedDate, RealDate);
  ShiftedDate.prototype = RealDate.prototype;
  ShiftedDate.now = () => RealDate.now() + shiftMs;
  window.Date = ShiftedDate;
})();"""

# How many times the page opened the camera: the only sign from outside that the watch started.
CAMERA_COUNTER_SCRIPT = """(() => {
  window.__cameraOpenings = 0;
  const media = navigator.mediaDevices;
  if (!media) return;
  const open = media.getUserMedia.bind(media);
  media.getUserMedia = constraints => {
    window.__cameraOpenings += 1;
    return open(constraints);
  };
})();"""

# Desktop Chrome on Linux has no share sheet. With this one every share is accepted, as when a person picks
# the gallery; the names of the shared files are kept for the check to read.
SHARE_SHEET_SCRIPT = """(() => {
  window.__sharedFiles = [];
  navigator.canShare = () => true;
  navigator.share = async data => {
    window.__sharedFiles.push(...(data.files || []).map(file => file.name));
  };
})();"""

# A headless browser cannot show the folder picker: it answers with a folder of the browser's private file
# system, which the app can store, ask for permission and write to like a picked one.
FOLDER_PICKER_SCRIPT = """(() => {
  window.showDirectoryPicker = async () => {
    const root = await navigator.storage.getDirectory();
    return root.getDirectoryHandle('Pajaritos', {create: true});
  };
})();"""

NO_FOLDER_PICKER_SCRIPT = """(() => {
  try {
    delete Window.prototype.showDirectoryPicker;
    delete window.showDirectoryPicker;
  } catch (error) {}
})();"""

# Every write to the page's database is reported: which store, how, and under which key. The stored state
# shows what a store holds afterwards; only this shows that a record which was already there was written again.
STORE_WRITES_SCRIPT = """(() => {
  for (const method of ['put', 'add', 'delete', 'clear']) {
    const write = IDBObjectStore.prototype[method];
    IDBObjectStore.prototype[method] = function (...parts) {
      const inRecord = this.keyPath && parts[0] ? parts[0][this.keyPath] : undefined;
      const key = method === 'delete' || !this.keyPath ? parts[method === 'delete' ? 0 : 1] : inRecord;
      window.__noteStoreWrite({store: this.name, method, key: key === undefined ? '' : String(key)});
      return write.apply(this, parts);
    };
  }
})();"""

SPACE_SCRIPT = """(() => {
  const estimate = %s;
  if (navigator.storage) navigator.storage.estimate = async () => ({...estimate});
})();"""

# Everything the page stored, as plain JSON. A Blob becomes its size, type and SHA-256; a long text (a small
# picture kept as a data URL) its length and SHA-256.
STORED_STATE_SCRIPT = """async databaseName => {
  const LONG_TEXT = 200;
  const hex = buffer => [...new Uint8Array(buffer)].map(byte => byte.toString(16).padStart(2, '0')).join('');
  const sha256 = async bytes => hex(await crypto.subtle.digest('SHA-256', bytes));
  const done = request => new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  async function plainBlob(blob) {
    try {
      const bytes = await blob.arrayBuffer();
      return {$blob: {size: blob.size, type: blob.type, bytes_read: bytes.byteLength, sha256: await sha256(bytes)}};
    } catch (error) {
      return {$blob: {size: blob.size, type: blob.type, unreadable: error.name}};
    }
  }
  async function plain(value) {
    if (value === undefined) return {$undefined: true};
    if (value === null || typeof value === 'boolean') return value;
    if (typeof value === 'number') return Number.isFinite(value) ? value : {$number: String(value)};
    if (typeof value === 'string') {
      if (value.length <= LONG_TEXT) return value;
      const digest = await sha256(new TextEncoder().encode(value));
      return {$text: {length: value.length, start: value.slice(0, 30), sha256: digest}};
    }
    if (value instanceof Blob) return plainBlob(value);
    if (value instanceof Date) return {$date: value.toISOString()};
    if (value instanceof ArrayBuffer) return {$bytes: {length: value.byteLength, sha256: await sha256(value)}};
    if (ArrayBuffer.isView(value)) return {$bytes: {length: value.byteLength, sha256: await sha256(value)}};
    if (typeof FileSystemHandle !== 'undefined' && value instanceof FileSystemHandle) {
      return {$handle: {kind: value.kind, name: value.name}};
    }
    if (value instanceof Map) return {$map: await plain([...value.entries()])};
    if (value instanceof Set) return {$set: await plain([...value.values()])};
    if (Array.isArray(value)) {
      const items = [];
      for (const item of value) items.push(await plain(item));
      return items;
    }
    const fields = {};
    for (const name of Object.keys(value)) fields[name] = await plain(value[name]);
    return fields;
  }
  async function readDatabase() {
    const known = await indexedDB.databases();
    if (!known.some(entry => entry.name === databaseName)) return null;
    const database = await done(indexedDB.open(databaseName));
    const stores = {};
    for (const name of [...database.objectStoreNames].sort()) {
      const store = database.transaction(name).objectStore(name);
      const [keys, values] = await Promise.all([done(store.getAllKeys()), done(store.getAll())]);
      const records = {};
      for (let index = 0; index < keys.length; index++) records[String(keys[index])] = await plain(values[index]);
      stores[name] = records;
    }
    const version = database.version;
    database.close();
    return {version, stores};
  }
  async function readFolder(folder, prefix) {
    const files = {};
    for await (const [name, handle] of folder.entries()) {
      if (handle.kind === 'directory') Object.assign(files, await readFolder(handle, prefix + name + '/'));
      else files[prefix + name] = (await plainBlob(await handle.getFile())).$blob;
    }
    return files;
  }
  const local = {};
  for (const key of Object.keys(localStorage).sort()) local[key] = localStorage.getItem(key);
  return {
    local_storage: local,
    database: await readDatabase(),
    cache_names: (await caches.keys()).sort(),
    private_files: await readFolder(await navigator.storage.getDirectory(), ''),
  };
}"""


class ProfileSession:
    """One browser on one profile folder, with one page. `page_errors` holds what the page threw and
    `store_writes` every write it made to its database, as {store, method, key}."""

    def __init__(self, context, page):
        self.context = context
        self.page = page
        self.page_errors = []
        self.store_writes = []
        page.on("pageerror", lambda error: self.page_errors.append(str(error)[:300]))
        page.on("crash", lambda *_: self.page_errors.append("the page crashed"))

    def close(self):
        self.context.close()

    def stored_state(self):
        return self.page.evaluate(STORED_STATE_SCRIPT, DATABASE_NAME)

    def wait(self, seconds):
        """Lets the page run, in short steps so that a run with too little memory left stops soon."""
        deadline = time.monotonic() + seconds
        while time.monotonic() < deadline:
            stop_if_memory_is_low()
            self.page.wait_for_timeout(min(500, max(1, (deadline - time.monotonic()) * 1000)))

    def wait_until(self, condition, timeout_seconds, what):
        """`condition()` is asked twice a second; the answer that is true is returned."""
        deadline = time.monotonic() + timeout_seconds
        while True:
            answer = condition()
            if answer:
                return answer
            if time.monotonic() > deadline:
                raise TimeoutError(f"after {timeout_seconds} s: {what}")
            self.wait(0.5)


def open_profile(playwright, profile_dir, *, clock_ms, camera_file, downloads_dir, has_share_sheet=False,
                 has_folder_picker=False, space=None):
    """Starts Chrome on `profile_dir`. `clock_ms` is the time the page reads now; `camera_file` is what the
    camera shows, over and over; `space` is the room the browser reports (see PLENTY_OF_SPACE)."""
    wait_for_memory()
    context = playwright.chromium.launch_persistent_context(
        str(profile_dir), headless=True, channel="chrome", viewport=PHONE_VIEWPORT, locale=LOCALE,
        timezone_id=TIME_ZONE, user_agent=ANDROID_USER_AGENT, permissions=["camera"], service_workers="block",
        accept_downloads=True, downloads_path=str(downloads_dir),
        # No graphics card: the test computer's card is busy with other work.
        env={**os.environ, "CUDA_VISIBLE_DEVICES": ""},
        args=["--autoplay-policy=no-user-gesture-required", "--use-fake-ui-for-media-stream",
              "--use-fake-device-for-media-stream", f"--use-file-for-fake-video-capture={camera_file}"])
    context.add_init_script(CLOCK_SCRIPT % (clock_ms - time.time() * 1000))
    context.add_init_script(CAMERA_COUNTER_SCRIPT)
    context.add_init_script(FOLDER_PICKER_SCRIPT if has_folder_picker else NO_FOLDER_PICKER_SCRIPT)
    context.add_init_script(SPACE_SCRIPT % json.dumps(space or PLENTY_OF_SPACE))
    if has_share_sheet:
        context.add_init_script(SHARE_SHEET_SCRIPT)
    page = context.pages[0] if context.pages else context.new_page()
    session = ProfileSession(context, page)
    context.expose_binding("__noteStoreWrite", lambda _source, write: session.store_writes.append(write))
    context.add_init_script(STORE_WRITES_SCRIPT)
    return session
