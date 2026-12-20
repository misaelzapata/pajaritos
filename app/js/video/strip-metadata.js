// Metadata removal for outgoing photos and videos.
import { $ } from "../core/dom.js";
import { ROTATION_MATRIX, fourCC, rotateBox, stripBox, stripMp4 } from "./mp4.js";
import { stripWebm, stripWebmBytes } from "./webm.js";
// WebKit can persist sliced Blobs as whole backing pieces, duplicating headers and breaking playback after reload.
// Copy complete header pieces into memory for metadata removal and rotation, then append untouched recording pieces.
export async function videoForStorage(chunks, mimeType, rotationDegrees) {
  const rawBlob = new Blob(chunks, { type: mimeType }),
    shouldStrip = !$("setting-keep-metadata").checked,
    appliedRotationDegrees = ROTATION_MATRIX[rotationDegrees] && rotationDegrees ? rotationDegrees : 0;
  if (!shouldStrip && !appliedRotationDegrees) return { blob: rawBlob, metadataStripped: false };
  try {
    const signatureBytes = new Uint8Array(await rawBlob.slice(0, 8).arrayBuffer());
    const isMp4 = fourCC(new DataView(signatureBytes.buffer), 4) === "ftyp",
      isWebm =
        signatureBytes[0] === 0x1a &&
        signatureBytes[1] === 0x45 &&
        signatureBytes[2] === 0xdf &&
        signatureBytes[3] === 0xa3;
    // how much of the start holds what changes: an MP4's header boxes (before its first fragment), a WebM's first 64 KB
    let headerEndBytes = isWebm && shouldStrip ? Math.min(rawBlob.size, 1 << 16) : 0;
    if (isMp4)
      for (let offsetBytes = 0, boxCount = 0; offsetBytes + 8 <= rawBlob.size;) {
        if (++boxCount > 5000) return { blob: rawBlob, metadataStripped: false };
        const headerView = new DataView(await rawBlob.slice(offsetBytes, offsetBytes + 16).arrayBuffer()),
          boxType = fourCC(headerView, 4);
        let boxBytes = headerView.getUint32(0);
        if (boxBytes === 1) boxBytes = Number(headerView.getBigUint64(8));
        else if (boxBytes === 0) boxBytes = rawBlob.size - offsetBytes;
        if (boxType === "moof") break;
        if (boxBytes < (headerView.getUint32(0) === 1 ? 16 : 8) || offsetBytes + boxBytes > rawBlob.size)
          return { blob: rawBlob, metadataStripped: false };
        if (["moov", "udta", "meta", "uuid"].includes(boxType)) headerEndBytes = offsetBytes + boxBytes;
        offsetBytes += boxBytes;
      }
    if (!headerEndBytes) return { blob: rawBlob, metadataStripped: false };
    let chunkCount = 0,
      chunkBytes = 0;
    while (chunkCount < chunks.length && chunkBytes < headerEndBytes) chunkBytes += chunks[chunkCount++].size;
    const headerBytes = new Uint8Array(await new Blob(chunks.slice(0, chunkCount)).arrayBuffer());
    let isStripped = false;
    if (isMp4) {
      const view = new DataView(headerBytes.buffer);
      for (let boxOffsetBytes = 0; boxOffsetBytes + 8 <= headerEndBytes;) {
        let boxBytes = view.getUint32(boxOffsetBytes);
        const boxType = fourCC(view, boxOffsetBytes + 4);
        if (boxBytes === 1) boxBytes = Number(view.getBigUint64(boxOffsetBytes + 8));
        else if (boxBytes === 0) boxBytes = headerEndBytes - boxOffsetBytes;
        if (boxBytes < 8 || boxOffsetBytes + boxBytes > headerBytes.length) break;
        if (boxType === "moov" && appliedRotationDegrees)
          rotateBox(
            view,
            boxOffsetBytes,
            boxOffsetBytes + boxBytes,
            (previousRotationDegrees) => (previousRotationDegrees + appliedRotationDegrees) % 360,
          );
        if (shouldStrip && ["moov", "udta", "meta", "uuid"].includes(boxType)) {
          stripBox(view, boxOffsetBytes, boxOffsetBytes + boxBytes);
          isStripped = true;
        }
        boxOffsetBytes += boxBytes;
      }
    } else {
      stripWebmBytes(headerBytes.subarray(0, headerEndBytes), rawBlob.size);
      isStripped = true;
    }
    return {
      blob: new Blob([headerBytes, ...chunks.slice(chunkCount)], { type: mimeType }),
      metadataStripped: isStripped,
    };
  } catch (error) {
    console.warn("video:", error);
  }
  return { blob: rawBlob, metadataStripped: false };
}
// Strip MP4 timestamps and replace udta, meta and uuid metadata boxes with equal-size free padding.
// Blank WebM app names, title and date in place so offsets remain unchanged. Canvas JPEGs already omit metadata.
// Every export path removes metadata unless keepMetadata is enabled. Multivista strips its copy during conversion.
export async function stripMetadata(blob) {
  // keepMetadata preserves device metadata for exports.
  if ($("setting-keep-metadata").checked) return blob;
  try {
    const signatureBytes = new Uint8Array(await blob.slice(0, 8).arrayBuffer());
    if (blob.type === "image/jpeg" && signatureBytes[0] === 0xff && signatureBytes[1] === 0xd8) return blob;
    if (String.fromCharCode(...signatureBytes.slice(4, 8)) === "ftyp") return await stripMp4(blob);
    if (
      signatureBytes[0] === 0x1a &&
      signatureBytes[1] === 0x45 &&
      signatureBytes[2] === 0xdf &&
      signatureBytes[3] === 0xa3
    )
      return await stripWebm(blob);
  } catch (error) {
    console.warn("metadata:", error);
  }
  // A failed or unknown video header cannot authorize handing out the uncleaned original.
  return null;
}
