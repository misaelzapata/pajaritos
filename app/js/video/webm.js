// WebM container parsing and rewriting.
export async function stripWebm(blob) {
  const headerLengthBytes = Math.min(blob.size, 1 << 16),
    bytes = new Uint8Array(await blob.slice(0, headerLengthBytes).arrayBuffer());
  stripWebmBytes(bytes, blob.size);
  return new Blob([bytes, blob.slice(headerLengthBytes)], { type: blob.type });
}
// a WebM's first bytes, cleaned in place
export function stripWebmBytes(bytes, fileBytes = bytes.length) {
  const variableInteger = (offsetBytes, isElementId) => {
    const firstByte = bytes[offsetBytes];
    let lengthBytes = 1,
      mask = 0x80;
    while (lengthBytes <= 8 && !(firstByte & mask)) {
      lengthBytes++;
      mask >>= 1;
    }
    if (lengthBytes > 8 || offsetBytes + lengthBytes > bytes.length) return null;
    let value = isElementId ? firstByte : firstByte & (mask - 1),
      hasAllOnes = (firstByte & (mask - 1)) === mask - 1;
    for (let byteIndex = 1; byteIndex < lengthBytes; byteIndex++) {
      value = value * 256 + bytes[offsetBytes + byteIndex];
      if (bytes[offsetBytes + byteIndex] !== 255) hasAllOnes = false;
    }
    return { len: lengthBytes, val: value, unknownSize: !isElementId && hasAllOnes };
  };
  const stripElements = (startBytes, endBytes, parent = "file") => {
    let offsetBytes = startBytes;
    while (offsetBytes < endBytes) {
      const elementId = variableInteger(offsetBytes, true);
      if (!elementId || elementId.len > 4) throw new RangeError("Invalid WebM element");
      const elementSize = variableInteger(offsetBytes + elementId.len, false);
      if (!elementSize) throw new RangeError("Incomplete WebM element size");
      const dataOffsetBytes = offsetBytes + elementId.len + elementSize.len,
        elementEndBytes = elementSize.unknownSize ? endBytes : dataOffsetBytes + elementSize.val;
      if (dataOffsetBytes > endBytes || elementEndBytes > endBytes) throw new RangeError("Invalid WebM element size");
      // A segment and its media may extend beyond the header window. Private fields must fit in full.
      if (elementId.val === 0x1f43b675 && parent === "segment") return;
      if (elementId.val === 0x18538067) {
        if (parent !== "file" || elementEndBytes !== endBytes) throw new RangeError("Invalid WebM segment");
        stripElements(dataOffsetBytes, elementEndBytes, "segment");
        return;
      }
      if (elementSize.unknownSize || elementEndBytes > bytes.length) throw new RangeError("Incomplete WebM header");
      if (elementId.val === 0x1549a966) {
        if (parent !== "segment") throw new RangeError("Invalid WebM Info");
        stripElements(dataOffsetBytes, elementEndBytes, "info");
      } else if (elementId.val === 0x4d80 || elementId.val === 0x5741)
        // MuxingApp, WritingApp (required): blanked
        bytes.fill(0x20, dataOffsetBytes, elementEndBytes);
      else if ([0x1254c367, 0x4461, 0x7ba9].includes(elementId.val) && !elementSize.unknownSize)
        // Tags, DateUTC, Title: gone
        voidElement(offsetBytes, elementEndBytes);
      offsetBytes = elementEndBytes;
    }
  };
  // Replace the element at offsetBytes..endBytes with an equal-length, zero-filled Void element.
  const voidElement = (offsetBytes, endBytes) => {
    const elementBytes = endBytes - offsetBytes;
    let sizeLengthBytes = 1;
    while (sizeLengthBytes < 8 && elementBytes - 1 - sizeLengthBytes >= 2 ** (7 * sizeLengthBytes) - 1)
      sizeLengthBytes++;
    let payloadBytes = elementBytes - 1 - sizeLengthBytes;
    if (payloadBytes < 0) return;
    bytes.fill(0, offsetBytes, endBytes);
    bytes[offsetBytes] = 0xec;
    for (let byteIndex = sizeLengthBytes; byteIndex >= 1; byteIndex--) {
      bytes[offsetBytes + byteIndex] = payloadBytes & 255;
      payloadBytes = Math.floor(payloadBytes / 256);
    }
    bytes[offsetBytes + 1] |= 0x80 >> (sizeLengthBytes - 1);
  };
  stripElements(0, fileBytes);
}
