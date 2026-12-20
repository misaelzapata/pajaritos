// The gate recognizes the site build's start-up bundles only inside a release folder, by the banner the build writes.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { BUNDLE_BANNER, isGeneratedBundle } from "../../tools/check_app/modules.mjs";
import { moduleDeclarations } from "../../tools/check_app/rules/module_declarations.mjs";

const builder = readFileSync(new URL("../../landing/worker/scripts/startup-bundle.mjs", import.meta.url), "utf8");

function folder(files) {
  return {
    files: () => Object.keys(files),
    text: (file) => files[file],
    isFile: (file) => file in files,
  };
}
const bundle = `${BUNDLE_BANNER}\nvar __defProp = Object.defineProperty;\nexport function start() {}\n`;

test("the gate and the site build write the same banner", () => {
  assert.equal(builder.match(/export const BUNDLE_BANNER = ("[^"]+");/)[1], JSON.stringify(BUNDLE_BANNER));
});

test("only a release folder's bundles skip the declaration rule; the app's own modules never do", () => {
  const release = folder({
    "index.html": '<script type="module" src="v9/js/main.js"></script>',
    "v9/js/main.js": bundle,
    "v9/js/chunks/chunk-A.js": bundle,
    "v9/js/plain.js": "document.title = 'effect';\n",
  });
  assert.equal(isGeneratedBundle(release, "v9/js/chunks/chunk-A.js"), true);
  assert.equal(isGeneratedBundle(release, "v9/js/plain.js"), false);
  const findings = moduleDeclarations.check(release).map((finding) => finding.text);
  assert.deepEqual(findings, ["v9/js/plain.js:1: top level must only declare values; move effects to init"]);

  const source = folder({
    "index.html": '<script type="module" src="js/main.js"></script>',
    "js/main.js": "export function start() {}\n",
    "js/feature.js": bundle,
  });
  assert.equal(isGeneratedBundle(source, "js/feature.js"), false);
  assert.match(moduleDeclarations.check(source)[0].text, /^js\/feature\.js:2: top level must only declare values/);
});
