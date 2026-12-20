// Retained message bindings and identifier-based static page text.
import { setLanguage, t } from "./i18n.js";
import { applyPageMetadata } from "./page-metadata.js";

const boundTexts = new WeakMap();
const staticOrigins = new WeakMap();
const TEXT_ATTRIBUTES = ["aria-label", "title", "placeholder", "alt"];
const MESSAGE_TOKEN = /\{\{([a-zA-Z][a-zA-Z0-9]*(?:\.[a-zA-Z0-9]+)+)\}\}/g;

export function renderText(messages, values) {
  if (Array.isArray(messages)) return messages.map((message) => renderText(message, values)).join(" ");
  return messages && typeof messages === "object" && "messageId" in messages
    ? t(messages.messageId, messages.values)
    : t(messages, values);
}

export function showText(target, messages, values) {
  if (typeof target === "string") target = document.getElementById(target);
  boundTexts.set(target, [messages, values]);
  target.setAttribute("data-i18n-live", "");
  return (target.textContent = renderText(messages, values));
}

export function textIdOf(target) {
  if (typeof target === "string") target = document.getElementById(target);
  const message = (boundTexts.get(target) || [])[0];
  return message && typeof message === "object" && "messageId" in message ? message.messageId : message;
}

export function redrawBoundTexts() {
  document.querySelectorAll("[data-i18n-live]").forEach((element) => {
    const binding = boundTexts.get(element);
    if (binding) element.textContent = renderText(...binding);
  });
}

function replaceTokens(text) {
  return text.replace(MESSAGE_TOKEN, (token, messageId) => t(messageId));
}

function translateAttributes(element) {
  let originalAttributes = staticOrigins.get(element);
  const attributeNames = [
    ...TEXT_ATTRIBUTES,
    ...Array.from(element.attributes || [], (attribute) => attribute.name).filter((name) =>
      name.startsWith("data-i18n-"),
    ),
  ];
  for (const attributeName of attributeNames) {
    const attributeValue = element.getAttribute(attributeName);
    if (!attributeValue) continue;
    if (!originalAttributes || !(attributeName in originalAttributes)) {
      if (!attributeValue.includes("{{")) continue;
      if (!originalAttributes) staticOrigins.set(element, (originalAttributes = {}));
      originalAttributes[attributeName] = attributeValue;
    }
    const translatedValue = replaceTokens(originalAttributes[attributeName]);
    if (attributeValue !== translatedValue) element.setAttribute(attributeName, translatedValue);
  }
}

export function applyStaticText() {
  applyPageMetadata();
  translateAttributes(document.documentElement);
  const walker = document.createTreeWalker(document.documentElement, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT, {
    acceptNode: (node) =>
      /^(SCRIPT|STYLE|svg)$/i.test(node.nodeName) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT,
  });
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node.nodeType !== 3) {
      translateAttributes(node);
      continue;
    }
    let originalText = staticOrigins.get(node);
    if (originalText == null) {
      if (!node.nodeValue.includes("{{")) continue;
      originalText = node.nodeValue;
      staticOrigins.set(node, originalText);
    }
    const translatedValue = replaceTokens(originalText);
    if (node.nodeValue !== translatedValue) node.nodeValue = translatedValue;
  }
}

// This entry uses only locale data, so a failure elsewhere cannot leave static message tokens on screen.
export function initStaticText() {
  setLanguage(document.documentElement.lang.split("-")[0]);
  applyStaticText();
  document.documentElement.classList.remove("is-untranslated");
}
