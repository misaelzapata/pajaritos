// The inline Multivista viewer loads the same two scripts in this order.
import "../../lib/msgpack.min.js";
import "../../lib/engine-wire.js";

export const { createFetch: engineRequests, read: readEngineReply, type: ENGINE_TYPE, encode: engineBody } =
  globalThis.PajaritosWire;
