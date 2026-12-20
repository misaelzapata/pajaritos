// The private-material guard: planted notes, secret files, keys, tokens and a clone's own patterns are found, staged
// or tracked; ordinary files pass; and this repository itself passes.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { checkRepository, checkTree, COPYRIGHT_HOLDER, findingsIn } from "../../tools/check_private.mjs";

const REPOSITORY = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
// Planted secrets are put together at run time, so that this file holds none of them.
const TOKEN = "gh" + "p_" + "a".repeat(36);
const KEY = "-----BEGIN " + "OPENSSH PRIVATE KEY-----";

function repository(t, files) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "pajaritos-private-check-"));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  execFileSync("git", ["init", "--quiet", folder]);
  for (const [name, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(folder, name)), { recursive: true });
    fs.writeFileSync(path.join(folder, name), text);
  }
  execFileSync("git", ["add", "--force", "."], { cwd: folder });
  return folder;
}

test("ordinary files pass", () => {
  assert.deepEqual(findingsIn("app/js/main.js", Buffer.from("const notes = 'a list of notes';\n")), []);
  assert.deepEqual(findingsIn("landing/worker/.dev.vars.example", Buffer.from("IP_HASH_KEY=local\n")), []);
  assert.deepEqual(findingsIn(".env.example", Buffer.from("TOKEN=\n")), []);
});

test("the private notes, secret files and keys are refused by their path", () => {
  for (const name of ["notas/HANDOFF.md", "tools/notas/x.md", ".env", "worker/.env.production", "worker/.dev.vars",
    "release.keystore", "upload.jks", "AuthKey.p8", "home.p12", "id_ed25519", "server.key"]) {
    assert.equal(findingsIn(name, Buffer.from("")).length, 1, name);
  }
  assert.deepEqual(findingsIn("android/rules/src/test/resources/multivista/server-a.p12", Buffer.from("")), []);
});

test("keys, tokens and paths into the notes are refused by their content", () => {
  assert.match(findingsIn("a.txt", Buffer.from(`x\n${KEY}\n`))[0], /a\.txt:2: a private key/);
  assert.match(findingsIn("a.js", Buffer.from(`const t = "${TOKEN}";`))[0], /a GitHub token/);
  assert.match(findingsIn("README.md", Buffer.from("See notas/HANDOFF.md.\n"))[0], /a path into the private notes/);
  assert.deepEqual(findingsIn(".gitignore", Buffer.from("notas/\n")), []);
});

test("a clone's own patterns are refused too", (t) => {
  const folder = repository(t, { "docs/a.md": "The computer at 10.9.8.7 holds it.\n" });
  fs.writeFileSync(path.join(folder, ".git/info/private-patterns"), "# home addresses\n10\\.9\\.8\\.\\d+\n");
  const { findings } = checkRepository(folder, { staged: true });
  assert.equal(findings.length, 1);
  assert.match(findings[0], /docs\/a\.md:1: a private name/);
});

test("the copyright holder's name passes a clone's pattern for the family name, which alone is still refused", () => {
  const family = COPYRIGHT_HOLDER.split(" ").at(-1);
  const extra = [[new RegExp(`\\b${family}\\b`, "iu"), "a private name"]];
  assert.deepEqual(findingsIn("app/licencias/Pajaritos.txt", Buffer.from(`© 2026 ${COPYRIGHT_HOLDER}\n`), extra), []);
  assert.equal(findingsIn("docs/a.md", Buffer.from(`ok\nThe ${family} family.\n`), extra).length, 1);
});

test("staged files are read as staged", (t) => {
  const folder = repository(t, { "notas/a.md": "private\n", "b.js": `const t = "${TOKEN}";\n`, "c.md": "fine\n" });
  fs.writeFileSync(path.join(folder, "b.js"), "fixed in the working tree only\n");
  const { files, findings } = checkRepository(folder, { staged: true });
  assert.equal(files, 3);
  assert.equal(findings.length, 2);
});

test("a commit is read as committed, from git", (t) => {
  const folder = repository(t, { "notas/a.md": "private\n", "b.js": `const t = "${TOKEN}";\n`, "c.md": "fine\n" });
  execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.com", "commit", "--quiet", "--no-verify",
    "-m", "planted"], { cwd: folder });
  fs.rmSync(path.join(folder, "notas"), { recursive: true });
  fs.writeFileSync(path.join(folder, "b.js"), "fixed in the working tree only\n");
  const { files, findings } = checkTree(folder, "HEAD");
  assert.equal(files, 3);
  assert.equal(findings.length, 2);
});

test("this repository holds no private material", () => {
  const { findings } = checkRepository(REPOSITORY);
  assert.deepEqual(findings, []);
});
