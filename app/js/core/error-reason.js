// Error summaries may contain a URL. A pairing fragment, query or browser credential must never enter a message.
const MAX_MESSAGE = 160;

function safeLine(value) {
  return String(value)
    .split(/[\r\n]/, 1)[0]
    .replace(/(?:blob:)?(?:https?|file):\/\/[^\s)]+/gi, (url) => {
      const file = url.split(/[?#]/, 1)[0].split("/").pop();
      return /^[a-z0-9._-]+\.js(?::\d+){0,2}$/i.test(file) ? file : "[url]";
    })
    .replace(/[?#][^\s)]*/g, "")
    .replace(/\b(?:session|token|authorization)\s*=\s*[^\s,)]+/gi, "[redacted]")
    .replace(/\bbearer\s+\S+/gi, "[redacted]")
    .replace(/(^|[^a-z0-9_-])(?:[a-z0-9_-]{43}|[a-z0-9_-]{64})(?![a-z0-9_-])/gi, "$1[redacted]");
}

export function errorReason(error) {
  if (error === undefined || error === null) return "unknown error";
  try {
    const kind = safeLine(error.name || "Error").slice(0, 40);
    const message = safeLine(error.message || error).slice(0, MAX_MESSAGE);
    return kind + ": " + message;
  } catch {
    return "unknown error";
  }
}

export function stackSummary(error, frames = 4) {
  try {
    return String(error?.stack || "")
      .split("\n", frames)
      .map((line) => safeLine(line.trim()))
      .filter(Boolean)
      .join(" | ")
      .slice(0, 600);
  } catch {
    return "";
  }
}
