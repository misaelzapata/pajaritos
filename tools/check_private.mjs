#!/usr/bin/env node
// Refuses private material in the repository: the private notes folder, secret and key files, private keys and
// tokens, and the patterns a clone keeps outside git, in <git common folder>/info/private-patterns (one regular
// expression per line, matched without case: the names, addresses and paths that must never be published, and so
// cannot be listed in a file that is).
//
//   node tools/check_private.mjs                every tracked file of the repository of the current folder
//   node tools/check_private.mjs --staged       the files a commit is about to record, as staged (the pre-commit hook)
//   node tools/check_private.mjs --tree <ref>   every file of a commit or tree, read from git (a public snapshot)
//
// It ends with status 0 when nothing is found and 1 when something is, after one line per finding.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { filesOfTree } from "./git_tree_files.mjs";

const LARGEST_TEXT = 8 * 1024 * 1024;

// [pattern, what it is, paths where it is expected]
const PATH_RULES = [
  [/(^|\/)notas(\/|$)/, "a file of the private notes folder"],
  [/(^|\/)\.env(\.(?!example$)[^/]*)?$/, "an environment file"],
  [/(^|\/)\.dev\.vars$/, "a Wrangler file of local secrets"],
  [/\.(jks|keystore|p8|p12|pfx|mobileprovision|key)$/i, "a key store or a private key", /\/(src\/test\/resources|testdata)\//],
  [/(^|\/)id_(rsa|dsa|ecdsa|ed25519)(\.pub)?$/, "an SSH key"],
];
const CONTENT_RULES = [
  [/-----BEGIN (?:RSA |EC |DSA |OPENSSH |ENCRYPTED )?PRIVATE KEY-----/, "a private key"],
  [/\bgh[pousr]_[A-Za-z0-9]{36,}/, "a GitHub token"],
  [/\bgithub_pat_[A-Za-z0-9_]{60,}/, "a GitHub token"],
  [/\bAKIA[0-9A-Z]{16}\b/, "an AWS access key"],
  [/\bxox[abprs]-[A-Za-z0-9-]{10,}/, "a Slack token"],
  [/\bsk-(?:proj-|ant-)?[A-Za-z0-9_-]{32,}/, "a secret API key"],
  [/\bAIza[0-9A-Za-z_-]{35}/, "a Google API key"],
  [/(^|[^\w.-])notas\//, "a path into the private notes", /^(\.gitignore|tools\/check_private\.mjs|tests\/unit\/check_private\.test\.mjs)$/],
];

// The copyright holder, whom the licences and credits name on purpose. A clone's private patterns may hold the
// family name; this exact name is published, so it is no finding of theirs, while the family name alone still is.
export const COPYRIGHT_HOLDER = "Misael Zapata";

const git = (args, options = {}) => execFileSync("git", args, { maxBuffer: 1 << 30, ...options });

/** The extra patterns of this clone, kept outside git. */
export function privatePatterns(commonFolder) {
  const file = path.join(commonFolder, "info", "private-patterns");
  if (!fs.existsSync(file)) return [];
  return fs
    .readFileSync(file, "utf8")
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith("#"))
    .map((line) => [new RegExp(line, "iu"), "a private name, address or path of this clone's info/private-patterns"]);
}

/** Whether a file is read as text: small enough, and no zero byte near its start. */
export const isText = (bytes) => bytes.length <= LARGEST_TEXT && !bytes.subarray(0, 8000).includes(0);

/** The findings for one file: its path, and its bytes when it is text. */
export function findingsIn(name, bytes, extra = []) {
  const found = [];
  for (const [pattern, what, expected] of [...PATH_RULES, ...extra]) {
    if (pattern.test(name) && !expected?.test(name)) found.push(`${name}: ${what} (its path)`);
  }
  if (!isText(bytes)) return found;
  const lines = bytes.toString("utf8").replaceAll(COPYRIGHT_HOLDER, "").split("\n");
  for (const [pattern, what, expected] of [...CONTENT_RULES, ...extra]) {
    if (expected?.test(name)) continue;
    const line = lines.findIndex((text) => pattern.test(text));
    if (line >= 0) found.push(`${name}:${line + 1}: ${what}`);
  }
  return found;
}

/** The top folder of the repository of `folder`, and the patterns its clone keeps outside git. */
function repositoryOf(folder) {
  const top = git(["rev-parse", "--show-toplevel"], { cwd: folder }).toString().trim();
  const common = path.resolve(top, git(["rev-parse", "--git-common-dir"], { cwd: top }).toString().trim());
  return { top, extra: privatePatterns(common) };
}

/** Every finding in the files of a commit or tree of the repository of `folder`, read from git. */
export function checkTree(folder, treeish) {
  const { top, extra } = repositoryOf(folder);
  const files = filesOfTree(top, treeish);
  return { files: files.length, findings: files.flatMap(({ name, bytes }) => findingsIn(name, bytes, extra)) };
}

/** Every finding in the repository of `folder`: its tracked files, or its staged ones. */
export function checkRepository(folder, { staged = false } = {}) {
  const { top, extra } = repositoryOf(folder);
  const list = staged
    ? git(["diff", "--cached", "--name-only", "-z", "--diff-filter=ACMR"], { cwd: top })
    : git(["ls-files", "-z"], { cwd: top });
  const names = list.toString().split("\0").filter(Boolean);
  const findings = [];
  for (const name of names) {
    let bytes;
    if (staged) bytes = git(["show", `:${name}`], { cwd: top });
    else if (fs.existsSync(path.join(top, name)) && fs.statSync(path.join(top, name)).isFile())
      bytes = fs.readFileSync(path.join(top, name));
    else continue;
    findings.push(...findingsIn(name, bytes, extra));
  }
  return { files: names.length, findings };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const asTree = args[0] === "--tree" && args.length === 2;
  if (!asTree && args.some((arg) => arg !== "--staged")) {
    console.error("usage: node tools/check_private.mjs [--staged | --tree <commit or tree>]");
    process.exit(2);
  }
  const { files, findings } = asTree
    ? checkTree(process.cwd(), args[1])
    : checkRepository(process.cwd(), { staged: args.includes("--staged") });
  for (const finding of findings) console.error(finding);
  console.log(`check_private: ${findings.length ? "FAILED" : "passed"}; ${files} files, ${findings.length} findings`);
  process.exitCode = findings.length ? 1 : 0;
}
