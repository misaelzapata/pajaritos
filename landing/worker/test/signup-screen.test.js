import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const states = ["done", "invalid", "busy", "failed"];
let handler;
let form;
let button;
let messages;
let send;
let dataLayer;

beforeEach(async () => {
  vi.resetModules();
  button = { disabled: false };
  messages = Object.fromEntries(states.map((state) => [state, { hidden: true, focus: vi.fn() }]));
  form = {
    action: "https://landing.test/api/signup",
    hidden: false,
    querySelector: () => button,
    addEventListener: (name, callback) => { if (name === "submit") handler = callback; },
    reportValidity: vi.fn(() => true),
    reset: vi.fn(),
  };
  send = vi.fn();
  dataLayer = [];
  vi.stubGlobal("document", {
    getElementById: (id) => id === "signup-form" ? form : messages[id.replace("signup-", "")],
  });
  vi.stubGlobal("window", { dataLayer });
  vi.stubGlobal("fetch", send);
  vi.stubGlobal("FormData", class {
    fields = new Map([
      ["email", "fixture@example.com"], ["choice", "program"], ["language", "en"], ["web", ""],
    ]);
    get(key) { return this.fields.get(key); }
    [Symbol.iterator]() { return this.fields[Symbol.iterator](); }
  });
  await import("../../site/js/signup.js");
});

afterEach(() => vi.unstubAllGlobals());

async function submit() {
  const event = { preventDefault: vi.fn() };
  await handler(event);
  expect(event.preventDefault).toHaveBeenCalledTimes(1);
}

function expectMessage(state) {
  expect(states.filter((name) => !messages[name].hidden)).toEqual([state]);
  expect(messages[state].focus).toHaveBeenCalledTimes(1);
  expect(button.disabled).toBe(false);
}

describe("the sign-up screen", () => {
  it("disables submission while pending, then focuses success and reports no email to analytics", async () => {
    let answer;
    send.mockImplementation(() => new Promise((resolve) => { answer = resolve; }));
    const pending = submit();
    expect(button.disabled).toBe(true);
    expect(states.every((state) => messages[state].hidden)).toBe(true);
    await submit();
    expect(send).toHaveBeenCalledTimes(1);
    answer(Response.json({ status: "done" }));
    await pending;
    expectMessage("done");
    expect(form.hidden).toBe(true);
    expect(form.reset).toHaveBeenCalledTimes(1);
    expect(dataLayer).toEqual([{ event: "sign_up", signup_choice: "program", signup_language: "en" }]);
    expect(JSON.stringify(dataLayer)).not.toContain("fixture@example.com");
    const [url, options] = send.mock.calls[0];
    expect(url).toBe(form.action);
    expect(options.method).toBe("POST");
    expect(options.mode).toBe("same-origin");
    expect(options.credentials).toBe("omit");
    expect(options.redirect).toBe("error");
    expect(options.headers.Accept).toBe("application/json");
    expect(options.body.get("email")).toBe("fixture@example.com");
  });

  it("shows the form's validation before sending anything", async () => {
    form.reportValidity.mockReturnValue(false);
    await submit();
    expect(form.reportValidity).toHaveBeenCalledTimes(1);
    expect(send).not.toHaveBeenCalled();
  });

  it.each(["invalid", "busy", "failed"])("keeps the form available after %s and focuses its message", async (state) => {
    send.mockResolvedValue(Response.json({ status: state }));
    await submit();
    expectMessage(state);
    expect(form.hidden).toBe(false);
    expect(dataLayer).toEqual([]);
  });

  it("recovers from a network failure with the same form", async () => {
    send.mockRejectedValueOnce(new Error("fixture offline"));
    await submit();
    expectMessage("failed");
    expect(form.hidden).toBe(false);
    send.mockResolvedValueOnce(Response.json({ status: "done" }));
    await submit();
    expectMessage("done");
    expect(messages.failed.hidden).toBe(true);
    expect(form.hidden).toBe(true);
    expect(send).toHaveBeenCalledTimes(2);
  });

  it.each(["unknown", null])("shows failure for an unrecognized response status %s", async (status) => {
    send.mockResolvedValue(Response.json({ status }));
    await submit();
    expectMessage("failed");
    expect(form.hidden).toBe(false);
    expect(dataLayer).toEqual([]);
  });
});
