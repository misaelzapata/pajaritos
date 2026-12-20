// The email the owner gets for each new sign-up: who, which choice, which language, and the running count.
// It goes out through the send_email binding (Email Routing), which only delivers to verified destinations.
import { EmailMessage } from "cloudflare:email";

const CHOICE_NAMES = { beta: "try the beta", program: "be part of the program" };

export async function notifyOwner(env, signup, counts, now) {
  if (!env.NOTICE_TO) {
    throw new Error("NOTICE_TO is not set");
  }
  const raw = buildNotice({ signup, counts, from: env.NOTICE_FROM, to: env.NOTICE_TO, now });
  await env.NOTIFY.send(new EmailMessage(env.NOTICE_FROM, env.NOTICE_TO, raw));
}

/** Returns the notice as a raw plain-text MIME message. Every value in it is ASCII: the form only accepts such emails. */
export function buildNotice({ signup, counts, from, to, now }) {
  const total = counts.beta + counts.program;
  const senderDomain = from.split("@")[1];
  const headers = [
    `From: Pajaritos <${from}>`,
    `To: ${to}`,
    `Subject: Pajaritos: sign-up #${total} (${signup.choice})`,
    `Date: ${new Date(now).toUTCString()}`,
    `Message-ID: <${crypto.randomUUID()}@${senderDomain}>`,
    "MIME-Version: 1.0",
    "Content-Type: text/plain; charset=utf-8",
    "Content-Transfer-Encoding: 7bit",
  ];
  const body = [
    "New sign-up on the Pajaritos landing page.",
    "",
    `Email: ${signup.email}`,
    `Choice: ${CHOICE_NAMES[signup.choice]}`,
    `Language: ${signup.language}`,
    `Country: ${signup.country ?? "unknown"}`,
    "",
    `Sign-ups so far: ${total} (beta ${counts.beta}, program ${counts.program})`,
  ];
  return [...headers, "", ...body].join("\r\n");
}
