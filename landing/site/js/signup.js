// Sends the sign-up form without leaving the page and shows the status message the worker answers with.
// Without this script the form still works: the worker redirects back to the page with the message's id as the
// fragment, and the stylesheet shows it through :target.

const STATUSES = ["done", "invalid", "busy", "failed"];

const form = document.getElementById("signup-form");
const submitButton = form.querySelector('button[type="submit"]');
const statusMessages = new Map(STATUSES.map((status) => [status, document.getElementById(`signup-${status}`)]));

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (submitButton.disabled || form.hidden || !form.reportValidity()) return;
  showStatus(null);
  submitButton.disabled = true;
  const status = await submit();
  submitButton.disabled = false;
  if (status === "done") {
    form.hidden = true;
    reportSignup();
    form.reset();
  }
  showStatus(status);
});

async function submit() {
  try {
    const response = await fetch(form.action, {
      method: "POST",
      mode: "same-origin",
      credentials: "omit",
      redirect: "error",
      headers: { Accept: "application/json" },
      body: new URLSearchParams(new FormData(form)),
    });
    const { status } = await response.json();
    return STATUSES.includes(status) ? status : "failed";
  } catch {
    return "failed";
  }
}

// Tells Google Tag Manager (js/tag-manager.js) that a sign-up went through: the choice and the language, never the email.
function reportSignup() {
  const fields = new FormData(form);
  window.dataLayer?.push({ event: "sign_up", signup_choice: fields.get("choice"), signup_language: fields.get("language") });
}

// Focus moves to the message so screen readers read it out where it appears.
function showStatus(status) {
  for (const [name, message] of statusMessages) {
    message.hidden = name !== status;
  }
  statusMessages.get(status)?.focus();
}
