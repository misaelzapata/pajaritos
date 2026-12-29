// The update module as one script for a synthetic page: the real version and worker registration modules come first,
// because the guard reads the page's build name, orders build names through them and registers the worker. The page's
// version is its data-version.
import { readFileSync } from "node:fs";

const withoutModuleSyntax = (file) =>
  readFileSync(new URL("../../../app/js/" + file, import.meta.url), "utf8")
    .replace(/^import [^;]+;/gm, "")
    .replace(/^export \{[^}]*\} from [^;]+;/gm, "")
    .replace(/^export /gm, "");

export const updateSource =
  withoutModuleSyntax("core/version-name.js") +
  withoutModuleSyntax("core/version.js") +
  withoutModuleSyntax("shell/worker-registration.js") +
  withoutModuleSyntax("shell/update.js");
