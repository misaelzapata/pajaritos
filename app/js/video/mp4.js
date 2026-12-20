// MP4 container parsing and rewriting.
export function fourCC(view, offsetBytes) {
  return String.fromCharCode(
    view.getUint8(offsetBytes),
    view.getUint8(offsetBytes + 1),
    view.getUint8(offsetBytes + 2),
    view.getUint8(offsetBytes + 3),
  );
}
// Strip the MP4 box at offsetBytes and return its ending byte offset.
export function stripBox(view, offsetBytes, endBytes) {
  let boxBytes = view.getUint32(offsetBytes),
    headerBytes = 8;
  const boxType = fourCC(view, offsetBytes + 4);
  if (boxBytes === 1) {
    boxBytes = Number(view.getBigUint64(offsetBytes + 8));
    headerBytes = 16;
  } else if (boxBytes === 0) boxBytes = endBytes - offsetBytes;
  if (boxBytes < headerBytes || offsetBytes + boxBytes > endBytes || endBytes > view.byteLength)
    throw new RangeError("Invalid MP4 box length");
  // 'free'
  if (boxType === "udta" || boxType === "meta" || boxType === "uuid") {
    view.setUint32(offsetBytes + 4, 0x66726565);
    for (let byteIndex = offsetBytes + headerBytes; byteIndex < offsetBytes + boxBytes; byteIndex++)
      view.setUint8(byteIndex, 0);
  } else if (boxType === "mvhd" || boxType === "tkhd" || boxType === "mdhd") {
    // A short field would overwrite the next box header and hide it from the metadata walk.
    const timestampBytes = view.getUint8(offsetBytes + headerBytes) === 1 ? 16 : 8;
    if (headerBytes + 4 + timestampBytes > boxBytes) throw new RangeError("Incomplete MP4 timestamps");
    for (let byteIndex = 0; byteIndex < timestampBytes; byteIndex++)
      view.setUint8(offsetBytes + headerBytes + 4 + byteIndex, 0);
  } else if (boxType === "stsd")
    // video sample entries: blank the encoder's name
    for (let entryOffsetBytes = offsetBytes + headerBytes + 8; entryOffsetBytes + 8 <= offsetBytes + boxBytes;) {
      const entryBytes = view.getUint32(entryOffsetBytes);
      if (entryBytes < 8 || entryOffsetBytes + entryBytes > offsetBytes + boxBytes)
        throw new RangeError("Invalid MP4 sample size");
      if (["avc1", "avc3", "hvc1", "hev1", "vp08", "vp09", "av01", "mp4v"].includes(fourCC(view, entryOffsetBytes + 4))) {
        if (entryBytes < 82) throw new RangeError("Incomplete MP4 video sample entry");
        for (let byteIndex = 50; byteIndex < 82; byteIndex++) view.setUint8(entryOffsetBytes + byteIndex, 0);
      }
      entryOffsetBytes += entryBytes;
    }
  else if (["moov", "trak", "mdia", "minf", "stbl", "edts", "mvex", "dinf"].includes(boxType))
    for (let childOffsetBytes = offsetBytes + headerBytes; childOffsetBytes + 8 <= offsetBytes + boxBytes;)
      childOffsetBytes = stripBox(view, childOffsetBytes, offsetBytes + boxBytes);
  return offsetBytes + boxBytes;
}
export async function stripMp4(blob) {
  const changes = [];
  let offsetBytes = 0,
    boxCount = 0;
  while (offsetBytes + 8 <= blob.size) {
    if (++boxCount > 5000) return null;
    const headerView = new DataView(await blob.slice(offsetBytes, offsetBytes + 16).arrayBuffer()),
      boxType = fourCC(headerView, 4);
    let boxBytes = headerView.getUint32(0);
    if (boxBytes === 1) boxBytes = Number(headerView.getBigUint64(8));
    else if (boxBytes === 0) boxBytes = blob.size - offsetBytes;
    // fragments carry no metadata: everything that does comes before them
    if (boxType === "moof") break;
    if (boxBytes < (headerView.getUint32(0) === 1 ? 16 : 8) || offsetBytes + boxBytes > blob.size) return null;
    if (["moov", "udta", "meta", "uuid"].includes(boxType)) {
      if (boxBytes >= 64e6) return null;
      const buffer = await blob.slice(offsetBytes, offsetBytes + boxBytes).arrayBuffer();
      stripBox(new DataView(buffer), 0, boxBytes);
      changes.push([offsetBytes, buffer]);
    }
    offsetBytes += boxBytes;
  }
  if (!changes.length) return blob;
  const chunks = [];
  let copiedUntilBytes = 0;
  for (const [changeOffsetBytes, buffer] of changes) {
    chunks.push(blob.slice(copiedUntilBytes, changeOffsetBytes), buffer);
    copiedUntilBytes = changeOffsetBytes + buffer.byteLength;
  }
  chunks.push(blob.slice(copiedUntilBytes));
  return new Blob(chunks, { type: blob.type });
}
// The video track matrix in tkhd includes the sensor-to-display rotation. Add the app rotation to that value
// rather than replacing it, so video orientation matches canvas photos. Only the 36 matrix bytes change.
export const ROTATION_MATRIX = {
  0: [1, 0, 0, 0, 1, 0, 0, 0, 1],
  90: [0, 1, 0, -1, 0, 0, "h", 0, 1],
  180: [-1, 0, 0, 0, -1, 0, "w", "h", 1],
  270: [0, -1, 0, 1, 0, 0, 0, "w", 1],
};
// rotationFor maps the previous rotation to the absolute rotation for a video track with dimensions.
export function rotateBox(view, offsetBytes, endBytes, rotationFor) {
  let boxBytes = view.getUint32(offsetBytes),
    headerBytes = 8;
  const boxType = fourCC(view, offsetBytes + 4);
  if (boxBytes === 1) {
    boxBytes = Number(view.getBigUint64(offsetBytes + 8));
    headerBytes = 16;
  } else if (boxBytes === 0) boxBytes = endBytes - offsetBytes;
  if (boxBytes < headerBytes || offsetBytes + boxBytes > endBytes || endBytes > view.byteLength)
    throw new RangeError("Invalid MP4 rotation box");
  if (boxType === "tkhd") {
    const version = view.getUint8(offsetBytes + headerBytes),
      matrixOffsetBytes = offsetBytes + headerBytes + (version === 1 ? 52 : 40);
    if (version > 1 || matrixOffsetBytes + 44 > offsetBytes + boxBytes)
      throw new RangeError("Incomplete MP4 rotation matrix or dimensions");
    const widthPx = view.getUint32(matrixOffsetBytes + 36) / 65536,
      heightPx = view.getUint32(matrixOffsetBytes + 40) / 65536;
    if (widthPx && heightPx) {
      // the turn already there (a b / c d)
      const cosine = view.getInt32(matrixOffsetBytes) / 65536,
        sine = view.getInt32(matrixOffsetBytes + 4) / 65536;
      const previousRotationDegrees =
          (((Math.round((Math.atan2(sine, cosine) * 180) / Math.PI / 90) * 90) % 360) + 360) % 360,
        rotationDegrees = rotationFor(previousRotationDegrees);
      // a b u / c d v / tx ty w
      ROTATION_MATRIX[rotationDegrees].forEach((entry, entryIndex) => {
        const value = entry === "w" ? widthPx : entry === "h" ? heightPx : entry;
        view.setInt32(matrixOffsetBytes + 4 * entryIndex, Math.round(value * (entryIndex % 3 === 2 ? 2 ** 30 : 65536)));
      });
    }
  } else if (boxType === "moov" || boxType === "trak")
    for (let childOffsetBytes = offsetBytes + headerBytes; childOffsetBytes + 8 <= offsetBytes + boxBytes;)
      childOffsetBytes = rotateBox(view, childOffsetBytes, offsetBytes + boxBytes, rotationFor);
  return offsetBytes + boxBytes;
}
export async function rotateMp4(blob, rotationFor) {
  try {
    let offsetBytes = 0,
      boxCount = 0;
    if (fourCC(new DataView(await blob.slice(0, 8).arrayBuffer()), 4) !== "ftyp") return blob;
    while (offsetBytes + 8 <= blob.size && boxCount++ < 5000) {
      const headerView = new DataView(await blob.slice(offsetBytes, offsetBytes + 16).arrayBuffer()),
        boxType = fourCC(headerView, 4);
      let boxBytes = headerView.getUint32(0);
      if (boxBytes === 1) boxBytes = Number(headerView.getBigUint64(8));
      else if (boxBytes === 0) boxBytes = blob.size - offsetBytes;
      if (boxBytes < (headerView.getUint32(0) === 1 ? 16 : 8) || offsetBytes + boxBytes > blob.size) break;
      if (boxType === "moov" && boxBytes < 64e6) {
        const buffer = await blob.slice(offsetBytes, offsetBytes + boxBytes).arrayBuffer();
        let rotated = false;
        rotateBox(new DataView(buffer), 0, boxBytes, (previous) => {
          rotated = true;
          return rotationFor(previous);
        });
        if (!rotated) return blob;
        return new Blob([blob.slice(0, offsetBytes), buffer, blob.slice(offsetBytes + boxBytes)], { type: blob.type });
      }
      offsetBytes += boxBytes;
    }
  } catch (error) {
    console.warn("turn:", error);
  }
  return blob;
}
function topLevelBoxes(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength),
    boxes = [];
  for (let offsetBytes = 0; offsetBytes + 8 <= bytes.length && boxes.length < 50;) {
    let boxBytes = view.getUint32(offsetBytes);
    const boxType = fourCC(view, offsetBytes + 4);
    if (boxBytes === 1 && offsetBytes + 16 <= bytes.length) boxBytes = Number(view.getBigUint64(offsetBytes + 8));
    if (boxBytes < 8) break;
    boxes.push([boxType, offsetBytes, boxBytes]);
    if (boxType === "moof" || boxType === "mdat") break;
    offsetBytes += boxBytes;
  }
  return boxes;
}
// Metadata and rotation edits stop before the first media fragment. A later or unknown
// boundary keeps the visit on the whole-file upload path.
export function hasMovieFragment(bytes) {
  const boxes = topLevelBoxes(bytes);
  return boxes[0]?.[0] === "ftyp" && boxes.some(([type]) => type === "moov") && boxes.at(-1)?.[0] === "moof";
}
// For a video with duplicate headers, locate its final cleaned and rotated copy and the preceding ftyp box.
export function findDoubleHeader(bytes) {
  const boxes = topLevelBoxes(bytes),
    movieBoxes = boxes.filter((box) => box[0] === "moov"),
    fileTypeBox = boxes[0] && boxes[0][0] === "ftyp" ? boxes[0] : null;
  return fileTypeBox && movieBoxes.length > 1
    ? { ftyp: fileTypeBox, dataOffset: movieBoxes[movieBoxes.length - 1][1], n: movieBoxes.length }
    : null;
}
// Return repair byte ranges for a fragmented MP4, or null when no repair is needed.
// WebKit can store sliced Blobs as whole backing pieces, producing duplicate headers or complete repeated copies.
// Keep the first ftyp and the last cleaned, rotated copy from moov to the end. If it lacks earlier fragments,
// keep each moof and matching mdat once, choosing the latest copy and ordering by sequence number.
export function repairPlan(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength),
    boxes = [];
  for (let offsetBytes = 0; offsetBytes + 8 <= bytes.length && boxes.length < 20000;) {
    let boxBytes = view.getUint32(offsetBytes);
    const boxType = fourCC(view, offsetBytes + 4);
    if (boxBytes === 1 && offsetBytes + 16 <= bytes.length) boxBytes = Number(view.getBigUint64(offsetBytes + 8));
    else if (boxBytes === 0) boxBytes = bytes.length - offsetBytes;
    if (boxBytes < 8 || offsetBytes + boxBytes > bytes.length) break;
    boxes.push([boxType, offsetBytes, boxBytes]);
    offsetBytes += boxBytes;
  }
  const boxTypes = boxes.map((box) => box[0]),
    fileTypeBox = boxes[boxTypes.indexOf("ftyp")];
  // not a fragmented MP4: left as it is
  if (!fileTypeBox || !boxTypes.includes("moof")) return null;
  let movieBox = null;
  for (
    let boxIndex = boxTypes.lastIndexOf("ftyp");
    boxIndex < boxes.length && boxes[boxIndex][0] !== "moof";
    boxIndex++
  )
    if (boxes[boxIndex][0] === "moov") movieBox = boxes[boxIndex];
  if (!movieBox) for (const box of boxes) if (box[0] === "moov") movieBox = box;
  if (!movieBox) return null;
  const fragmentsBySequence = new Map(),
    fragmentSequences = [];
  for (let boxIndex = 0; boxIndex + 1 < boxes.length; boxIndex++)
    if (boxes[boxIndex][0] === "moof" && boxes[boxIndex + 1][0] === "mdat") {
      const sequence = view.getUint32(boxes[boxIndex][1] + 20);
      fragmentSequences.push(sequence);
      fragmentsBySequence.set(sequence, [boxes[boxIndex], boxes[boxIndex + 1]]);
    }
  // a copy with its fragments' numbers repeated is not a layout this knows: left as it is rather than cut short
  const lastFileTypeIndex = boxTypes.lastIndexOf("ftyp"),
    lastCopyFragmentCount = boxTypes.slice(lastFileTypeIndex).filter((boxType) => boxType === "moof").length;
  if (fragmentsBySequence.size < lastCopyFragmentCount) return null;
  const isComplete =
    boxTypes.filter((boxType) => boxType === "ftyp").length === 1 &&
    boxTypes.filter((boxType) => boxType === "moov").length === 1 &&
    fragmentSequences.length === fragmentsBySequence.size &&
    fragmentSequences.every(
      (sequence, sequenceIndex) => !sequenceIndex || sequence > fragmentSequences[sequenceIndex - 1],
    );
  if (isComplete) return null;
  // When the last copy has every fragment, preserve its bytes from moov to the end after the first ftyp.
  const lastCopySequences = new Set();
  for (let boxIndex = Math.max(lastFileTypeIndex, 0); boxIndex + 1 < boxes.length; boxIndex++)
    if (boxes[boxIndex][0] === "moof") lastCopySequences.add(view.getUint32(boxes[boxIndex][1] + 20));
  if ([...fragmentsBySequence.keys()].every((sequence) => lastCopySequences.has(sequence)))
    return [
      [fileTypeBox[1], fileTypeBox[1] + fileTypeBox[2]],
      [movieBox[1], bytes.length],
    ];
  // otherwise each fragment once, by its number, its last copy
  const ranges = [
    [fileTypeBox[1], fileTypeBox[1] + fileTypeBox[2]],
    [movieBox[1], movieBox[1] + movieBox[2]],
  ];
  for (const sequence of [...fragmentsBySequence.keys()].sort(
    (firstSequence, secondSequence) => firstSequence - secondSequence,
  )) {
    const [fragmentBox, mediaDataBox] = fragmentsBySequence.get(sequence);
    ranges.push(
      [fragmentBox[1], fragmentBox[1] + fragmentBox[2]],
      [mediaDataBox[1], mediaDataBox[1] + mediaDataBox[2]],
    );
  }
  return ranges;
}
export function dropFirstHeader(bytes) {
  const doubleHeader = findDoubleHeader(bytes.subarray(0, 1 << 16));
  if (!doubleHeader) return bytes;
  const repairedBytes = new Uint8Array(doubleHeader.ftyp[2] + bytes.length - doubleHeader.dataOffset);
  repairedBytes.set(bytes.subarray(0, doubleHeader.ftyp[2]));
  repairedBytes.set(bytes.subarray(doubleHeader.dataOffset), doubleHeader.ftyp[2]);
  return repairedBytes;
}
// Return frame-start seconds relative to the first frame as t, with real indicating per-frame durations.
// Read moov and moof bodies, skipping video payloads; return null for non-MP4 or missing timing data.
// Storage-read failures reject; measureFreeze treats those as unavailable timing data.
export async function mp4FrameTimes(videoBlob) {
  if (fourCC(new DataView(await videoBlob.slice(0, 8).arrayBuffer()), 4) !== "ftyp") return null;
  const eachChildBox = (dataView, startOffset, endOffset, handleBox) => {
    for (let boxOffset = startOffset; boxOffset + 8 <= endOffset;) {
      let boxBytes = dataView.getUint32(boxOffset),
        headerBytes = 8;
      if (boxBytes === 1) {
        boxBytes = Number(dataView.getBigUint64(boxOffset + 8));
        headerBytes = 16;
      } else if (boxBytes === 0) boxBytes = endOffset - boxOffset;
      if (boxBytes < headerBytes || boxOffset + boxBytes > endOffset) return;
      handleBox(fourCC(dataView, boxOffset + 4), boxOffset + headerBytes, boxOffset + boxBytes);
      boxOffset += boxBytes;
    }
  };
  let fileOffset = 0,
    boxCount = 0,
    timescale = 0,
    videoTrackId = -1,
    endTimeTicks = 0,
    hasFrameDurations = false,
    invalidRun = false;
  // Even a ten-minute part at 240 fps needs only 144,000 frame times. Each encoded frame takes at least one byte.
  const frameLimit = Math.min(600 * 240, videoBlob.size);
  const frameTimesTicks = [],
    trackDefaultDurations = {};
  while (fileOffset + 8 <= videoBlob.size && boxCount++ < 50000) {
    const headerView = new DataView(await videoBlob.slice(fileOffset, fileOffset + 16).arrayBuffer()),
      boxType = fourCC(headerView, 4);
    let boxBytes = headerView.getUint32(0);
    if (boxBytes === 1) boxBytes = Number(headerView.getBigUint64(8));
    else if (boxBytes === 0) boxBytes = videoBlob.size - fileOffset;
    if (boxBytes < 8) break;
    if ((boxType === "moov" || boxType === "moof") && boxBytes < 16e6) {
      const dataView = new DataView(await videoBlob.slice(fileOffset, fileOffset + boxBytes).arrayBuffer());
      if (boxType === "moov")
        eachChildBox(dataView, 8, boxBytes, (movieChildType, movieChildOffset, movieChildEnd) => {
          if (movieChildType === "trak") {
            let trackId = 0,
              isVideoTrack = false,
              trackTimescale = 0;
            eachChildBox(
              dataView,
              movieChildOffset,
              movieChildEnd,
              (trackChildType, trackChildOffset, trackChildEnd) => {
                if (trackChildType === "tkhd")
                  trackId = dataView.getUint32(
                    trackChildOffset + (dataView.getUint8(trackChildOffset) === 1 ? 20 : 12),
                  );
                else if (trackChildType === "mdia")
                  eachChildBox(dataView, trackChildOffset, trackChildEnd, (mediaChildType, mediaChildOffset) => {
                    if (mediaChildType === "hdlr") isVideoTrack = fourCC(dataView, mediaChildOffset + 8) === "vide";
                    else if (mediaChildType === "mdhd")
                      trackTimescale = dataView.getUint32(
                        mediaChildOffset + (dataView.getUint8(mediaChildOffset) === 1 ? 20 : 12),
                      );
                  });
              },
            );
            if (isVideoTrack && videoTrackId < 0) {
              videoTrackId = trackId;
              timescale = trackTimescale;
            }
          } else if (movieChildType === "mvex")
            eachChildBox(dataView, movieChildOffset, movieChildEnd, (extendsChildType, extendsChildOffset) => {
              if (extendsChildType === "trex")
                trackDefaultDurations[dataView.getUint32(extendsChildOffset + 4)] = dataView.getUint32(
                  extendsChildOffset + 12,
                );
            });
        });
      else
        eachChildBox(dataView, 8, boxBytes, (fragmentChildType, fragmentChildOffset, fragmentChildEnd) => {
          if (fragmentChildType !== "traf") return;
          let trackId = -1,
            sampleDurationTicks = null,
            baseDecodeTimeTicks = null;
          const sampleRuns = [];
          eachChildBox(
            dataView,
            fragmentChildOffset,
            fragmentChildEnd,
            (trackChildType, trackChildOffset, trackChildEnd) => {
              if (trackChildType === "tfhd") {
                const headerFlags = dataView.getUint32(trackChildOffset) & 0xffffff;
                trackId = dataView.getUint32(trackChildOffset + 4);
                let headerOffset = trackChildOffset + 8;
                if (headerFlags & 1) headerOffset += 8;
                if (headerFlags & 2) headerOffset += 4;
                if (headerFlags & 8) sampleDurationTicks = dataView.getUint32(headerOffset);
              } else if (trackChildType === "tfdt")
                baseDecodeTimeTicks =
                  dataView.getUint8(trackChildOffset) === 1
                    ? Number(dataView.getBigUint64(trackChildOffset + 4))
                    : dataView.getUint32(trackChildOffset + 4);
              else if (trackChildType === "trun") sampleRuns.push([trackChildOffset, trackChildEnd]);
            },
          );
          if (invalidRun || trackId !== videoTrackId || videoTrackId < 0) return;
          if (sampleDurationTicks == null) sampleDurationTicks = trackDefaultDurations[trackId] || 0;
          let decodeTimeTicks = baseDecodeTimeTicks != null ? baseDecodeTimeTicks : endTimeTicks;
          for (const [runOffset, runEnd] of sampleRuns) {
            if (runOffset + 8 > runEnd) {
              invalidRun = true;
              return;
            }
            const runFlags = dataView.getUint32(runOffset) & 0xffffff,
              sampleCount = dataView.getUint32(runOffset + 4);
            let sampleOffset = runOffset + 8;
            if (runFlags & 1) sampleOffset += 4;
            if (runFlags & 4) sampleOffset += 4;
            const sampleBytes =
              (runFlags & 0x100 ? 4 : 0) +
              (runFlags & 0x200 ? 4 : 0) +
              (runFlags & 0x400 ? 4 : 0) +
              (runFlags & 0x800 ? 4 : 0);
            // A default duration uses no bytes in trun, so the box boundary alone cannot bound the loop.
            if (frameTimesTicks.length + sampleCount > frameLimit || sampleOffset + sampleCount * sampleBytes > runEnd) {
              invalidRun = true;
              return;
            }
            if (runFlags & 0x100) hasFrameDurations = true;
            for (
              let sampleIndex = 0;
              sampleIndex < sampleCount;
              sampleIndex++, sampleOffset += sampleBytes
            ) {
              frameTimesTicks.push(decodeTimeTicks);
              decodeTimeTicks += runFlags & 0x100 ? dataView.getUint32(sampleOffset) : sampleDurationTicks;
            }
          }
          endTimeTicks = decodeTimeTicks;
        });
      if (invalidRun) return null;
    }
    fileOffset += boxBytes;
  }
  if (!timescale || frameTimesTicks.length < 2) return null;
  return {
    t: frameTimesTicks.map((frameTimeTicks) => (frameTimeTicks - frameTimesTicks[0]) / timescale),
    real: hasFrameDurations,
  };
}
