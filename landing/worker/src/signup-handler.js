// POST /api/signup: the rate limit, the honeypot, the checks, saving once per email, and the owner's notice.
import { hashIp } from "./ip-hash.js";
import { logEvent, requestFacts } from "./request-log.js";
import { notifyOwner } from "./owner-notice.js";
import { takeAttempt } from "./rate-limit.js";
import { readSignupForm } from "./signup-form.js";
import { countSignups, saveSignup } from "./signup-store.js";

// Each status has a message on the page, with the id `signup-<status>`.
const HTTP_STATUS = { done: 200, invalid: 400, busy: 429, failed: 500 };
// What the page is told for each outcome: a bot, a repeat and a new sign-up all hear «done».
const STATUS_OF = { saved: "done", repeated: "done", honeypot: "done", invalid: "invalid", busy: "busy", failed: "failed" };

export async function handleSignup(request, env, ctx) {
  const form = readSignupForm(await request.text());
  const outcome = await signUp(form, request, env, ctx).catch((error) => {
    console.error("sign-up failed:", error);
    return "failed";
  });
  // What happened, for the logs: never the email or the address.
  logEvent("signup", {
    ...requestFacts(request),
    outcome,
    choice: form.signup?.choice ?? null,
    formLanguage: form.language,
  });
  return respond(request, STATUS_OF[outcome], form.language);
}

async function signUp(form, request, env, ctx) {
  const now = Date.now();
  const ipHash = await hashIp(request.headers.get("CF-Connecting-IP") ?? "unknown", env.IP_HASH_KEY);
  if (!(await takeAttempt(env.SIGNUPS, ipHash, now))) {
    return "busy";
  }
  // A bot that fills the hidden field is told it worked, and nothing is kept.
  if (form.filledHoneypot) {
    return "honeypot";
  }
  if (!form.signup) {
    return "invalid";
  }
  // A repeated email is answered like a new one, so the page never tells whether an address is on the list.
  // Cloudflare tells the country the request came from; it is kept instead of the address itself.
  const signup = { ...form.signup, country: request.cf?.country ?? null };
  if (!(await saveSignup(env.SIGNUPS, signup, ipHash, now))) {
    return "repeated";
  }
  ctx.waitUntil(notify(env, signup, now));
  return "saved";
}

// The sign-up is already saved: a notice that fails is logged, not shown to the person.
async function notify(env, signup, now) {
  try {
    await notifyOwner(env, signup, await countSignups(env.SIGNUPS), now);
  } catch (error) {
    console.error("sign-up notice failed:", error);
  }
}

// The page's script asks for JSON. Without it, the browser goes back to the page, which shows the message by :target.
function respond(request, status, language) {
  if (request.headers.get("Accept")?.includes("application/json")) {
    return Response.json({ status }, { status: HTTP_STATUS[status], headers: { "Cache-Control": "no-store" } });
  }
  const page = language === "en" ? "/en/info/" : "/info/";
  return Response.redirect(new URL(`${page}#signup-${status}`, request.url).href, 303);
}
