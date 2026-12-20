// Replaces an IP address with its HMAC-SHA-256 under a secret key. A plain hash would not do: every IPv4 address
// can be hashed in minutes, so the key is what keeps the stored value from leading back to the address.

const encoder = new TextEncoder();

export async function hashIp(ip, key) {
  if (!key) {
    throw new Error("IP_HASH_KEY is not set");
  }
  const hmacKey = await crypto.subtle.importKey("raw", encoder.encode(key), { name: "HMAC", hash: "SHA-256" }, false, [
    "sign",
  ]);
  const signature = await crypto.subtle.sign("HMAC", hmacKey, encoder.encode(ip));
  return Array.from(new Uint8Array(signature), (byte) => byte.toString(16).padStart(2, "0")).join("");
}
