// Keep the opening line available in the first packet, even if all modules are late.
import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import es from "../app/locales/es.js";
import en from "../app/locales/en.js";
import ja from "../app/locales/ja.js";
import pt from "../app/locales/pt.js";

const keys = [
  "status.openingApp",
  "joining.connectingToTheComputer",
  "status.openingAfterJoin",
  "status.openingCamera",
];

export function withFirstWatchTexts(html) {
  const data = [];
  for (const [language, table] of Object.entries({ es, en, ja, pt })) {
    data.push("          " + language + ": {");
    for (const key of keys) {
      const message = table[key];
      if (!message || typeof message !== "string") throw new Error(language + " missing " + key);
      const quoted = JSON.stringify(message).replaceAll("<", "\\u003c");
      data.push("            " + JSON.stringify(key) + ": " + quoted + ",");
    }
    data.push("          },");
  }
  const target = /(<script id="first-status-text">[^]*?const copy = \{\n)[^]*?(\n?        \};)/;
  if (!target.test(html)) throw new Error("Missing first watch text table");
  return html.replace(target, (_, start) => start + data.join("\n") + "\n        };");
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const page = new URL("../app/index.html", import.meta.url);
  await writeFile(page, withFirstWatchTexts(await readFile(page, "utf8")));
}
