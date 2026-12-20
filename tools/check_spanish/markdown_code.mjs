// The technical parts of a Markdown text: the words of fenced code, inline code and link targets. Prose and «quoted»
// screen text are written for people; the technical parts name files, commands and code, which must be English.
import { positionsOf } from "./source_position.mjs";

const FENCE = /^ {0,3}(`{3,}|~{3,})/;
const CODE_WORD = /[^\s,;()"'`<>|]+/g;

// Each technical part as { value, line, column }.
export function markdownCode(source) {
  const positionOf = positionsOf(source);
  const parts = [];
  const add = (value, index) => parts.push({ value, ...positionOf(index) });
  // Fenced code is read word by word and then blanked, so the inline reading below sees only the text around it.
  let text = "",
    fence = null,
    offset = 0;
  for (const line of source.split("\n")) {
    const opening = line.match(FENCE);
    if (fence) {
      if (opening && opening[1][0] === fence[0] && opening[1].length >= fence.length) fence = null;
      else for (const word of line.matchAll(CODE_WORD)) add(word[0], offset + word.index);
      text += " ".repeat(line.length) + "\n";
    } else if (opening) {
      fence = opening[1];
      text += " ".repeat(line.length) + "\n";
    } else text += line + "\n";
    offset += line.length + 1;
  }
  for (const span of text.matchAll(/(`+)(?!`)([\s\S]*?[^`])\1(?!`)/g)) {
    const value = span[2].replace(/\s+/g, " ").trim();
    if (value) add(value, span.index + span[1].length);
  }
  for (const link of text.matchAll(/\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)/g))
    add(link[1], link.index + link[0].indexOf(link[1]));
  for (const reference of text.matchAll(/^ {0,3}\[[^\]]+\]:\s*<?(\S+?)>?(?:\s|$)/gm))
    add(reference[1], reference.index + reference[0].indexOf(reference[1]));
  return parts;
}
