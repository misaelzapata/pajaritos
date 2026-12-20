// Filming time from bounded MP4 metadata reads and file dates.
import { openVideo } from "./frame-sampler.js";

const MP4_EPOCH_MS = -2082844800000;
const EARLIEST_MS = 946684800000;
const READ_LIMIT_BYTES = 4 * 1024 * 1024;

function boxAt(view, offset) {
  if (offset + 8 > view.byteLength) return null;
  const type = String.fromCharCode(...new Uint8Array(view.buffer, view.byteOffset + offset + 4, 4));
  let size = view.getUint32(offset),
    header = 8;
  if (size === 1) {
    if (offset + 16 > view.byteLength) return null;
    size = Number(view.getBigUint64(offset + 8));
    header = 16;
  }
  if (size !== 0 && (!Number.isSafeInteger(size) || size < header)) return null;
  return { type, size, header };
}

// A moov prefix is sufficient: mvhd precedes the potentially large track sample tables.
export function parseFilmedAt(buffer, nowMs = Date.now()) {
  const view = new DataView(buffer);
  function walk(start, end, inMovie = false) {
    for (let offset = start; offset + 8 <= end;) {
      const box = boxAt(view, offset);
      if (!box) return null;
      const boxEnd = offset + (box.size || end - offset);
      if (box.type === "moov" && !inMovie) return walk(offset + box.header, Math.min(end, boxEnd), true);
      if (box.type === "mvhd" && inMovie) {
        const payload = offset + box.header;
        if (payload + 4 > Math.min(end, boxEnd)) return null;
        const version = view.getUint8(payload),
          timeBytes = version === 1 ? 8 : 4;
        if (version > 1 || payload + 4 + timeBytes > Math.min(end, boxEnd)) return null;
        const seconds = version === 1 ? Number(view.getBigUint64(payload + 4)) : view.getUint32(payload + 4);
        const timestamp = MP4_EPOCH_MS + seconds * 1000;
        return timestamp > EARLIEST_MS && timestamp <= nowMs ? timestamp : null;
      }
      if (boxEnd > end) return null;
      offset = boxEnd;
    }
    return null;
  }
  return walk(0, view.byteLength);
}

async function movieTime(file, signal) {
  let remaining = READ_LIMIT_BYTES;
  async function read(start, length) {
    signal?.throwIfAborted();
    const bytes = await file.slice(start, Math.min(file.size, start + length, start + remaining)).arrayBuffer();
    remaining -= bytes.byteLength;
    signal?.throwIfAborted();
    return bytes;
  }
  for (let offset = 0; offset + 8 <= file.size && remaining >= 16;) {
    const box = boxAt(new DataView(await read(offset, 16)), 0);
    if (!box) break;
    const size = box.size || file.size - offset;
    if (size < box.header || size > file.size - offset) break;
    if (box.type === "moov") return parseFilmedAt(await read(offset, size));
    // Skip media bytes by their declared box size, including a moov after mdat.
    offset += size;
  }
  return null;
}

export async function filmedAt(file, { signal, durationSeconds } = {}) {
  signal?.throwIfAborted();
  let timestamp;
  try {
    timestamp = await movieTime(file, signal);
  } catch (error) {
    signal?.throwIfAborted();
  }
  if (timestamp != null) return timestamp;
  if (Number.isFinite(file.lastModified) && file.lastModified > 0) {
    let video;
    try {
      if (!Number.isFinite(durationSeconds)) {
        video = await openVideo(file, { signal });
        durationSeconds = video.durationSeconds;
      }
      if (durationSeconds > 0) return file.lastModified - durationSeconds * 1000;
    } catch (error) {
      signal?.throwIfAborted();
    } finally {
      video?.close();
    }
  }
  signal?.throwIfAborted();
  return Date.now();
}
