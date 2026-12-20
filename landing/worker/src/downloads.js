// Stream versioned binaries from R2. No user-supplied filename reaches the bucket.
import { checksumList, downloadCatalog, downloadPrefix } from "./download-catalog.js";
import manifest from "./downloads.json" with { type: "json" };

export { downloadPrefix };
const catalog = downloadCatalog(manifest);

// A single byte range is enough for a paused download. Clamp its last byte to the end of the file.
function rangeFor(header, size) {
  const match = /^bytes=(\d*)-(\d*)$/i.exec(header.trim());
  if (!match || (!match[1] && !match[2])) return;
  const first = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]));
  const last = match[1] && match[2] ? Math.min(size - 1, Number(match[2])) : size - 1;
  if (!Number.isSafeInteger(first) || first < 0 || first > last) return;
  return { offset: first, length: last - first + 1 };
}

function validObject(object, entry) {
  if (object.size !== entry.bytes) return false;
  const checksum = object.checksums?.sha256;
  if (checksum) {
    const hex = Array.from(new Uint8Array(checksum), (byte) => byte.toString(16).padStart(2, "0")).join("");
    if (hex !== entry.sha256) return false;
  }
  const tag = object.customMetadata?.sha256;
  // Size alone cannot identify a package. Reject an unverified upload, even for a range or metadata request.
  if (tag !== undefined && tag !== entry.sha256) return false;
  return !!checksum || tag === entry.sha256;
}

function unavailable() {
  return new Response(null, { status: 503, headers: { "Cache-Control": "no-store", "Retry-After": "60" } });
}

export async function serveDownload(request, bucket, entries = catalog) {
  const name = new URL(request.url).pathname.slice(downloadPrefix.length);
  const entry = entries.get(name);
  const sums = name === "SHA256SUMS" && entries.size;
  if (!entry && !sums) return new Response(null, { status: 404 });
  if (request.method !== "GET" && request.method !== "HEAD") {
    return new Response(null, { status: 405, headers: { Allow: "GET, HEAD" } });
  }
  const head = request.method === "HEAD";
  const headers = new Headers({
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'",
  });
  if (sums) {
    const text = checksumList(entries);
    headers.set("Cache-Control", "no-cache");
    headers.set("Content-Type", "text/plain; charset=utf-8");
    headers.set("Content-Length", String(text.length));
    return new Response(head ? null : text, { headers });
  }
  if (!bucket) return unavailable();
  const etag = '"' + entry.sha256 + '"';
  const requested = request.headers.get("Range");
  const ifRange = request.headers.get("If-Range");
  let range;
  if (!head && requested && (!ifRange || ifRange === etag)) {
    range = rangeFor(requested, entry.bytes);
    if (!range) {
      return new Response(null, {
        status: 416,
        headers: { "Content-Range": "bytes */" + entry.bytes, "Accept-Ranges": "bytes" },
      });
    }
  }
  try {
    const object = head
      ? await bucket.head(entry.key)
      : await bucket.get(entry.key, range ? { range } : {});
    if (!object) return new Response(null, { status: 404, headers: { "Cache-Control": "no-store" } });
    if (!validObject(object, entry) || (!head && !object.body)) {
      await object.body?.cancel();
      return unavailable();
    }
    headers.set("Content-Type", entry.type);
    headers.set("Content-Disposition", 'attachment; filename="' + name + '"');
    headers.set("Accept-Ranges", "bytes");
    headers.set("Cache-Control", "public, max-age=86400, immutable, no-transform");
    headers.set("ETag", etag);
    headers.set("Content-Length", String(range?.length ?? entry.bytes));
    if (range) {
      const end = range.offset + range.length - 1;
      headers.set("Content-Range", "bytes " + range.offset + "-" + end + "/" + entry.bytes);
    }
    return new Response(head ? null : object.body, { status: range ? 206 : 200, headers });
  } catch {
    return unavailable();
  }
}
