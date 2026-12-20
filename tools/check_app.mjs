#!/usr/bin/env node
// The gate: says whether a folder holds an app that can be published.
//
//   node tools/check_app.mjs [folder]        the folder defaults to app/, beside tools/
//
// It ends with status 0 when every rule holds, 1 when one does not, and 2 when it was not given a folder to read.
// It needs Node and the parser in tools/vendor/: nothing is installed.
//
// The rules run in the order of RULES, and the run stops after the first one that finds a fault: the rules after
// it read what it checked. A new rule is a module in check_app/rules/ that exports { name, check(app) }, where
// check returns the findings of check_app/findings.mjs, and a line in RULES.
//
// JavaScript and HTML layout is Prettier output (root .prettierrc); syntax checks impose no separate layout.
// The folder is checked as it is. The models that the repository does not hold (the Argentine species model and
// the downloadable bird finders) count like any other file: a folder without them cannot be published.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AppFolder, UnreadableFile } from './check_app/app_folder.mjs';
import { fault, isFault } from './check_app/findings.mjs';
import { hostLimits } from './check_app/rules/host_limits.mjs';
import { modelsComplete } from './check_app/rules/models_complete.mjs';
import { offlineFiles } from './check_app/rules/offline_files.mjs';
import { scriptsParse } from './check_app/rules/scripts_parse.mjs';
import { releasePaths } from './check_app/rules/release_paths.mjs';
import { versionsAgree } from './check_app/rules/versions_agree.mjs';
import { moduleImports } from './check_app/rules/module_imports.mjs';
import { moduleNames } from './check_app/rules/module_names.mjs';
import { moduleDeclarations } from './check_app/rules/module_declarations.mjs';
import { moduleLinks } from './check_app/rules/module_links.mjs';

const RULES = [hostLimits, scriptsParse, moduleImports, moduleNames, moduleDeclarations,
  moduleLinks, releasePaths, versionsAgree, offlineFiles, modelsComplete];

const DEFAULT_FOLDER = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'app');
const LABELS = { note: 'ok', warning: 'warning', fault: 'FAIL' };
// GitHub Actions turns a line that starts like this into an annotation of the job.
const ANNOTATIONS = { warning: '::warning::', fault: '::error::' };
const IN_GITHUB_ACTIONS = process.env.GITHUB_ACTIONS === 'true';

function findingsOf(rule, app) {
  try {
    return rule.check(app);
  } catch (error) {
    if (error instanceof UnreadableFile) return [fault(error.message)];
    throw error;
  }
}

function print(rule, finding) {
  const annotation = IN_GITHUB_ACTIONS ? ANNOTATIONS[finding.level] : undefined;
  if (annotation) console.log(`${annotation}${rule.name}: ${finding.text}`);
  else console.log(`${LABELS[finding.level].padEnd(8)} ${rule.name.padEnd(9)} ${finding.text}`);
}

// The name of the first rule that found a fault, or null.
function firstFailedRule(app) {
  for (const rule of RULES) {
    const findings = findingsOf(rule, app);
    for (const finding of findings) print(rule, finding);
    if (findings.some(isFault)) return rule.name;
  }
  return null;
}

function main(args) {
  const folder = path.resolve(args[0] ?? DEFAULT_FOLDER);
  if (args.length > 1 || !fs.statSync(folder, { throwIfNoEntry: false })?.isDirectory()) {
    console.error('usage: node tools/check_app.mjs [folder]     (a folder that holds an app; default: app/)');
    return 2;
  }
  console.log(`check_app ${folder}`);
  const failed = firstFailedRule(new AppFolder(folder));
  if (!failed) {
    console.log('check_app: passed');
    return 0;
  }
  const notRun = RULES.slice(RULES.findIndex(rule => rule.name === failed) + 1).map(rule => rule.name);
  console.log(`check_app: FAILED at "${failed}"` + (notRun.length ? `; not run: ${notRun.join(', ')}` : ''));
  return 1;
}

process.exitCode = main(process.argv.slice(2));
