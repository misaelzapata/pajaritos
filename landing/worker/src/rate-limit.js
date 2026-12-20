// Per-IP rate limits kept in Workers KV: at most `max` attempts from one hashed IP in each `windowMs` window. Each use
// has its own prefix, so its attempts are counted apart.

export const SIGNUP_LIMIT = { prefix: "attempts:", max: 10, windowMs: 60 * 60 * 1000 };

// The sign-up's names, kept for the code and tests that read them.
export const MAX_ATTEMPTS = SIGNUP_LIMIT.max;
export const WINDOW_MS = SIGNUP_LIMIT.windowMs;
export const ATTEMPTS_PREFIX = SIGNUP_LIMIT.prefix;

/**
 * Records an attempt and returns true, or returns false when the IP has used up this window's attempts. KV has no
 * atomic increment, so a burst in the same moment can pass a few more: enough to keep a form from being flooded.
 */
export async function takeAttempt(kv, ipHash, now, limit = SIGNUP_LIMIT) {
  const window = Math.floor(now / limit.windowMs);
  const key = `${limit.prefix}${ipHash}:${window}`;
  const used = Number((await kv.get(key)) ?? 0);
  if (used >= limit.max) {
    return false;
  }
  // The key expires on its own once its window is over.
  await kv.put(key, String(used + 1), { expirationTtl: Math.ceil((2 * limit.windowMs) / 1000) });
  return true;
}
