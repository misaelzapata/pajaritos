// The owner's notice: a plain-text email with who, which choice, which language and the running count.
import { describe, expect, it } from "vitest";
import { buildNotice } from "../src/owner-notice.js";

const notice = buildNotice({
  signup: { email: "someone@example.com", choice: "program", language: "en", country: "AR" },
  counts: { beta: 3, program: 2 },
  from: "landing@example.org",
  to: "owner@example.net",
  now: Date.UTC(2026, 11, 6, 12, 0, 0),
});
const headerEnd = notice.indexOf("\r\n\r\n");
const headers = notice.slice(0, headerEnd);
const body = notice.slice(headerEnd + 4);

describe("buildNotice", () => {
  it("is addressed from the landing's sender to the owner, with the headers Email Routing requires", () => {
    expect(headers.split("\r\n")).toEqual([
      "From: Pajaritos <landing@example.org>",
      "To: owner@example.net",
      "Subject: Pajaritos: sign-up #5 (program)",
      "Date: Sun, 06 Dec 2026 12:00:00 GMT",
      expect.stringMatching(/^Message-ID: <[0-9a-f-]{36}@example\.org>$/),
      "MIME-Version: 1.0",
      "Content-Type: text/plain; charset=utf-8",
      "Content-Transfer-Encoding: 7bit",
    ]);
  });

  it("says who signed up, for what, in which language, from which country, and how many there are", () => {
    expect(body.split("\r\n")).toEqual([
      "New sign-up on the Pajaritos landing page.",
      "",
      "Email: someone@example.com",
      "Choice: be part of the program",
      "Language: en",
      "Country: AR",
      "",
      "Sign-ups so far: 5 (beta 3, program 2)",
    ]);
  });
});
