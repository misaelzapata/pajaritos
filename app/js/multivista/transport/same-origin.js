// The same-origin transport: the app was opened from the home computer itself, so its requests are window.fetch.
import { IS_MULTIVISTA } from "../../core/env.js";

// Enforce home-network mode here too, as every function that talks to the home computer does; like window.fetch, a
// refusal is a rejected promise.
async function sameOriginFetch(path, init) {
  if (!IS_MULTIVISTA) throw new Error("Home-network mode required");
  return fetch(path, init);
}
export const SAME_ORIGIN_TRANSPORT = { kind: "same-origin", fetch: sameOriginFetch };
