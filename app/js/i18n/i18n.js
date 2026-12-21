// Language selection, translations and page text updates.
import spanish from "../../locales/es.js";
import english from "../../locales/en.js";
import japanese from "../../locales/ja.js";
import portuguese from "../../locales/pt.js";
import { localeTag, pluralLocale, preferredLanguage } from "./locale.js";

const tables = { es: spanish, en: english, ja: japanese, pt: portuguese };
const pluralRules = {};
export let language = "es";

export function setLanguage(languageCode) {
  language = typeof languageCode === "string" && Object.hasOwn(tables, languageCode) ? languageCode : "es";
}

export function initLanguage() {
  const selectedLanguage = document.getElementById("setting-language").value;
  setLanguage(preferredLanguage(selectedLanguage, navigator.language));
}

export function msg(messageId, values) {
  return { messageId, values };
}

// Keep the message ID so an error already on screen follows later language changes.
export function localizedError(messageId) {
  const error = new Error(t(messageId));
  error.messageId = messageId;
  return error;
}

// Keep version numbers and raw browser errors available to diagnostics and to the original languages.
export function technicalDetail(value) {
  return (code) => {
    if (code === "ja") return "";
    if (value?.messageId) return renderMessage(value.messageId, value.values, code);
    return value?.message || value;
  };
}

// The plural form a count takes in a language. The text checks use it too.
export function pluralForm(languageCode, count) {
  const rules =
    pluralRules[languageCode] || (pluralRules[languageCode] = new Intl.PluralRules(pluralLocale(languageCode)));
  return rules.select(count);
}

export function has(messageId, languageCode = language) {
  return Object.prototype.hasOwnProperty.call(tables[languageCode] || {}, messageId);
}

function renderMessage(messageId, values, languageCode) {
  if (messageId === "") return "";
  let message = tables[languageCode][messageId] ?? spanish[messageId];
  if (message == null) return messageId;
  if (typeof message === "object") {
    const count = values && values.n;
    message = message["=" + count] ?? message[pluralForm(languageCode, count)] ?? message.other;
  }
  return values
    ? message.replace(/\{(\w+)\}/g, (placeholder, valueName) => {
        if (!(valueName in values)) return placeholder;
        const value = values[valueName];
        // Resolve localized values in the requested language on every redraw.
        if (typeof value === "function") return value(languageCode);
        return value && typeof value === "object" && "messageId" in value
          ? renderMessage(value.messageId, value.values, languageCode)
          : value;
      })
    : message;
}

export function t(messageId, values) {
  return renderMessage(messageId, values, language);
}

// Existing diagnostics keep their Spanish text regardless of the selected display language.
export function spanishText(messageId, values) {
  return renderMessage(messageId, values, "es");
}

export function displayLocale() {
  return localeTag(language);
}
