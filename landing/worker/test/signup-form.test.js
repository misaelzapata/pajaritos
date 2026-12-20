// Reading the form's fields: the email check, the choice, the language and the honeypot.
import { describe, expect, it } from "vitest";
import { isValidEmail, readSignupForm } from "../src/signup-form.js";

function formBody(fields) {
  return new URLSearchParams({
    email: "someone@example.com",
    choice: "beta",
    language: "es",
    web: "",
    ...fields,
  }).toString();
}

describe("isValidEmail", () => {
  it.each(["someone@example.com", "some.one+feeder@mail.example.com.ar", "a@b.co"])("accepts %s", (email) => {
    expect(isValidEmail(email)).toBe(true);
  });

  it.each([
    ["an empty value", ""],
    ["no at sign", "someone.example.com"],
    ["two at signs", "some@one@example.com"],
    ["no dot in the domain", "someone@localhost"],
    ["an empty domain label", "someone@example..com"],
    ["a domain label starting with a hyphen", "someone@-example.com"],
    ["a space", "some one@example.com"],
    ["a line break that could add a header", "someone@example.com\r\nBcc: other@example.com"],
    ["more than 254 characters", `${"a".repeat(250)}@example.com`],
  ])("refuses %s", (_, email) => {
    expect(isValidEmail(email)).toBe(false);
  });
});

describe("readSignupForm", () => {
  it("trims and lower-cases the email", () => {
    const form = readSignupForm(formBody({ email: " Someone@Example.COM ", choice: "program", language: "en" }));

    expect(form).toEqual({
      language: "en",
      filledHoneypot: false,
      signup: { email: "someone@example.com", choice: "program", language: "en" },
    });
  });

  it("has no sign-up when the choice or the language is not one of the page's", () => {
    expect(readSignupForm(formBody({ choice: "everything" })).signup).toBeNull();
    expect(readSignupForm(formBody({ language: "fr" }))).toMatchObject({ language: null, signup: null });
  });

  it("notices a filled honeypot", () => {
    expect(readSignupForm(formBody({ web: "https://spam.example" })).filledHoneypot).toBe(true);
  });

  it("ignores a body far longer than the form can send", () => {
    const form = readSignupForm(formBody({ web: "", padding: "x".repeat(4096) }));

    expect(form).toEqual({ language: null, filledHoneypot: false, signup: null });
  });
});
