// The inline viewer and the phone's modules use the same engine protocol. Each transport owns its
// validators. No response survives a page reload or a change of computer.
globalThis.PajaritosWire = (() => {
  const type = "application/msgpack";
  const decoder = new globalThis.MessagePack.Decoder();
  const limit = 4 * 1024 * 1024;
  const packed = (headers) => headers?.get("content-type")?.split(";")[0].trim() === type;

  // The viewer edits the lists it renders. Decode a fresh copy even after a 304.
  async function read(response) {
    if (packed(response.headers)) return decoder.decode(new Uint8Array(await response.arrayBuffer()));
    // The Python test service and already running engines answer in JSON.
    return response.json();
  }

  function createFetch(send) {
    const entries = new Map();
    let size = 0;
    function remove(key) {
      const entry = entries.get(key);
      if (entry) size -= entry.bytes.byteLength;
      entries.delete(key);
    }
    return async function ask(path, init = {}) {
      const headers = new Headers(init.headers);
      headers.set("Accept", type);
      const conditional = (init.method || "GET") === "GET" && /^\/?_(status|days|inventory)(?:\?|$)/.test(path);
      const previous = conditional && entries.get(path);
      const owned = previous && previous.authorization === headers.get("Authorization");
      if (owned) headers.set("If-None-Match", previous.tag);
      let response = await send(path, { ...init, headers });
      if (!conditional) return response;
      if (response.status === 304) {
        if (owned) return new Response(previous.bytes, { headers: previous.headers });
        // A validator supplied by a caller may outlive the in-memory body.
        headers.delete("If-None-Match");
        response = await send(path, { ...init, headers });
      }
      const tag = response.headers?.get("etag");
      if (response.status !== 200 || !tag || !packed(response.headers)) {
        remove(path);
        return response;
      }
      const bytes = await response.arrayBuffer();
      remove(path);
      if (bytes.byteLength <= limit) {
        while (entries.size >= 12 || size + bytes.byteLength > limit) remove(entries.keys().next().value);
        entries.set(path, { bytes, tag, headers: response.headers, authorization: headers.get("Authorization") });
        size += bytes.byteLength;
      }
      return new Response(bytes, { headers: response.headers });
    };
  }

  return { createFetch, read, packed, type, encode: (fields) => globalThis.MessagePack.encode(fields) };
})();
