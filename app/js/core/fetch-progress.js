// Model and finder downloads that count their bytes as they arrive.
import { localizedError } from "../i18n/i18n.js";

// Progress reaches the screen at most this often, and never within the first interval: a file the device already
// holds usually arrives before then, so it shows nothing.
export const PROGRESS_INTERVAL_MS = 333;

// A compressed response's Content-Length counts the encoded bytes, not the ones the reader receives.
function expectedBytes(response) {
  const encoding = response.headers.get("Content-Encoding"),
    length = Number(response.headers.get("Content-Length"));
  return (!encoding || encoding === "identity") && length > 0 ? length : null;
}

function joinChunks(chunks, byteCount) {
  const bytes = new Uint8Array(byteCount);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  return bytes;
}

// The whole body. onBytes(receivedBytes, totalBytes) runs after each chunk; totalBytes is null when the size is
// unknown. A known size fills one buffer as the chunks arrive, so a large model is never held twice.
export async function readWithProgress(response, onBytes) {
  const totalBytes = expectedBytes(response),
    buffer = totalBytes && new Uint8Array(totalBytes),
    chunks = [],
    reader = response.body.getReader();
  let receivedBytes = 0;
  for (;;) {
    const { done, value: chunk } = await reader.read();
    if (done) break;
    if (buffer && receivedBytes + chunk.length > totalBytes) throw localizedError("error.incompleteDownload");
    if (buffer) buffer.set(chunk, receivedBytes);
    else chunks.push(chunk);
    receivedBytes += chunk.length;
    onBytes(receivedBytes, totalBytes);
  }
  if (buffer && receivedBytes < totalBytes) throw localizedError("error.incompleteDownload");
  return buffer || joinChunks(chunks, receivedBytes);
}

// Files read together, shown as one download: onReport({ receivedBytes, totalBytes }) at most once per
// PROGRESS_INTERVAL_MS, then onReport(null) at end() if anything was shown. A finished file counts the bytes that
// came; while an unfinished file's size is unknown, so is the total (null).
export function createDownloadMeter(onReport = () => {}, now = Date.now) {
  const files = [];
  let reportedAt = now(),
    hasReported = false,
    hasEnded = false;
  function reportIfDue() {
    if (hasEnded || now() - reportedAt < PROGRESS_INTERVAL_MS) return;
    reportedAt = now();
    hasReported = true;
    const isSizeKnown = files.every((file) => file.isFinished || file.totalBytes);
    onReport({
      receivedBytes: files.reduce((sum, file) => sum + file.receivedBytes, 0),
      totalBytes: isSizeKnown
        ? files.reduce((sum, file) => sum + (file.isFinished ? file.receivedBytes : file.totalBytes), 0)
        : null,
    });
  }
  return {
    // One file's counter: update(receivedBytes, totalBytes) as its bytes arrive, finish() once all of them have.
    track() {
      const file = { receivedBytes: 0, totalBytes: null, isFinished: false };
      files.push(file);
      return {
        update(receivedBytes, totalBytes) {
          file.receivedBytes = receivedBytes;
          file.totalBytes = totalBytes;
          reportIfDue();
        },
        finish() {
          file.isFinished = true;
        },
      };
    },
    // No report follows, not even from a file still arriving after another one failed.
    end() {
      if (hasReported && !hasEnded) onReport(null);
      hasEnded = true;
    },
  };
}

// The bytes at url, counted by meter from the request on, so the total stays unknown until this file's size is.
export async function fetchWithProgress(url, meter, init) {
  const file = meter.track(),
    response = await fetch(url, init);
  if (!response.ok) throw new Error(`${url}: ${response.status}`);
  const bytes = await readWithProgress(response, file.update);
  file.finish();
  return bytes;
}

// The service worker answers the page from its caches only once it controls the page.
async function isKeptOnDevice(url) {
  try {
    return !!(globalThis.navigator?.serviceWorker?.controller && (await caches.match(url)));
  } catch (error) {
    return false;
  }
}

// Models and runtime files use immutable names. Reuse an HTTP cache entry even while the worker is installing.
// A file the worker already keeps stays out of the meter so a later start shows no download.
async function fetchModelFile(url, meter) {
  return fetchWithProgress(url, (await isKeptOnDevice(url)) ? createDownloadMeter() : meter, { cache: "force-cache" });
}

// Files of the app downloaded together and shown as one download through onDownloadProgress (see
// createDownloadMeter). Returns their bytes in the order of urls.
export async function fetchModelFiles(urls, onDownloadProgress) {
  const meter = createDownloadMeter(onDownloadProgress);
  try {
    return await Promise.all(urls.map((url) => fetchModelFile(url, meter)));
  } finally {
    meter.end();
  }
}
