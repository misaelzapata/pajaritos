// Sign-ups in Workers KV: one key per email address, the first sign-up wins, and the running count per choice.

export const SIGNUP_PREFIX = "signup:";

/**
 * Saves the sign-up and returns true, or returns false when the email was already there (the first one stays). KV has
 * no transactions: two sign-ups of one address in the same moment can both write, and one record is still kept.
 */
export async function saveSignup(kv, { email, choice, language, country = null }, ipHash, now) {
  const key = SIGNUP_PREFIX + email;
  if ((await kv.get(key)) !== null) {
    return false;
  }
  const record = { email, choice, language, country, created_at: new Date(now).toISOString(), ip_hash: ipHash };
  // The choice also rides in the key's metadata, so the count lists keys without reading every record.
  await kv.put(key, JSON.stringify(record), { metadata: { choice } });
  return true;
}

export async function countSignups(kv) {
  const counts = { beta: 0, program: 0 };
  let cursor;
  do {
    const page = await kv.list({ prefix: SIGNUP_PREFIX, cursor });
    for (const { metadata } of page.keys) {
      if (metadata && metadata.choice in counts) {
        counts[metadata.choice] += 1;
      }
    }
    cursor = page.list_complete ? undefined : page.cursor;
  } while (cursor);
  return counts;
}
