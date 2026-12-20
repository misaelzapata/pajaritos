// Reads and checks the fields the sign-up form sends as application/x-www-form-urlencoded.

export const CHOICES = ["beta", "program"];
export const LANGUAGES = ["es", "en"];

const MAX_BODY_LENGTH = 2048;
const MAX_EMAIL_LENGTH = 254;
// The HTML standard's valid email address (what type="email" accepts), with at least one dot in the domain.
const EMAIL_PATTERN =
  /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;

/**
 * Returns the page language (null if absent or unknown), whether the hidden "web" field was filled, and the
 * sign-up ({ email, choice, language }), or null when any of its fields is missing or wrong.
 */
export function readSignupForm(body) {
  const fields = new URLSearchParams(body.length <= MAX_BODY_LENGTH ? body : "");
  const language = LANGUAGES.includes(fields.get("language")) ? fields.get("language") : null;
  const choice = fields.get("choice");
  const email = normalizeEmail(fields.get("email") ?? "");
  const isComplete = language !== null && CHOICES.includes(choice) && isValidEmail(email);
  return {
    language,
    filledHoneypot: (fields.get("web") ?? "") !== "",
    signup: isComplete ? { email, choice, language } : null,
  };
}

export function normalizeEmail(email) {
  return email.trim().toLowerCase();
}

export function isValidEmail(email) {
  return email.length <= MAX_EMAIL_LENGTH && EMAIL_PATTERN.test(email);
}
