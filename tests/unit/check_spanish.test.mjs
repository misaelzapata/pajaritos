// Repository name checks include test sources and skip only the browser checks' generated output paths.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { checkRepository } from "../../tools/check_spanish.mjs";

const OPTIONS = { allowlist: { entries: [], excludedSources: [] }, lexicon: new Set(["parar"]) };

function repository(t, files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "check_spanish_test_"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  for (const folder of ["tools", "docs", "tests"]) fs.mkdirSync(path.join(root, folder));
  for (const [file, source] of Object.entries(files)) {
    const target = path.join(root, file);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, source);
  }
  return root;
}

test("repository checks report Spanish identifiers in test sources alongside tools and docs", (t) => {
  const files = {
    "tools/sample.mjs": "const parar = true;",
    "docs/sample.md": "`parar`",
    "tests/unit/sample.mjs": "const parar = true;",
  };
  const result = checkRepository(repository(t, files), OPTIONS);
  assert.deepEqual(result.checked, Object.keys(files));
  assert.deepEqual(
    result.findings.map(({ file, kind, value }) => ({ file, kind, value })),
    [
      { file: "tools/sample.mjs", kind: "identifier", value: "parar" },
      { file: "docs/sample.md", kind: "code", value: "parar" },
      { file: "tests/unit/sample.mjs", kind: "identifier", value: "parar" },
    ],
  );
});

test("repository checks do not read generated browser outputs or skip similarly named source folders", (t) => {
  const root = repository(t, {
    "tests/e2e/out/nested/broken.mjs": "const = ;",
    "tests/e2e/fixtures/nested/broken.json": "{",
    "tests/e2e/source.mjs": "const parar = true;",
    "tests/lib/out/sample.mjs": "const parar = true;",
    "tests/fixtures/sample.mjs": "const parar = true;",
  });
  const result = checkRepository(root, OPTIONS);
  const sources = ["tests/e2e/source.mjs", "tests/fixtures/sample.mjs", "tests/lib/out/sample.mjs"];
  assert.deepEqual(result.checked, sources);
  assert.deepEqual(
    result.findings.map(({ file }) => file),
    sources,
  );
  assert.ok(result.findings.every(({ kind, value }) => kind === "identifier" && value === "parar"));
});

test("JSON-LD validates property names and syntax while allowing translated descriptions", (t) => {
  const root = repository(t, {
    "tests/data.html": '<script type="application/ld+json">{"description":"sample","sample":true}</script>',
    "tests/invalid.html": '<script type="application/ld+json">{"name":}</script>',
    "tests/script.html": "<script>const sample = true;</script>",
  });
  const { findings } = checkRepository(root, { ...OPTIONS, lexicon: new Set(["sample"]) });
  assert.deepEqual(
    findings.map(({ file, kind }) => [file, kind]),
    [
      ["tests/data.html", "property"],
      ["tests/invalid.html", "parse"],
      ["tests/script.html", "identifier"],
    ],
  );
});
