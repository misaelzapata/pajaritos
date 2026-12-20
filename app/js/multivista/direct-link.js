// The direct mode's join link, as the computer's QR gives it to the app on the public site.
//   <app>#i=<invitation>&e=<end>&a=<address>&u=<UDP port>&f=<fingerprint>[&k=<pin>][&w=<Wi-Fi>][&p=<port>]
// `a`, `u` and `f` open the data channel: the computer's IPv4 address on the home network, the direct listener's UDP
// port, and the SHA-256 of its certificate in base64url. The engine writes the link
// (multivista/internal/joinlink/direct.go); tests/fixtures/direct_join_links.json holds the links both readers must
// agree on, so this one refuses what the engine's refuses.
// The computer's own link is the same with the computer's admin credential `c`, and its invitation may be absent
// (multivista/internal/joinlink/computer.go): the engine opens it in the computer's browser, and the page it opens
// shows the phones' link, written here without the credential.

const INVITATION = /^[A-Za-z0-9_-]{1,64}\.[A-Za-z0-9_-]{1,64}$/;
const UNIX_SECONDS = /^[0-9]{1,12}$/;
const PORT = /^[1-9][0-9]{0,4}$/;
const SHA256_BASE64URL = /^[A-Za-z0-9_-]{43}$/;
const IPV4 = /^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/;
// A Wi-Fi name is kept to this many characters, as the casa join page keeps it.
const LONGEST_NETWORK_NAME = 64;
const BROKEN = { kind: "broken" };
// The characters encodeURIComponent leaves that the engine escapes: it leaves only the unreserved ones (RFC 3986).
const RESERVED_LEFT = /[!'()*]/g;

// A fragment's values by name, the first of each name kept; null when it cannot be read as the engine reads it (a
// semicolon, a broken escape).
function fragmentValues(fragment) {
  const text = fragment.replace(/^#/, "");
  if (text.includes(";")) return null;
  const values = new Map();
  for (const part of text.split("&")) {
    if (!part) continue;
    const at = part.indexOf("=");
    try {
      const name = decodeURIComponent((at < 0 ? part : part.slice(0, at)).replace(/\+/g, " "));
      const value = at < 0 ? "" : decodeURIComponent(part.slice(at + 1).replace(/\+/g, " "));
      if (!values.has(name)) values.set(name, value);
    } catch (error) {
      return null;
    }
  }
  return values;
}
// Whether `address` is an IPv4 address of a home network: a private one, or this device's own.
function isHomeAddress(address) {
  if (!IPV4.test(address)) return false;
  const [first, second] = address.split(".").map(Number);
  return (
    first === 10 ||
    first === 127 ||
    (first === 172 && second >= 16 && second <= 31) ||
    (first === 192 && second === 168)
  );
}
// Whether `home` is a direct home as a link gives it: { address, udpPort, fingerprint } that the data channel can use.
export function isDirectHome(home) {
  return Boolean(
    home &&
    isHomeAddress(home.address) &&
    Number.isInteger(home.udpPort) &&
    home.udpPort > 0 &&
    home.udpPort <= 65535 &&
    SHA256_BASE64URL.test(home.fingerprint),
  );
}
function portOf(text) {
  return PORT.test(text) && Number(text) <= 65535 ? Number(text) : 0;
}

// The computer's own link's fields: { kind: "computer", invitation, expires, address, udpPort, fingerprint, pin, port,
// credential }, with no invitation ("" and a null end) when it carries none; { kind: "broken" } when it cannot be used.
function readComputerLink(values) {
  const hasInvitation = values.has("i") || values.has("e");
  const link = {
    kind: "computer",
    invitation: values.get("i") || "",
    expires: hasInvitation ? Number(values.get("e")) : null,
    address: values.get("a") || "",
    udpPort: portOf(values.get("u")),
    fingerprint: values.get("f"),
    pin: values.get("k") || "",
    port: values.has("p") ? portOf(values.get("p")) : 443,
    credential: values.get("c"),
  };
  const usable =
    (!hasInvitation || (INVITATION.test(link.invitation) && UNIX_SECONDS.test(values.get("e") || ""))) &&
    isDirectHome(link) &&
    link.port > 0 &&
    SHA256_BASE64URL.test(link.credential);
  return usable ? link : BROKEN;
}

// What a fragment carries as a direct link: { kind: "direct", invitation, expires, address, udpPort, fingerprint, pin,
// network, port }, or the computer's own link (readComputerLink); { kind: "broken" } for a direct link that cannot be
// used, or a fragment that cannot be read; null when it is no direct link (it has no fingerprint or no UDP port, and
// no credential). Names it does not know are left alone.
// The keys a direct or computer link writes in the address; the address's other keys (Multivista's open visit) are not
// the link's.
const DIRECT_LINK_KEYS = new Set(["a", "c", "e", "f", "i", "k", "p", "u", "w"]);

// The fragment without the link's keys: what the address keeps once the link has been read ("" with nothing left).
export function withoutDirectLink(fragment) {
  const kept = fragment
    .replace(/^#/, "")
    .split("&")
    .filter((part) => part && !DIRECT_LINK_KEYS.has(part.split("=")[0]));
  return kept.length ? "#" + kept.join("&") : "";
}

export function readDirectLink(fragment) {
  const values = fragmentValues(fragment);
  if (!values) return BROKEN;
  if (values.has("c")) return readComputerLink(values);
  if (!(values.has("f") && values.has("u"))) return null;
  const link = {
    kind: "direct",
    invitation: values.get("i") || "",
    expires: Number(values.get("e")),
    address: values.get("a") || "",
    udpPort: portOf(values.get("u")),
    fingerprint: values.get("f"),
    pin: values.get("k") || "",
    network: [...(values.get("w") || "")].slice(0, LONGEST_NETWORK_NAME).join(""),
    port: values.has("p") ? portOf(values.get("p")) : 443,
  };
  const usable =
    INVITATION.test(link.invitation) && UNIX_SECONDS.test(values.get("e") || "") && isDirectHome(link) && link.port > 0;
  return usable ? link : BROKEN;
}
// The phones' direct link to the computer of `link`, on the app's page `app`, as the engine writes it: "" when the
// computer has no address. It never carries the computer's credential.
export function writeDirectLink(app, link) {
  if (!link.address) return "";
  const pairs = [
    ["i", link.invitation],
    ["e", String(link.expires)],
    ["a", link.address],
    ["u", String(link.udpPort)],
    ["f", link.fingerprint],
  ];
  if (link.pin) pairs.push(["k", link.pin]);
  if (link.network) pairs.push(["w", link.network]);
  if (link.port !== 443) pairs.push(["p", String(link.port)]);
  const escape = (value) =>
    encodeURIComponent(value).replace(
      RESERVED_LEFT,
      (character) => "%" + character.charCodeAt(0).toString(16).toUpperCase(),
    );
  return app + "#" + pairs.map(([name, value]) => name + "=" + escape(value)).join("&");
}
