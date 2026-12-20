// The direct mode's frames: each message of the data channel is one, and they carry HTTP exchanges.
// A frame is its kind (1 byte), its stream (4 bytes, big endian) and its payload; the engine's
// multivista/internal/direct/frames/frame.go describes each kind, and tests/fixtures/direct_frames.json holds frames
// both sides must write and read alike.

export const PROTOCOL = 1;
export const MAX_FRAME = 16 * 1024;
const HEADER_SIZE = 5;
export const MAX_PAYLOAD = MAX_FRAME - HEADER_SIZE;
export const KIND = { hello: 1, request: 2, answer: 3, body: 4, end: 5, reset: 6 };

// One frame as a message.
export function encodeFrame(kind, stream, payload = new Uint8Array(0)) {
  const message = new Uint8Array(HEADER_SIZE + payload.byteLength);
  message[0] = kind;
  new DataView(message.buffer).setUint32(1, stream);
  message.set(payload, HEADER_SIZE);
  return message;
}
// One frame whose payload is `value` as JSON.
export function encodeJSONFrame(kind, stream, value) {
  return encodeFrame(kind, stream, new TextEncoder().encode(JSON.stringify(value)));
}
// The frame a message carries, its payload a view of the message; null when it is no frame.
export function decodeFrame(message) {
  const bytes = message instanceof Uint8Array ? message : new Uint8Array(message);
  if (bytes.byteLength < HEADER_SIZE || bytes.byteLength > MAX_FRAME) return null;
  if (bytes[0] < KIND.hello || bytes[0] > KIND.reset) return null;
  const stream = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(1);
  return { kind: bytes[0], stream, payload: bytes.subarray(HEADER_SIZE) };
}
// A frame's JSON payload, or null when it holds none.
export function payloadJSON(frame) {
  try {
    return JSON.parse(new TextDecoder().decode(frame.payload));
  } catch (error) {
    return null;
  }
}
