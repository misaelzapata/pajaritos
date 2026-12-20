// What scanning a code does: the link of a home computer's QR opens as the phone's camera app would open it, but in
// this app and this session, where the phone's token and home are kept.
import { isHomeServerHost } from "../core/env.js";
import { CONNECTION_MODES } from "./connection-modes.js";
import { readDirectLink } from "./direct-link.js";

// What a scanned text asks for: { here: "#…" } to open this very page with a direct link's fragment, wherever the
// link names the app; { go: address } to open another address, the casa join page or a home computer's own address,
// as opening the link would; null for a code that is no phone's join link (the computer's own link among them).
export function joinCodeAction(text) {
  let address;
  try {
    address = new URL(text);
  } catch (error) {
    return null;
  }
  if (address.protocol !== "https:" && address.protocol !== "http:") return null;
  const link = readDirectLink(address.hash);
  if (link && link.kind === "direct") return { here: address.hash };
  if (link) return null;
  const values = new URLSearchParams(address.hash.slice(1));
  if (address.protocol !== "https:") return null;
  const joinPage = CONNECTION_MODES.casa && CONNECTION_MODES.casa.joinPage;
  const onJoinPage = joinPage && address.hostname === joinPage.host && address.pathname === joinPage.path;
  if (onJoinPage && values.has("h") && values.has("i")) return { go: address.href };
  if (isHomeServerHost(address.hostname) && (values.has("i") || values.has("j"))) return { go: address.href };
  return null;
}
