// The transport that carries the requests to the home computer.
// A transport is { kind, fetch(path, init) }: `fetch` takes what window.fetch takes for a path of the computer's
// (relative, as "_report?cam=…") and resolves to a Response. "same-origin" is the app opened from the computer itself
// (the home network's names, the casa mode); "direct" is the data channel of the direct mode, for the app opened from
// the public site. The phone's token is not the transport's: protocol/multivista.js adds it to every request.
import { engineRequests } from "../../protocol/engine-wire.js";
import { DIRECT_HOME, IS_JOINING_DIRECTLY } from "../../core/env.js";
import { SAME_ORIGIN_TRANSPORT } from "./same-origin.js";

let current = SAME_ORIGIN_TRANSPORT;
let request = null;
export let firstHomeRequestAt = null;
export let joinChannelMs = null;
// Carries the next requests over `transport`.
export function useTransport(transport) {
  current = transport;
  request = engineRequests((path, init) => transport.fetch(path, init));
}
// Stop background health checks after a refusal. An approved replacement can open a fresh channel.
export function closeTransport() {
  request = null;
  current.close?.();
}
// The kind of the transport that carries the requests now.
export function transportKind() {
  return current.kind;
}
// A request to the home computer, as window.fetch(path, init), over the current transport.
export function transportFetch(path, init) {
  firstHomeRequestAt ??= Math.round(globalThis.performance?.now?.() ?? 0);
  request ??= engineRequests(current.fetch);
  return request(path, init);
}
// Chooses this run's transport: the direct mode's data channel when the app reaches its home computer from the public
// site, telling `onState` how its channel is (transport/direct.js); the same origin otherwise.
export async function initTransport(onState, onTiming) {
  if (!DIRECT_HOME) return;
  const { createDirectTransport } = await import("./direct.js");
  const invitation = IS_JOINING_DIRECTLY;
  const transport = createDirectTransport(DIRECT_HOME, {
    onState,
    onTiming: invitation
      ? (sample) => {
          if (current === transport && IS_JOINING_DIRECTLY) joinChannelMs ??= sample.totalMs;
        }
      : onTiming,
  });
  useTransport(transport);
  return transport;
}
