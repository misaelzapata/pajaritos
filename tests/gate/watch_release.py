#!/usr/bin/env python3
r"""Pre-release watch gate. Run on the GPU host with the exclusive browser slot.

    PLAYWRIGHT_BROWSERS_PATH=... nice -n 10 "$PY" tests/gate/watch_release.py \
        --old ../previous/app --live ../published/app --candidate ../landing/dist/app \
        --site --home-data /local/home-data --out /path/to/new-run

The live package must match https://pajaritos.app/app/. The three packages
include their models. The public page and worker pin the live files, replayed
under the same network conditions as the candidate. Use an immutable package
for each build. No uploads, private media, microphone, or camera access.
Use --site with the generated landing/dist/app directories to test the
actual Workers, including first navigation from a previous site or bookmark,
subsequent reload and offline launch. Previous app/ inputs may instead have
their matching site at ../landing/dist/app. Install the repository's tools
dependencies for the static startup checks.
For a reissue, repeat --cached /original/app for any intermediate packages.
The gate checks first and second reload, then blocks the network and tests all
tabs again on every candidate path. Numeric revisions such as v149.1 follow
their unqualified release. After the gate, add --compare-cached to compare
the first intermediate build to the old reference in a historical report.

The default includes a home-server fixture for auto-resume and visit playback.
Use --public for the standalone Watch / Stop / Settings / Back comparison.
Allow six hours for a full run. Touch OUT/PAUSE to yield after the current
watch. Remove that file and repeat the command with --resume to continue.
A full gate runs two independent three-minute watches per build and profile.
The first opens Settings while watching. The second stops before the first
Settings tap and then plays a saved visit before and after a reload.
Use --playback-only with --only and --case for a focused public clip test.
A diagnostic result cannot clear a release.

Use --home-data on the host with the same time zone as its log. Only local
record and track metadata are read. Resume and verification retain the first
aggregate snapshot. For a fresh field check without any browser, run:

    python3 tests/gate/watch_release.py --home-only --home-data /local/home-data \
        --home-versions v147 v148 v149 v149.1 --out /path/to/separate-run
"""

import argparse
from bisect import bisect_left
from collections import defaultdict
from datetime import datetime, timedelta
import hashlib
import itertools
import json
import math
import os
from pathlib import Path
import platform
import re
import signal
import statistics
import subprocess
import sys
import tempfile
import time


LIVE = "https://pajaritos.app/app/"
PHOTO = "img/examples/rufous-hornero-573966082.webp"
ROLES = ("old", "live", "candidate")
MATRIX = [(engine, language, orientation) for language, engine, orientation in
          itertools.product(("es", "en", "ja"), ("webkit", "chromium"), ("landscape", "portrait"))]
CHECKS = ("Taps", "Stop first", "Stalls", "Looks", "Startup", "Heap", "Overlap", "Playback", "Screens", "Update")
SHOTS = (0, 100, 300, 1000)
LAYOUT = ((390, 844), (320, 640), (412, 915), (844, 390), (768, 1024),
          (1032, 1376), (1024, 768), (1376, 920), (1376, 950), (1376, 1032))
PHONE_CASES = ("pair-storage", "pair-resume", "pair-same", "pair-offline", "qr-camera",
               *(f"{mode}-{action}" for mode in ("public", "paired")
                 for action in ("country", "date", "filters", "watch")))
ENTRY_STEPS = ("fresh-root", "cached-root", "root-reload", "shared-root",
               "app-link", "link-reload", "offline-app")


def digest(data):
    return hashlib.sha256(data).hexdigest()


def version_key(version):
    """Order releases numerically. An unqualified release precedes its revisions."""
    match = re.fullmatch(r"v([1-9]\d*)(?:\.([1-9]\d*))?", version)
    if not match:
        raise ValueError(f"invalid app version {version!r}")
    return int(match[1]), int(match[2] or 0)


def watching_finder(version):
    # v149 revisions watch with COCO-SSD.
    return "basic" if version_key(version) >= (149, 1) else "tuned"


def recording_starts(path):
    """Read a bounded log snapshot. Only the server clock can date a midnight rollover."""
    def seconds(value):
        h, m, s = map(int, value.split(":"))
        return h * 3600 + m * 60 + s

    pattern = re.compile(r"^(\d\d:\d\d:\d\d) \[([^\]]+)\] (\d\d:\d\d:\d\d) (.*)")
    rows, session = [], defaultdict(int)
    day = previous = 0
    with path.open("rb") as stream:
        snapshot = os.fstat(stream.fileno())
        remaining = snapshot.st_size
        while remaining:
            data = stream.readline(remaining)
            if not data:
                raise ValueError("home log changed during snapshot")
            remaining -= len(data)
            if not data.endswith(b"\n") or data[2:3] != b":" or not data[:2].isdigit():
                continue
            hour = int(data[:2])
            if hour + 12 < previous:
                day += 1
            previous = hour
            if not any(key in data for key in (b"video starts", b"STARTS watching", b"previous page was killed",
                                               b"camera: watching stopped")):
                continue
            match = pattern.match(data.decode("utf-8", "replace"))
            if not match:
                continue
            host, phone, clock, message = match.groups()
            if not message.startswith("▶ video starts"):
                session[phone] += 1
                continue
            # The start line reports the decision. The stored visit starts earlier by the adopted pre-roll.
            value = re.search(r"\bpreroll (\d+(?:\.\d+)?) s\b", message)
            roll = float(value[1]) if value else 0
            at = seconds(clock)
            clock_day = day + round((seconds(host) - at) / 86400)
            rows.append((phone, session[phone], clock_day, at, roll))
    end = datetime.fromtimestamp(snapshot.st_mtime)
    first = end.date().toordinal() - day
    return end, [(phone, group, (first + n) * 86400 + at, roll) for phone, group, n, at, roll in rows]


def arrival_snapshot(home, versions):
    """Read log and record metadata locally. Never open media or export names, timestamps or paths."""
    versions = sorted(set(versions), key=version_key)
    if len(versions) < 2:
        raise ValueError("arrival comparison needs at least two different versions")
    logs = [home / "diag.log.1", home / "diag.log"]
    videos = home / "videos"
    if not logs[1].is_file() or not videos.is_dir():
        raise ValueError("expected a home data folder with diag.log and videos/")
    events, records, sessions = [], defaultdict(list), defaultdict(list)
    for index, log in enumerate(logs):
        if not log.is_file():
            continue
        end, starts = recording_starts(log)
        for phone, group, at, roll in starts:
            sessions[phone, index, group].append((at, roll))
            events.append(at)
    if not events:
        raise ValueError("no video starts in the available home logs")
    first_day = datetime.fromordinal(min(events) // 86400 - 1).strftime("%Y%m%d")
    unreadable = 0
    for path in sorted(videos.glob("????????_*.json")):
        if path.name[:8] < first_day or not path.name[:8].isdigit() or path.is_symlink():
            continue
        try:
            data = json.loads(path.read_text())
            phone, version = data["cam"], data["v"]
            if not isinstance(phone, str) or not isinstance(version, str):
                raise ValueError
            date = datetime.fromtimestamp(int(data["fecha"]) / 1000)
            duration = float(data.get("dur") or 0)
            if not math.isfinite(duration) or duration < 0:
                raise ValueError
        except (OSError, KeyError, TypeError, ValueError, OverflowError):
            unreadable += 1
            continue
        if date > end + timedelta(seconds=3):
            continue
        at = date.toordinal() * 86400 + (date - datetime.combine(date, datetime.min.time())).total_seconds()
        records[phone].append((at, version, duration, path.with_suffix(".track")))

    # No version appears on the start line. Attribute even later discarded starts only within one
    # uninterrupted watch with unambiguous, time-matched version evidence. Never use an update attempt.
    by_phone, unassigned = defaultdict(lambda: defaultdict(list)), defaultdict(int)
    matched = defaultdict(int)
    for phone in records:
        records[phone].sort()
    for (phone, _, _), starts in sessions.items():
        values = records.get(phone, [])
        anchors = []
        for at, roll in starts:
            t = at - roll
            lo = bisect_left(values, (t - 2,))
            options = set()
            for j in range(lo, len(values)):
                if values[j][0] > t + 2:
                    break
                options.add(values[j][1])
            anchors.append(options)
        session = set().union(*anchors)
        for (_, roll), options in zip(starts, anchors):
            choices = options if len(options) == 1 else session
            if len(choices) != 1:
                unassigned[phone] += 1
                continue
            version = next(iter(choices))
            by_phone[phone][version].append(roll)
            matched[phone, version] += int(len(options) == 1)

    result = dict(asOf=end.isoformat(timespec="seconds"), versions=versions, phones=[], unreadable=unreadable)
    counts = defaultdict(int)
    for phone in sorted(set(by_phone) | set(records) | set(unassigned)):
        history = records.get(phone, [])
        if not any(v in versions for _, v, _, _ in history) and not any(v in by_phone[phone] for v in versions):
            continue
        label = next((kind for kind in ("Android", "iPhone", "iPad") if kind in phone), "Phone")
        counts[label] += 1
        item = dict(label=f"{label} {counts[label]}", rows={}, unassigned=unassigned[phone])
        result["phones"].append(item)
        for version in versions:
            starts = by_phone[phone].get(version, [])
            leads, fresh = [], []
            clips = pending = empty = broken = 0
            for i, (at, v, duration, path) in enumerate(history):
                if v != version:
                    continue
                clips += 1
                if not path.is_file() or path.is_symlink():
                    pending += 1
                    continue
                try:
                    track = json.loads(path.read_text())
                    if track.get("source") != "video":
                        pending += 1
                        continue
                    # The top-level series can follow a later bird. Count the earliest
                    # box of any bird, with the flat series as fallback for older tracks.
                    groups = track.get("birds") or [track]
                    times = [float(p["t"]) for bird in groups for p in bird["looks"] if p.get("box")]
                    if any(not math.isfinite(t) or t < 0 or (duration and t > duration + 1) for t in times):
                        raise ValueError
                except (OSError, AttributeError, ValueError, KeyError, TypeError):
                    broken += 1
                    continue
                if not times:
                    empty += 1
                    continue
                leads.append(min(times))
                if i and history[i-1][2] and at - history[i-1][0] - history[i-1][2] > 30:
                    fresh.append(min(times))
            if not starts and not clips:
                continue
            item["rows"][version] = dict(starts=len(starts), without=starts.count(0),
                matched=matched[phone, version], clips=clips, tracks=len(leads), pending=pending, empty=empty,
                broken=broken, median=statistics.median(leads) if leads else None,
                fresh=len(fresh), freshMedian=statistics.median(fresh) if fresh else None)
    return result


def arrival_report(snapshot, target):
    versions = snapshot["versions"]
    lines = ["## Home recording starts and first bird", "",
             f'Local snapshot through {snapshot["asOf"]}. The log omits the version on a recording start.',
             "Matched starts agree with a saved clip on the phone and time after subtracting pre-roll (±2 s).",
             "Other starts count only within a watch with one supported version. A new worker does not date a clip.",
             "The first bird is the earliest box across all birds in the engine's video track. A provisional track",
             "and a completed track without boxes are excluded. Fresh clips follow the previous end by over 30 s.",
             "Changes are percentage points and seconds against the immediately preceding listed version.",
             "A higher share without pre-roll or a shorter median flags a regression. Counts show sample sizes.",
             "A historical flag calls for review. Only observed candidate regressions can fail the candidate.",
             "", "| Phone | Release | No pre-roll | Matched | First bird (n) | Fresh (n) | Clips | Pending / empty / bad | Change | Result |",
             "|---|---|---|---|---|---|---|---|---|---|"]
    failures, compared, candidate = [], 0, False

    def time_cell(value, n):
        return f"{value:.2f} s ({n})" if value is not None else "–"

    for phone in snapshot["phones"]:
        previous = None
        for version in versions:
            row = phone["rows"].get(version)
            prefix = f'| {phone["label"]} | {version} |'
            if not row:
                lines.append(prefix + " – | – | – | – | – | – | – | No observations |")
                previous = None
                continue
            starts, without = row["starts"], row["without"]
            rate = f"{without}/{starts} ({100*without/starts:.1f}%)" if starts else "–"
            lead = time_cell(row["median"], row["tracks"])
            fresh = time_cell(row["freshMedian"], row["fresh"])
            change, verdict = "–", "Reference" if version == versions[0] else "No comparison"
            if (previous and starts and previous["starts"] and row["tracks"] and previous["tracks"]):
                compared += 1
                delta = 100 * (without/starts - previous["without"]/previous["starts"])
                seconds = row["median"] - previous["median"]
                change = f"{delta:+.1f} pp, {seconds:+.2f} s"
                verdict = "FAIL" if delta > 0 or seconds < 0 else "PASS"
            if version == target:
                candidate = True
                if verdict != "PASS":
                    failures.append(f'{phone["label"]} {version} {verdict} {change}')
            lines.append(f'{prefix} {rate} | {row["matched"]} | {lead} | {fresh} | {row["clips"]} | '
                         f'{row["pending"]} / {row["empty"]} / {row["broken"]} | {change} | {verdict} |')
            previous = row
    if not compared:
        failures.append("no comparable home recording baseline")
    if not candidate:
        lines.extend(["", f"{target} has no field observations. The historical comparison cannot establish its performance."])
    counts = ", ".join(f'{p["label"]} {p["unassigned"]}' for p in snapshot["phones"])
    lines.extend(["", f'Unassigned starts across the retained logs by phone are {counts or "unknown"}.',
                  f'Unreadable visit records across the retained period total {snapshot["unreadable"]}.'])
    return lines, failures


def live_check(root):
    targets = [("index.html", LIVE), ("sw.js", LIVE + "sw.js")]
    if (root / "flags.json").is_file():
        targets.append(("flags.json", LIVE + "flags.json"))
    for name, url in targets:
        data = subprocess.check_output(["curl", "-fsS", "--retry", "2", "--max-time", "45", url])
        if data != (root / name).read_bytes():
            raise ValueError(f"live {url} differs from {root / name}, refresh the published package")


def package(root):
    worker = (root / "sw.js").read_bytes()
    page = (root / "index.html").read_bytes()
    version = re.search(rb"const VERSION = 'pajaritos-(v\d+(?:\.\d+)?)'", worker)
    if not version or b'data-version="' + version[1] + b'"' not in page:
        raise ValueError(f"page and service worker versions disagree in {root}")
    version_key(version[1].decode())
    hashes = dict(re.findall(r'\[\s*"([^"]+)",\s*"([a-f0-9]{64})"\s*,?\s*\]', worker.decode()))
    if hashes.get("index.html") != digest(page) or PHOTO not in hashes:
        raise ValueError(f"missing or stale offline manifest in {root}")
    for name, expected in hashes.items():
        path = root / ("index.html" if name == "./" else name)
        if not path.resolve().is_relative_to(root) or digest(path.read_bytes()) != expected:
            raise ValueError(f"offline digest mismatch for {path}")
    catalog = json.loads((root / "models/buscadores.json").read_text())
    tuned = next(f for f in catalog["lista"] if f["id"] == "afinado")
    if digest(b"".join((root / name).read_bytes() for name in tuned["partes"])) != tuned["sha256"]:
        raise ValueError(f"bad tuned finder in {root}")
    headers = next((p for p in (root.parent / "_headers", root.parent / "landing/dist/_headers")
                    if p.is_file()), None)
    flags = root / "flags.json"
    return dict(version=version[1].decode(), worker=digest(worker), page=digest(page),
                photo=hashes[PHOTO], finder=tuned["sha256"], files=len(hashes),
                flags=digest(flags.read_bytes()) if flags.is_file() else None,
                headers=digest(headers.read_bytes()) if headers else None)


# Inspect the real HTML and each static import graph without running application
# code. Check even conditional bindings. Exclude only IDs created by that package
# (its static graph or a module it imports on demand) and absent from its own HTML.
# The browser also records computed ID lookups.
CONTRACT = r"""
const fs = require("node:fs"), path = require("node:path");
const {roots, tools} = JSON.parse(fs.readFileSync(0, "utf8"));
const load = require("node:module").createRequire(path.join(tools,"package.json"));
const acorn = load("acorn"), html = load("parse5");
function documentOf(root) {
  const ids = new Map(), scripts = [];
  function visit(node) {
    const attrs = Object.fromEntries((node.attrs || []).map(a => [a.name,a.value]));
    if (attrs.id) ids.set(attrs.id,1+(ids.get(attrs.id)||0));
    if (node.tagName === "script" && (!attrs.type || /^(module|text\/javascript)$/.test(attrs.type)))
      scripts.push({src:attrs.src, name:attrs.id, text:node.childNodes.map(n=>n.value).join("")});
    for (const child of node.childNodes || []) visit(child);
  }
  visit(html.parse(fs.readFileSync(path.join(root,"index.html"),"utf8")));
  return {ids,scripts};
}
const candidate = documentOf(roots.candidate).ids, results = {};
for (const [label,root] of Object.entries(roots)) {
  if (label === "candidate") continue;
  const {ids,scripts} = documentOf(root), seen = new Set(), calls = [], constants = new Map();
  const dynamic = new Set(), lazy = [];
  function visit(node,file) {
    if (!node || typeof node !== "object") return;
    if (node.type === "ImportExpression" && typeof node.source?.value === "string")
      lazy.push(path.join(path.dirname(file),node.source.value));
    const name = node.callee?.name || node.callee?.property?.name;
    if (node.type === "CallExpression" && ["$","getElementById","querySelector"].includes(name))
      calls.push({name,arg:node.arguments[0],file,line:node.loc.start.line});
    if (node.type === "AssignmentExpression" && node.left?.property?.name === "id" &&
        typeof node.right?.value === "string") dynamic.add(node.right.value);
    if (node.type === "VariableDeclarator" && node.id.name?.startsWith("RUNTIME_") &&
        node.init?.type === "ObjectExpression")
      for (const p of node.init.properties)
        if (p.key?.name && typeof p.value?.value === "string")
          constants.set(node.id.name+"."+p.key.name,p.value.value);
    for (const child of Object.values(node)) {
      if (Array.isArray(child)) child.forEach(c => visit(c,file));
      else if (child?.type) visit(child,file);
    }
  }
  function read(file,source) {
    if (seen.has(file)) return;
    seen.add(file);
    if (source === undefined) {
      if (file.startsWith("../") || path.isAbsolute(file)) throw Error("invalid local module " + file);
      source = fs.readFileSync(path.join(root,file),"utf8");
    }
    const program = acorn.parse(source,{ecmaVersion:"latest",sourceType:"module",locations:true});
    visit(program,file);
    for (const n of program.body) {
      if (n.source && ["ImportDeclaration","ExportNamedDeclaration","ExportAllDeclaration"].includes(n.type))
        read(path.join(path.dirname(file),n.source.value));
    }
  }
  scripts.forEach((s,i) => s.src ? read(s.src) : read("index.html#"+(s.name || i),s.text));
  if (seen.size <= scripts.length || !calls.length) throw Error("no startup imports found");
  // Modules loaded on demand add only the IDs they create: their own lookups run after startup.
  const generating = new Set();
  function collectGenerated(node,file) {
    if (!node || typeof node !== "object") return;
    if (node.type === "AssignmentExpression" && node.left?.property?.name === "id" &&
        typeof node.right?.value === "string") dynamic.add(node.right.value);
    if ((node.type === "ImportExpression" || node.type === "ImportDeclaration" ||
         node.type === "ExportNamedDeclaration" || node.type === "ExportAllDeclaration") &&
        typeof node.source?.value === "string")
      lazy.push(path.join(path.dirname(file),node.source.value));
    for (const child of Object.values(node)) {
      if (Array.isArray(child)) child.forEach(c => collectGenerated(c,file));
      else if (child?.type) collectGenerated(child,file);
    }
  }
  while (lazy.length) {
    const file = lazy.pop();
    if (seen.has(file) || generating.has(file)) continue;
    generating.add(file);
    if (file.startsWith("../") || path.isAbsolute(file)) throw Error("invalid local module " + file);
    collectGenerated(acorn.parse(fs.readFileSync(path.join(root,file),"utf8"),
      {ecmaVersion:"latest",sourceType:"module"}),file);
  }
  const required = new Map(), generated = new Set();
  for (const {name,arg,file,line} of calls) {
    let id = arg?.value ?? constants.get(arg?.object?.name+"."+arg?.property?.name);
    if (arg?.type === "TemplateLiteral" && !arg.expressions.length) id = arg.quasis[0].value.cooked;
    if (typeof id !== "string") continue;
    if (name === "querySelector") id = id.match(/^#([\w-]+)/)?.[1];
    if (!id) continue;
    if (!ids.has(id) && dynamic.has(id)) { generated.add(id); continue; }
    if (!required.has(id)) required.set(id,file+":"+line);
  }
  const missing = [...required].filter(([id]) => candidate.get(id) !== 1)
    .map(([id,source]) => ({id,source,count:candidate.get(id)||0}));
  results[label] = {modules:seen.size,reads:calls.length,required:required.size,
    generated:[...generated].sort(),missing,removed:[...ids.keys()].filter(id=>!candidate.has(id))};
}
console.log(JSON.stringify(results));
"""


def startup_contracts(roots, cached):
    app = roots["candidate"]
    folders = [app.parent, *app.parents[1:3], Path(__file__).resolve().parents[2]]
    tools = next((p / "tools" for p in folders if (p / "tools/node_modules/acorn").is_dir()), None)
    if not tools:
        raise ValueError("install the project tools dependencies to check startup IDs")
    options = {"tools": tools, "roots": {**roots, **{f"cached-{n}": p for n, p in enumerate(cached)}}}
    node = os.environ.get("PLAYWRIGHT_NODEJS_PATH", "node")
    return json.loads(subprocess.check_output([node, "-e", CONTRACT], input=json.dumps(options, default=str).encode()))


def contract_failures(manifest):
    return [f'{role} {item["source"]} needs a single #{item["id"]} (found {item["count"]})'
            for role, data in manifest.get("contracts", {}).items() for item in data["missing"]]



# Use the in-process JS API shipped inside Playwright's Python wheel. Only that
# API exposes the WebKit Inspector session needed for a real JS heap snapshot.
# An unsupported driver is a measurement failure, never an RSS substitution.
BROWSER = r"""
const fs = require("node:fs");
const path = require("node:path");
const {setTimeout: delay} = require("node:timers/promises");
const cfg = JSON.parse(fs.readFileSync(0, "utf8"));
const pw = require(cfg.driver);
const {PNG} = require(path.join(cfg.driver, "lib/utilsBundle.js"));
const {engine, language, orientation, root, output, seconds} = cfg;
const result = {errors: [], taps: {}, shots: [], steps: [], journey:cfg.journey};
const origin = cfg.journey ? "https://gate.local" : "https://pajaritos.test";
const url = origin + "/app/" + (cfg.journey && (!cfg.screens || cfg.collision) ? "?diag" : "");
const webkit = engine === "webkit";
function stage(name) {
  console.error(new Date().toISOString(), name);
}
const viewport = orientation === "portrait" ? {width:390, height:844} : {width:844, height:390};
const profile = {...pw.devices[webkit ? "iPhone 13" : "Pixel 7"], viewport, screen:viewport,
  locale: {es:"es-AR", en:"en-US", ja:"ja-JP"}[language], timezoneId:"America/Argentina/Cordoba",
  serviceWorkers:"allow", ignoreHTTPSErrors:true, colorScheme:"light"};
if (webkit) profile.userAgent = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_7_1 like Mac OS X) " +
  "AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/148.0.0.0 Mobile/15E148 Safari/604.1";
function error(message) {
  if (result.errors.length < 8) result.errors.push(String(message).slice(0, 250));
}

// Fulfil only packaged GETs. Read startup files before opening a browser so a
// slow build disk cannot masquerade as a change to page load or tab latency.
const types = {js:"text/javascript",css:"text/css",html:"text/html",json:"application/json",
  wasm:"application/wasm",webp:"image/webp",svg:"image/svg+xml",png:"image/png",woff2:"font/woff2",ico:"image/x-icon",
  webmanifest:"application/manifest+json",jpg:"image/jpeg",ttf:"font/ttf"};
let assets;
function preload(folder) {
  const assets = new Map();
  const worker = fs.readFileSync(path.join(folder,"sw.js"));
  assets.set("sw.js", worker);
  const flags = path.join(folder,"flags.json");
  if (fs.existsSync(flags)) assets.set("flags.json",fs.readFileSync(flags));
  assets.version = worker.toString().match(/const VERSION = 'pajaritos-(v\d+(?:\.\d+)?)'/)[1];
  // Site tests dispatch all requests through the Worker and its real assets.
  if (cfg.entry) return assets.set("index.html",fs.readFileSync(path.join(folder,"index.html")));
  const files = worker.toString().matchAll(/\[\s*"([^"]+)",\s*"[a-f0-9]{64}"/g);
  for (const [,file] of files) {
    if (file !== "./" && !file.includes("..") && (!file.endsWith(".onnx") || file.includes("birds_ar")))
      assets.set(file,fs.readFileSync(path.join(folder,file)));
  }
  const tuned = JSON.parse(assets.get("models/buscadores.json")).lista.find(f => f.id === "afinado");
  for (const file of tuned.partes) assets.set(file,fs.readFileSync(path.join(folder,file)));
  if (cfg.viewer) {
    // The online viewer has its own worker and is outside the phone manifest.
    for (const dir of ["multivista",assets.version + "/multivista"]) {
      const base = path.join(folder,dir);
      if (!fs.existsSync(base)) continue;
      for (const rel of fs.readdirSync(base,{recursive:true})) {
        const file = path.join(dir,rel);
        if (types[path.extname(rel).slice(1)] && !assets.has(file) && fs.statSync(path.join(folder,file)).isFile())
          assets.set(file,fs.readFileSync(path.join(folder,file)));
      }
    }
    if (!assets.has("multivista/index.html") || !assets.has("multivista/sw.js"))
      throw Error("viewer not present in the site package");
    assets.tags = new Map([...assets].map(([name,bytes]) =>
      [name,'"'+require("node:crypto").createHash("sha256").update(bytes).digest("hex")+'"']));
    assets.externalViewer = assets.get("multivista/index.html").includes("viewer-ui.js");
  }
  assets.folder = folder;
  const file = ["../_headers","../landing/dist/_headers"].map(p => path.resolve(folder,p)).find(p => fs.existsSync(p));
  if (file) {
    const lines = fs.readFileSync(file,"utf8").split("/app/*").pop().split("\n");
    assets.policies = lines.filter(l => /^\s*Content-Security-Policy:/i.test(l)).map(l => l.split(": ").slice(1).join(": "));
  }
  return assets;
}
function headers(name) {
  const policy = assets.policies?.[path.basename(name) === "finder-worker.js" ? 1 : 0];
  return {...(policy && {"content-security-policy":policy}),
    "content-type":types[name.split(".").pop()] || "application/octet-stream",
    "cross-origin-opener-policy":"same-origin", "cross-origin-embedder-policy":"require-corp",
    "cross-origin-resource-policy":"same-origin","cache-control":"public, max-age=0, must-revalidate, no-transform"};
}

// Run the actual Worker and static asset router, without bindings to production.
// A previous root may be a presentation page. The proxy drops third-party requests.
let serving, pendingScan, switching, offline = false, checkingEntry = false;
let overrideFlags;
const workers = [];
async function siteWorker({dir,config}) {
  const {Miniflare,Response:LocalResponse} = require(path.join(cfg.deps,"miniflare"));
  const esbuild = require(path.join(cfg.deps,"esbuild")), a = config.assets;
  const code = esbuild.buildSync({entryPoints:[path.resolve(dir,config.main)],bundle:true,write:false,
    platform:"neutral",format:"esm",external:["cloudflare:*"],logLevel:"silent"}).outputFiles[0].text;
  const mf = new Miniflare({host:"127.0.0.1",port:0,cf:false,logRequests:false,enableDevRegistry:false,
    workers:[{config:{name:config.name,compatibilityDate:config.compatibility_date,
      manifest:{mainModule:"index.js",modulesRoot:dir,modules:{"index.js":{type:"esm",contents:code}}},
      env:{[a.binding]:{type:"assets"}},assets:{directory:path.resolve(dir,a.directory),
        hasUserWorker:true,runWorkerFirst:a.run_worker_first,htmlHandling:a.html_handling}},
      dev:{rootPath:dir,outboundService:{type:"fetcher",handler:() => new LocalResponse(null,{status:403})}}}]});
  workers.push(mf);
  await mf.ready;
  return mf;
}
async function serveEntry(req,res,u) {
  if (offline) return res.destroy();
  if (u.origin !== origin || req.method !== "GET") {
    if (checkingEntry) error("unexpected app request " + req.method + " " + u.pathname);
    return res.writeHead(403).end();
  }
  if (u.pathname === "/app/flags.json" && overrideFlags) {
    return res.writeHead(200,{"content-type":"application/json","cache-control":"no-store"})
      .end(JSON.stringify(overrideFlags));
  }
  const headers = {...req.headers,"accept-encoding":"identity"};
  delete headers.host;
  delete headers.connection;
  const r = await serving.dispatchFetch(u.href,{headers,redirect:"manual"});
  const out = Object.fromEntries(r.headers);
  const bytes = Buffer.from(await r.arrayBuffer());
  for (const key of ["connection","transfer-encoding","content-encoding","content-length"]) delete out[key];
  if (checkingEntry && (r.status === 302 || ["/","/en/","/app/"].includes(u.pathname)))
    result.routes.push({path:u.pathname,status:r.status,location:out.location,bytes:bytes.length,
      cache:out["cache-control"],cookie:!!out["set-cookie"]});
  res.writeHead(r.status,{...out,"content-length":bytes.length}).end(bytes);
}

// Normal request routing cannot see service worker fetches. Give the release
// its own HTTPS origin, reachable only through this loopback test proxy.
// Never connect to another host. pajaritos.test is the app's public test host.
async function updateServer() {
  const server = require("node:https").createServer(cfg.tls, (req, res) => {
    const u = new URL(req.url,origin);
    if (cfg.entry) return serveEntry(req,res,u).catch(e => {
      if (checkingEntry && !res.destroyed) error(u.pathname + " " + e.message);
      res.destroy();
    });
    if (offline) return res.destroy();
    if (cfg.viewer && req.method === "GET" && u.origin === origin) {
      const reply = (status,meta,data) => {
        const send = () => {
          if (!res.destroyed) res.writeHead(status,meta).end(data);
        };
        if (switching && cfg.delay) setTimeout(send,cfg.delay);
        else send();
      };
      if (u.pathname === "/multivista/")
        return reply(302,{location:origin+"/app/multivista/","cache-control":"no-store"});
      if (u.pathname.startsWith("/app/")) {
        const file = u.pathname.slice(5) + (u.pathname.endsWith("/") ? "index.html" : "");
        const bytes = assets.get(file);
        if (!bytes) return reply(404,{"cache-control":"no-store"});
        const etag = assets.tags.get(file);
        const h = {...headers(file),etag};
        if (switching && file.endsWith("/viewer-ui.js")) switching.bundleRequests++;
        if (req.headers["if-none-match"] === etag) return reply(304,h);
        return reply(200,{...h,"content-length":bytes.length},bytes);
      }
    }
    // Screen-only runs need an empty catalogue on their isolated app host.
    // The site run exercises the real Worker and its own catalogue.
    if (cfg.screens && req.method === "GET" && u.origin === origin && u.pathname === "/downloads/available.json")
      return res.writeHead(200,{"content-type":"application/json","cache-control":"no-store"}).end('{"files":[]}');
    const file = u.pathname.slice(5) || "index.html";
    if (req.method !== "GET" || u.origin !== origin || !u.pathname.startsWith("/app/") || file.includes(".."))
      return res.writeHead(403).end();
    const bytes = assets.get(file);
    if (!bytes) {
      if (file.endsWith(".js")) error("unserved module " + file);
      return res.writeHead(404).end();
    }
    const serve = () => res.writeHead(200,{...headers(file),"content-length":bytes.length}).end(bytes);
    if (pendingScan && file.endsWith("/multivista/join-code-scan.js")) {
      pendingScan.push(serve);
      return;
    }
    serve();
  });
  const proxy = require("node:http").createServer((req,res) => res.writeHead(403).end());
  proxy.on("connect", (req, socket, head) => {
    if (req.url !== new URL(origin).hostname + ":443") return socket.destroy();
    socket.write("HTTP/1.1 200 Connection Established\r\n\r\n");
    if (head.length) socket.unshift(head);
    server.emit("connection", socket);
  });
  await new Promise(resolve => proxy.listen(0,"127.0.0.1",resolve));
  proxy.unref();
  return {server:"http://127.0.0.1:" + proxy.address().port};
}

function install({photo, quiet, journey, seedFinder}) {
  // A new tab starts on an opaque about:blank document without storage.
  if (window !== window.top || location.protocol !== "https:") return;
  localStorage.setItem("pajaritos-tour","1");
  // A fresh profile must exercise the shipping default. Seed a saved choice
  // only on a previous release, and never overwrite an update or manual edit.
  if (!localStorage.getItem("pajaritos-settings"))
    localStorage.setItem("pajaritos-settings", JSON.stringify({startDelaySeconds:"0",
      finderId:seedFinder,fullScreenWhileWatching:false,recordSound:false,country:"AR"}));
  performance.setResourceTimingBufferSize(1200);
  const g = window.gate = {draws:0, frames:0, visual:[], bad:[], ready:null, first:null, reports:[],
    mediaLog:[], cameraEvents:[], policy:[], lastLook:[], twoStep:[],
    storedOnLoad:JSON.parse(localStorage.getItem("pajaritos-settings")).finderId || null,
    seenOnLoad:localStorage.getItem("pajaritos-seen-version")};
  navigator.serviceWorker?.addEventListener("message", ({data}) => {
    if (data?.type === "install-error")
      g.installError = {version:data.version,reason:String(data.reason).slice(0,300)};
  });
  document.addEventListener("securitypolicyviolation", e => {
    if (g.policy.length < 5) g.policy.push({directive:e.effectiveDirective, blocked:e.blockedURI,
      source:e.sourceFile?.slice(0,120),line:e.lineNumber});
  });
  const el = id => id === "visit" ? document.querySelector(".visit-card .actions button") :
    id === "date-pick" ? document.querySelector("#visit-shortcuts .date-pick") :
    id === "finder-details" ? document.querySelector("#finder-advanced > summary") :
    id === "finder-tuned" ? document.querySelector('.finder-option[data-id="tuned"] label') :
    document.getElementById(id);
  const visible = e => e && e.getClientRects().length && getComputedStyle(e).visibility === "visible";
  const clock = () => performance.now();
  // Follow the module graph already in this document, including a versioned
  // directory. Importing an unrelated copy would invalidate the watch metrics.
  g.url = file => new URL(file + ".js",document.querySelector('script[type="module"][src$="js/main.js"]').src).href;
  g.load = file => import(g.url(file));
  g.toasts = [];
  document.addEventListener("DOMContentLoaded", () => {
    const toast = el("toast");
    if (!toast) return;
    new MutationObserver(() => {
      const message = el("toast-text").textContent;
      if (toast.classList.contains("is-on") &&
          /No se pudo abrir esta pantalla|Couldn.t open this screen|画面を開けませんでした/i.test(message))
        g.toasts.push(message);
    }).observe(el("toast-text"),{subtree:true,childList:true,characterData:true});
  });
  // Multivista alone resumes a watch after an app-requested reload. Keep every
  // home request in this context. Never forward pictures or recordings.
  if (journey) {
    const nativeFetch = window.fetch.bind(window);
    window.fetch = async (input, init) => {
      const u = new URL(input.url || input, location.href);
      if (u.origin !== location.origin || !u.pathname.startsWith("/app/_")) return nativeFetch(input, init);
      if (u.pathname === "/app/_diag") {
        const line = String(init?.body || "");
        if (line.includes("two-step") && g.twoStep.length < 100)
          g.twoStep.push({at:clock()-g.start,line:line.slice(0,320)});
        const m = line.match(/watch finder duty: .*?([0-9]+) looks\/min, ([0-9]+) ms\/look/);
        if (m) g.reports.push({perMinute:+m[1],meanMs:+m[2],at:clock()-g.start,line});
        // Separate a slow look from the app deliberately looking less often.
        if (g.start && /still image \d+ ms|throttle:|freeze \d+ gaps?/.test(line) && g.cameraEvents.length < 100)
          g.cameraEvents.push({at:clock()-g.start,line:line.slice(0,300)});
        if (/recorder:|could not store|stored visit|end check:|could not open|still image/.test(line)
            && g.mediaLog.length < 30) g.mediaLog.push(line.slice(0,210));
        if (line.includes(" · look ")) {
          g.lastLook.push(line.slice(0,230));
          if (g.lastLook.length > 3) g.lastLook.shift();
        }
      }
      const response = u.pathname === "/app/_inventory" ? {ids:[],clockTimes:[]} : {};
      return new Response(JSON.stringify(response), {headers:{"content-type":"application/json"}});
    };
  }
  let lastFrame = clock(), stepStart = lastFrame, gap = 0, count = 0;
  g.mark = () => {
    const now = clock(), info = {elapsed:now-stepStart, frames:count, raf:Math.max(gap,now-lastFrame)};
    stepStart = lastFrame = now;
    gap = count = 0;
    return info;
  };
  // Retain mediaDevices on WebKit. Deliver real canvas frames to the app's
  // own video, motion detection, inference workers and MediaRecorder.
  const devices = g.devices = navigator.mediaDevices;
  if (!devices) throw Error("secure media devices missing");
  devices.enumerateDevices = async () => [{kind:"videoinput", deviceId:"fixture", label:"Fixture camera"}];
  devices.getUserMedia = async options => {
    if (!options.video || options.audio) throw Error("fixture requires silent video");
    const bird = new Image();
    bird.src = photo;
    await bird.decode();
    const c = document.createElement("canvas");
    c.width = 1920;
    c.height = 1080;
    const ctx = c.getContext("2d"), stream = c.captureStream(30);
    const t0 = clock();
    // A moving bird, then an empty scene. Exercise recording as well as standby.
    function draw() {
      if (!stream.active) return;
      const t = (clock() - t0) / 1000;
      ctx.fillStyle = "#92ab7b";
      ctx.fillRect(0,0,c.width,c.height);
      if (!quiet && t % 30 < 12) ctx.drawImage(bird, 360 + 140*Math.sin(t), 135, 1200, 810);
      ctx.fillStyle = "#e4d5ac";
      ctx.fillRect(1650 - 55*(t % 25), 1020, 100, 42);
      g.draws++;
      setTimeout(draw, 1000/30);
    }
    draw();
    g.stream = stream;
    return stream;
  };
  // Watch every startup frame for untranslated text and disappearing content.
  function startup() {
    const now = clock();
    gap = Math.max(gap, now-lastFrame);
    g.frameAt = now;
    lastFrame = now;
    count++;
    requestAnimationFrame(startup);
    // Navigation can spend most of a second waiting for a response.
    // Observe the full first second of visible frames even on a slow load.
    if (g.ready && now-g.first > 1100 && (g.picture || now-g.first > 2500)) return;
    const b = el("watch-toggle");
    const skeleton = visible(document.querySelector(".first-watch"));
    const picture = document.querySelector(skeleton ? ".first-camera img" : "#watch-photo img");
    if (picture?.naturalWidth && visible(picture)) g.picture ??= now;
    const state = skeleton ? "skeleton" : visible(b) ? "watch" : "blank";
    if (state !== "blank") g.first ??= now;
    if (g.visual.at(-1)?.state !== state) {
      const html = document.documentElement;
      g.visual.push({ms:now,state,started:html.hasAttribute("data-started"),
        migrating:html.hasAttribute("data-migrating"),progress:!!el("status")?.textContent.trim(),
        picture:!!(picture?.naturalWidth && visible(picture))});
    }
    if (state === "watch" && /\{\{/.test(b.textContent)) g.bad.push("untranslated button");
    if (state === "watch" && !b.disabled && document.documentElement.hasAttribute("data-started")) {
      g.ready ??= now;
      const r = b.getBoundingClientRect();
      if (b.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))) g.actionable ??= now;
    }
  }
  requestAnimationFrame(startup);

  g.aim = id => {
    const b = el(id), r = b.getBoundingClientRect();
    const x = Math.round(r.left + r.width/2), y = Math.round(r.top + r.height/2);
    const hit = document.elementFromPoint(x,y);
    const name = e => e && (e.id || e.className?.baseVal || e.tagName);
    const point = {x,y,hit:name(hit),ok:!!hit && b.contains(hit) && !b.disabled && !!visible(b),
      label:b.textContent.trim().slice(0,60)};
    g.touch = null;
    g.click = null;
    document.addEventListener("click", e => {
      g.click = {ms:clock(),trusted:e.isTrusted,inside:b.contains(e.target)};
    }, {once:true,capture:true});
    document.addEventListener("touchstart", e => {
      const t = e.touches[0], actual = document.elementFromPoint(t.clientX,t.clientY);
      g.touch = {ms:clock(), hit:name(actual), ok:e.isTrusted && b.contains(e.target) && b.contains(actual)};
    }, {once:true,capture:true});
    return point;
  };
  g.effect = action => {
    const b = el("watch-toggle"), on = b.classList.contains("is-on");
    if (action === "start") return b.disabled || on;
    if (action === "stop") return !on && !g.activity.watching && !el("camera-view").classList.contains("is-watching");
    if (action === "play") {
      const movie = el("visit-video");
      return !!visible(movie) && !movie.paused && !movie.ended && !movie.error;
    }
    if (action === "pause") return el("visit-video").paused;
    if (action === "close-visit") return !visible(el("visit-dialog")) && el("visit-video").paused;
    if (action === "visit") return !!visible(el("visit-dialog"));
    if (action === "tour") return !el("tour").hidden && !!visible(el("tour"));
    if (action === "qr-scanner")
      return el(action)?.classList.contains("is-on") && !!visible(el(action));
    if (action === "close-tour") return el("tour").hidden;
    if (action === "close-qr") return !el("qr-scanner")?.classList.contains("is-on");
    if (action === "release-notes") return !el("whats-new-dialog").classList.contains("is-on");
    if (action === "downloads") return !!visible(el("more-downloads")) && !el("more-downloads").hidden;
    if (action === "app-info") return !!visible(el("more-app")) && el("more-downloads").hidden;
    if (action === "connection") return el("settings-tab-connection").getAttribute("aria-selected") === "true";
    if (action === "finder-list") return el("settings-tab-species").getAttribute("aria-selected") === "true";
    if (action === "finder-details") return el("finder-advanced").open;
    if (action === "finder-tuned") return el("setting-finder-id").value === "tuned";
    if (action === "local") return !visible(el("joining-screen")) && !el("tab-watch").closest("[inert]");
    if (action === "requested") return !!g.click;
    if (action === "date" || action === "close-date") return el("date-picker").open === (action === "date");
    if (action === "filters" || action === "close-filters")
      return el("visit-filter-sheet").open === (action === "filters");
    if (action === "appearance") return el("settings-tab-appearance").getAttribute("aria-selected") === "true"
      && !!visible(el("country-find"));
    if (action === "country") return !!visible(el("country-search")) && el("country-dialog").open;
    if (action === "close-country") return !el("country-dialog").open;
    if (action === "stats") return !!visible(el("stats-view")) && el("show-stats").getAttribute("aria-pressed") === "true";
    if (action === "settings-view") return !!visible(el("settings-view")) && el("show-settings").getAttribute("aria-pressed") === "true";
    const panel = el("panel-" + action);
    return el("tab-" + action).getAttribute("aria-selected") === "true" &&
      panel.classList.contains("is-active") && visible(panel);
  };
  g.begin = async () => {
    const {currentFinderDuty} = await g.load("watch/finder-duty");
    const finder = await g.load("finder/finder");
    const {visits} = await g.load("storage/visit-store");
    const selected = el("setting-finder-id").value;
    const activity = g.activity = await g.load("state/activity");
    const video = el("camera-video");
    let beat = clock(), frame = beat, lastVideo = beat, lastSample = beat;
    const start = g.start = beat, duty = currentFinderDuty();
    const stats = {heartbeat:0, raf:0, beats:0, frames:0, videoGap:0, recordings:0, reports:[], failures:[],
      slowFrames:[],rafOver50:0, rafOver100:0, rafOver500:0, size:[video.videoWidth,video.videoHeight]};
    let recording = false, done = false;
    const fail = what => { if (!stats.failures.includes(what)) stats.failures.push(what); };
    function animation() {
      if (done) return;
      const now = clock();
      const gap = now - frame;
      if (gap > stats.raf) stats.rafAt = now-start;
      stats.raf = Math.max(stats.raf, gap);
      if (gap > 50) stats.rafOver50++;
      if (gap > 100) {
        stats.rafOver100++;
        if (stats.slowFrames.length < 100)
          stats.slowFrames.push({at:now-start,gap,recording:!!activity.recording});
      }
      if (gap > 500) stats.rafOver500++;
      stats.frames++;
      frame = now;
      requestAnimationFrame(animation);
    }
    function picture() {
      const now = clock();
      if (now-lastVideo > stats.videoGap) stats.videoGapAt = now-start;
      stats.videoGap = Math.max(stats.videoGap, now-lastVideo);
      lastVideo = now;
      g.frames++;
      if (!done) video.requestVideoFrameCallback(picture);
    }
    function heartbeat() {
      const now = clock();
      if (now-beat > stats.heartbeat) stats.heartbeatAt = now-start;
      stats.heartbeat = Math.max(stats.heartbeat, now-beat);
      stats.beats++;
      beat = now;
      if (document.hidden || !activity.watching || !g.stream.active || activity.cameraIssue) fail("watch interrupted");
      if (activity.recordingFailed) fail("recording failed");
      if ((finder.finder && finder.finder.id !== selected) || currentFinderDuty() !== duty)
        fail("finder changed");
      if (activity.recording && !recording) stats.recordings++;
      recording = activity.recording;
      // This is exactly the app's minute log producer in watch-loop.js.
      // Public mode has no diagnostic uploader or competing report consumer.
      if (!journey && now - lastSample >= 60000) {
        const sample = duty.report();
        if (sample) {
          stats.reports.push({...sample, at:now-start});
          lastSample = now;
        }
      }
    }
    requestAnimationFrame(animation);
    video.requestVideoFrameCallback(picture);
    const timer = setInterval(heartbeat, 20);
    g.end = () => {
      done = true;
      clearInterval(timer);
      heartbeat();
      const now = clock();
      if (now-frame > stats.raf) stats.rafAt = now-start;
      stats.raf = Math.max(stats.raf, now - frame);
      if (now-lastVideo > stats.videoGap) stats.videoGapAt = now-start;
      if (journey) stats.reports = g.reports;
      return {...stats, elapsed:now-start, videoFrames:g.frames, draws:g.draws,
        mediaLog:g.mediaLog,lastLook:g.lastLook,policy:g.policy,cameraEvents:g.cameraEvents,
        throttle:JSON.parse(localStorage.getItem("pajaritos-throttle") || "{}"),
        videoGap:Math.max(stats.videoGap, now-lastVideo), finder:finder.finder?.id,selected,
        twoStep:{lines:g.twoStep,enabled:finder.IS_TWO_STEP_ENABLED,
          finder:finder.currentConfirmationFinder?.()?.id,name:finder.CONFIRMATION_FINDER_NAME,
          visits:visits.filter(v => v.blob?.size).map(v => ({id:String(v.id),by:v.confirmation?.by,
            clock:new Date(v.recordedAt).toTimeString().slice(0,8),
            score:v.confirmation?.score,where:v.confirmation?.where,hidden:!!v.unconfirmed}))},
        lookSource:journey ? "_diag" : "currentFinderDuty.report()",
        speedLog:JSON.parse(localStorage.getItem("pajaritos-finder-speeds") || "{}")};
    };
  };
}

// A correctly sized PNG can still contain the initial mobile page scaled
// into its upper left corner. Reject a matching pair of solid gutters.
// A solid frame before first paint has no content rectangle and is valid.
function scaledClip(image) {
  const {width,height,data} = image, corner = data.length-4;
  let right = 0, bottom = 0;
  for (let i=0; i<corner; i+=4) {
    if (Math.abs(data[i]-data[corner]) <= 6 && Math.abs(data[i+1]-data[corner+1]) <= 6 &&
        Math.abs(data[i+2]-data[corner+2]) <= 6) continue;
    right = Math.max(right,1+(i/4)%width);
    bottom = 1+Math.floor(i/4/width);
  }
  const scale = right/width;
  if (scale > 0.2 && scale < 0.95 && Math.abs(scale-bottom/height) < 0.01)
    return right+"x"+bottom+" in "+width+"x"+height;
}

function changed(a, b) {
  if (a.width !== b.width || a.height !== b.height) return null;
  let pixels = 0;
  for (let i=0; i<a.data.length; i+=4) {
    if (Math.max(...[0,1,2].map(k => Math.abs(a.data[i+k]-b.data[i+k]))) > 32) pixels++;
  }
  return pixels / (a.width*b.height);
}

// Playwright tests a predicate's immediate return for truthiness. An async
// predicate returns a Promise even when that Promise resolves to false.
// Poll the resolved value, including through service-worker navigations.
async function waitForValue(page, label, predicate, arg, timeout=45000) {
  const until = performance.now() + timeout;
  const expired = () => new Error("Timed out waiting for " + label);
  while (performance.now() < until) {
    let timer;
    try {
      const value = await Promise.race([
        page.evaluate(predicate,arg),
        new Promise((_,reject) => { timer = setTimeout(() => reject(expired()),until-performance.now()); })
      ]);
      if (value) return value;
    } catch (e) {
      if (!/execution context was destroyed|because of a navigation|cannot find context/i.test(e.message)) throw e;
    } finally {
      clearTimeout(timer);
    }
    await delay(120);
  }
  throw expired();
}

async function waitForFinder(page) {
  await waitForValue(page,"tuned finder download",async () => {
    const {finderCatalog} = await window.gate.load("finder/catalog");
    const {isFinderDownloaded} = await window.gate.load("storage/finder-cache");
    const tuned = finderCatalog.find(f => f.id === "tuned");
    return tuned && await isFinderDownloaded(tuned);
  });
  stage("finder cached");
}

async function startup(page) {
  stage("navigation");
  // At navigation commit Chromium may still report the default 980px layout.
  // Sampling its scale then applying it after the viewport tag takes effect
  // shrinks the screenshot. Pin the clip to this phone profile instead.
  const session = webkit ? null : await page.context().newCDPSession(page);
  async function capture() {
    const rect = {x:0,y:0,...viewport};
    if (webkit) {
      const inspector = page._connection.toImpl(page).delegate._session;
      const {dataURL} = await inspector.send("Page.snapshotRect",{...rect,coordinateSystem:"Viewport",
        omitDeviceScaleFactor:true,format:"png"});
      return Buffer.from(dataURL.split(",")[1],"base64");
    }
    // Request the CSS viewport directly. Sampling the layout to derive a
    // second scale can race the page's viewport meta tag during the first paint.
    const shot = await session.send("Page.captureScreenshot",{
      format:"png",clip:{...rect,scale:1},captureBeyondViewport:false
    });
    return Buffer.from(shot.data,"base64");
  }
  await page.goto(url, {waitUntil:"commit"});
  const start = performance.now(), committed = Date.now();
  const shots = await Promise.all(cfg.shots.map(async ms => {
    if (ms) await delay(Math.max(0, ms - (performance.now()-start)));
    const name = ms + ".png";
    const attempts = [];
    let at, bytes;
    for (;;) {
      at = performance.now()-start;
      try {
        bytes = await capture();
        break;
      } catch (e) {
        const reason = e.message.slice(0,160);
        attempts.push({at,returned:performance.now()-start,reason});
        // Chrome can reject the first request before a surface is available.
        // Never replace a real frame or move a later sample. Leave time for
        // the next compositing frame before retrying a rejected request.
        if (!webkit && ms === 0 && attempts.length < 3 &&
            /Page\.captureScreenshot\): Unable to capture screenshot$/.test(reason) &&
            performance.now()-start < 72) {
          await delay(8);
          if (performance.now()-start < 80) continue;
        }
        (result.captureFailures ??= []).push({ms,attempts});
        (result.captureErrors ??= []).push(ms + " ms: " + reason);
        break;
      }
    }
    return {ms, at, returned:performance.now()-start, name, bytes, attempts};
  }));
  await session?.detach().catch(() => {});
  await page.waitForFunction(() => window.gate?.ready);
  stage("cold page ready");
  result.startup = await page.evaluate(committed => {
    const g = window.gate, paint = performance.getEntriesByType("paint");
    return {version:document.documentElement.dataset.version, lang:document.documentElement.lang,
      visual:g.visual, bad:g.bad, ready:g.ready, actionable:g.actionable, paint:paint[0]?.startTime ?? g.first,
      paintSource:paint[0]?.name ?? "first visible rAF", size:[innerWidth,innerHeight],
      userAgent:navigator.userAgent, isolated:crossOriginIsolated,
      commit:committed-performance.timeOrigin, policy:g.policy};
  },committed);
  await waitForFinder(page);
  await page.waitForFunction(() => document.querySelector("#watch-photo img")?.naturalWidth);
  const picture = await page.evaluate(() => ({...window.gate.mark(), response:window.gate.picture}));
  result.steps.push({name:"loaded", file:"settled.png", ...picture});
  await delay(350);
  const settled = PNG.sync.read(await page.screenshot({scale:"css",caret:"initial", path:path.join(output,"settled.png")}));
  // A bad capture fails startup independently of the subsequent watch.
  for (const {ms,at,returned,name,bytes,attempts} of shots) {
    if (!bytes) continue;
    fs.writeFileSync(path.join(output,name),bytes);
    const image = PNG.sync.read(bytes);
    const scaled = scaledClip(image);
    if (scaled) result.startup.bad.push("scaled viewport at " + ms + " ms: " + scaled);
    if (image.width !== viewport.width || image.height !== viewport.height)
      result.startup.bad.push("wrong screenshot dimensions at " + ms + " ms: " + image.width + "x" + image.height);
    const before = cfg.previous && path.join(cfg.previous,name);
    const difference = before && fs.existsSync(before) ? changed(image,PNG.sync.read(fs.readFileSync(before))) : null;
    const sha256 = require("node:crypto").createHash("sha256").update(bytes).digest("hex");
    result.shots.push({ms, at, returned, attempts, difference, sha256,size:[image.width,image.height],toSettled:changed(image,settled)});
  }
}

async function tap(page, action, id, name=action) {
  await page.evaluate(() => window.gate.mark());
  const point = await page.evaluate(id => window.gate.aim(id), id);
  const tap = result.taps[name] = {point};
  if (!point.ok) throw Error(action + " covered or off screen " + JSON.stringify(point));
  // Count the delivery queue and the first frame with the requested state.
  // No locator retries, forced clicks, synthetic events or scroll-into-view.
  const start = performance.now();
  await page.touchscreen.tap(point.x, point.y);
  const effect = await page.waitForFunction(action => {
    const g = window.gate;
    if (g.touch && g.frameAt >= g.touch.ms && g.effect(action))
      return {touch:g.touch,click:g.click,ms:performance.now()};
  }, action, {timeout:cfg.screens ? 2000 : 3000}).catch(async reason => {
    // The app can accept a trusted tap and fail to display a deferred panel.
    // Preserve that distinction even when the target state never arrives.
    tap.delivery = await page.evaluate(() => ({
      touch:window.gate?.touch,click:window.gate?.click
    })).catch(() => null);
    throw reason;
  });
  tap.ms = performance.now()-start;
  Object.assign(tap, {effect:await effect.jsonValue()});
  await effect.dispose();
  if (!tap.effect.touch.ok || !tap.effect.click?.trusted || !tap.effect.click.inside)
    throw Error(action + " missing or retargeted input");
  tap.frames = await page.evaluate(() => window.gate.mark());
  if (action === "settings" || tap.ms > 500) {
    tap.modules = await page.evaluate(({touch,ms}) =>
      performance.getEntriesByType("resource").filter(r => r.startTime >= touch.ms && r.startTime < ms &&
        new URL(r.name).pathname.endsWith(".js")).map(r => ({
          name:new URL(r.name).pathname,start:r.startTime-touch.ms,worker:r.workerStart,
          duration:r.duration,end:r.responseEnd-touch.ms,bytes:r.transferSize
        })).slice(-30),tap.effect);
  }
  return tap;
}

async function checkpoint(page, name, timing) {
  const file = name + ".jpg";
  result.steps.push({name,file,...timing});
  await page.screenshot({path:path.join(output,file),scale:"css",caret:"initial",type:"jpeg",quality:84});
}

// After navigation, inspect every button before interacting with any one
// card. An element can be fully inside the viewport but under the camera.
// Do not click Save, Delete or an unexpected target to find out.
async function checkButtons(page, name) {
  const scan = await page.evaluate(deep => {
    const panel = document.querySelector(".panel.is-active");
    const camera = document.getElementById("camera-view");
    const tabs = document.querySelector("nav.tabs");
    const banner = document.getElementById("multivista-banner");
    const cards = [...document.querySelectorAll(".visit-card")];
    const rect = e => e?.getBoundingClientRect();
    const round = n => Math.round(n * 10) / 10;
    const bounds = r => [r.left,r.top,r.width,r.height].map(round);
    const preview = rect(camera);
    const dock = rect(tabs);
    const scan = {panel:panel?.id,watching:camera?.classList.contains("is-watching"),
      at:performance.now(),scroll:scrollY,camera:bounds(preview),tabs:bounds(dock),buttons:[]};
    if (deep) {
      scan.viewport = [innerWidth,innerHeight];
      scan.overflow = Math.max(document.documentElement.scrollWidth-innerWidth, panel.scrollWidth-panel.clientWidth);
      const overlay = rect(document.getElementById("camera-overlay"));
      const video = document.getElementById("camera-video");
      scan.aligned = !!video.srcObject?.active && video.readyState >= 2 &&
        ["left","top","width","height"].every(k => Math.abs(rect(video)[k]-overlay[k]) <= 1);
    }
    const selector = 'button,[role="button"],input:is([type=button],[type=submit],[type=reset],[type=image])' +
      (deep ? ',#setting-camera-id' : '');
    for (const b of document.querySelectorAll(selector)) {
      if (!b.checkVisibility({checkOpacity:true,checkVisibilityCSS:true})) continue;
      const r = rect(b);
      let x0 = Math.max(r.left,0), y0 = Math.max(r.top,0);
      let x1 = Math.min(r.right,innerWidth), y1 = Math.min(r.bottom,innerHeight);
      // The fixed navigation rail and banner bound the scrolling content.
      // Never subtract the floating preview, which is the overlap under test.
      if (!tabs.contains(b)) {
        if (dock.width > innerWidth/2) {
          // A tablet can put the tabs under the header, above all visits.
          if (dock.top < innerHeight-dock.bottom) {
            if (panel?.contains(b)) y0 = Math.max(y0,dock.bottom);
          } else y1 = Math.min(y1,dock.top);
        } else if (dock.left < innerWidth-dock.right) {
          x0 = Math.max(x0,dock.right);
        } else x1 = Math.min(x1,dock.left);
        if (banner && !banner.contains(b)) y0 = Math.max(y0,rect(banner).bottom);
      }
      for (let a=b.parentElement; a && a!==document.body; a=a.parentElement) {
        const style = getComputedStyle(a), box = rect(a);
        if (style.overflowX !== "visible") {
          x0 = Math.max(x0,box.left);
          x1 = Math.min(x1,box.right);
        }
        if (style.overflowY !== "visible") {
          y0 = Math.max(y0,box.top);
          y1 = Math.min(y1,box.bottom);
        }
        if (style.position === "fixed") break;
      }
      if (x1-x0 < 1 || y1-y0 < 1) continue;
      const x = round((x0+x1)/2), y = round((y0+y1)/2);
      const hit = document.elementFromPoint(x,y);
      // A clipped border may leave only a non-interactive sliver. A real
      // target underneath a preview or a scrollbar must still be checked.
      if (deep && Math.min(x1-x0,y1-y0) < 2 && !b.contains(hit) &&
          !document.elementsFromPoint(x,y).some(node => b.contains(node))) continue;
      const card = b.closest(".visit-card");
      // Fractional scrolling can move hit testing by under a pixel at a clip edge. A sliver
      // that lands on its own card's text, not on a control, preview or scrollbar, is not covered.
      if (deep && Math.min(x1-x0,y1-y0) < 2 && card?.contains(hit) && !b.contains(hit) &&
          !hit.closest("button,a,input,select,textarea,summary,label")) continue;
      const action = card ? [...card.querySelectorAll(".actions button")].indexOf(b) : -1;
      const width = Math.max(0,Math.min(x1,preview.right)-Math.max(x0,preview.left));
      const height = Math.max(0,Math.min(y1,preview.bottom)-Math.max(y0,preview.top));
      // The center can be clear when the floating preview steals a strip
      // along the bottom of a button. Confirm a real hit on the overlap and
      // the button underneath it, even with rounded corners and clipping.
      let previewHit = null;
      if (b.contains(hit) && !camera.contains(b) && width >= 1 && height >= 1) {
        const px = round(Math.max(x0,preview.left) + width/2);
        const py = round(Math.max(y0,preview.top) + height/2);
        const top = document.elementFromPoint(px,py);
        if (top && camera.contains(top) && !b.contains(top) &&
            document.elementsFromPoint(px,py).some(node => b.contains(node))) {
          previewHit = {x:px,y:py,hit:top.id || top.tagName};
        }
      }
      // A transient scrollbar can own a strip of a visible visit action.
      // Stay on the horizontal midline, clear of clipped rounded corners.
      let edgeHit = null;
      let samples = 0;
      const middle = r.top + r.height/2;
      if (action >= 0 && b.contains(hit) && x1-x0 >= 4 && y0 <= middle && middle < y1) {
        for (const px of [round(x0+1.5),round(x1-1.5)]) {
          const edge = document.elementFromPoint(px,middle);
          if (!b.contains(edge) && !camera.contains(edge)) {
            edgeHit = {x:px,y:round(middle),hit:edge?.id || edge?.tagName || "none"};
            break;
          }
        }
      }
      if (deep && action >= 0 && r.left >= x0 && r.right <= x1 && y0 <= middle && middle < y1) {
        // A scrollbar can cover a single pixel at one end while the rest
        // of the visible button remains fully interactive.
        for (let i=0; i<Math.floor(r.width); i++) {
          const px = r.left + i + .5, edge = document.elementFromPoint(px,middle);
          samples++;
          if (!b.contains(edge) && !edgeHit)
            edgeHit = {x:round(px),y:round(middle),hit:edge?.id || edge?.tagName || "none"};
        }
      }
      if (deep && b.id === "setting-camera-id" && y0 <= middle && middle < y1) {
        const arrow = document.elementFromPoint(r.right-16,middle);
        if (!b.contains(arrow)) edgeHit = {x:round(r.right-16),y:round(middle),hit:arrow?.id || "none"};
      }
      scan.buttons.push({
        previewHit,edgeHit,
        ...(deep && {samples,thumbnail:b.matches(".thumbnail-button"),visible:[round(x1-x0),round(y1-y0)]}),
        id:b.id, label:(b.getAttribute("aria-label") || b.textContent.trim() || b.value || "").slice(0,60),
        card:cards.indexOf(card)+1,action,disabled:b.matches(":disabled,[aria-disabled=true]"),
        rect:bounds(r),x,y,ok:!!hit && b.contains(hit),hit:hit?.id || hit?.tagName || "none",
        camera:camera.contains(hit),covered:round(100*width*height/((x1-x0)*(y1-y0)))
      });
    }
    return scan;
  },!!cfg.layout);
  (result.buttons ??= {})[name] = scan;
  return scan;
}

async function action(page, name, tab, id) {
  try {
    const t = await tap(page,tab,id,name);
    if (name.startsWith("active-")) await checkButtons(page,name);
    await checkpoint(page,name,{...t.frames,response:t.ms});
  } catch (e) {
    // A missing Settings panel must not prevent an independent Stop test.
    error(name + " " + e.message);
    await page.screenshot({path:path.join(output,name+"-failed.jpg"),scale:"css",timeout:3000}).catch(() => {});
  }
}

async function activeVideo(page) {
  await page.waitForFunction(() => document.querySelector("#watch-toggle.is-on") &&
    window.gate.stream?.active && document.querySelector("#camera-video").readyState >= 2, null, {timeout:45000});
  await page.evaluate(() => new Promise(resolve =>
    document.querySelector("#camera-video").requestVideoFrameCallback(() => resolve())));
}

// Read only keys and in-page Blob sizes from this fresh fixture profile.
// A list redraw that detaches a button is different from losing a saved visit.
async function storedVisits(page) {
  return await page.evaluate(async () => {
    const store = await window.gate.load("storage/visit-store");
    const {database} = await window.gate.load("storage/database");
    const read = async () => {
      await store.visitsLoadPromise;
      const keys = await new Promise((resolve,reject) => {
        const req = database.transaction("clips","readonly").objectStore("clips").getAllKeys();
        req.onsuccess = () => resolve(req.result.map(String));
        req.onerror = () => reject(req.error);
      });
      return {keys, memoryOnly:[...store.memoryOnlyIds],
        clips:store.visits.map(v => ({id:String(v.id),bytes:v.blob?.size || 0}))};
    };
    let timer;
    try {
      return await Promise.race([read(),new Promise((_,reject) => {
        timer = setTimeout(() => reject(Error("visit inventory timeout")),10000);
      })]);
    } finally { clearTimeout(timer); }
  }).catch(e => ({error:e.message.slice(0,180)}));
}

async function restartAndVisit(page) {
  const restarted = await tap(page,"start","watch-toggle","restart");
  await activeVideo(page);
  const play = await page.evaluate(() => window.gate.mark());
  await checkpoint(page,"restart",{...play, response:restarted.ms,raf:Math.max(play.raf,restarted.frames.raf)});
  result.visitsBefore = await storedVisits(page);
  const t0 = performance.now();
  await page.evaluate(async () => {
    const {reloadWhenStored} = await window.gate.load("shell/update");
    setTimeout(reloadWhenStored,0);
  });
  await page.waitForURL(u => u.searchParams.has("r"), {waitUntil:"commit"});
  await activeVideo(page);
  const resumed = await page.evaluate(() => ({...window.gate.mark(),
    cleared:!localStorage.getItem("pajaritos-resume")}));
  if (!resumed.cleared) throw Error("resume flag not consumed");
  await checkpoint(page,"resumed",{...resumed,response:performance.now()-t0});
  const opened = await tap(page,"visits","tab-visits");
  const visit = page.locator(".visit-card .actions button:first-child").first();
  await visit.waitFor({state:"visible",timeout:6000});
  await checkButtons(page,"visits-entry");
  await visit.scrollIntoViewIfNeeded();
  await checkButtons(page,"visits");
  await checkpoint(page,"visits",{...opened.frames,response:opened.ms});
  const chosen = await tap(page,"visit","visit");
  await page.waitForFunction(() => document.getElementById("visit-video").readyState >= 2,null,{timeout:10000});
  const movie = await page.evaluate(() => window.gate.mark());
  await checkpoint(page,"visit",{...chosen.frames,response:chosen.ms,
    raf:Math.max(movie.raf,chosen.frames.raf),videoReady:chosen.ms+movie.elapsed});
}

// Require the saved page marker and the worker's own version response. An
// HTTP reload that silently bypasses the offline copy is not an update test.
async function saved(page, version) {
  const saved = await waitForValue(page,"complete offline " + version,async v => {
    const sw = navigator.serviceWorker?.controller, key = "pajaritos-" + v;
    if (document.getElementById("startup-notice"))
      throw Error("The app displayed its startup recovery notice on " + document.documentElement.dataset.version);
    if (window.gate?.installError?.version === key)
      throw Error("offline install " + v + " " + window.gate.installError.reason);
    if (!sw || !window.gate?.ready || document.documentElement.dataset.version !== v ||
        !await caches.has(key) || !await (await caches.open(key)).match("./")) return false;
    const current = await navigator.serviceWorker.getRegistration();
    if (!current?.active || current.active.scriptURL !== sw.scriptURL) return false;
    return new Promise(resolve => {
      const channel = new MessageChannel(), timer = setTimeout(() => resolve(false),1000);
      channel.port1.onmessage = ({data}) => {
        clearTimeout(timer);
        resolve(data.version === key && data.whole === true &&
          {version:data.version,whole:data.whole,scope:current.scope});
      };
      sw.postMessage({type:"version?"},[channel.port2]);
    });
  },version,90000);
  if (saved.scope !== origin + "/app/") throw Error("Wrong service worker scope " + saved.scope);
  (result.saved ??= []).push(saved);
  // A controllerchange may trigger another navigation while the version
  // message is in flight. Recheck the current document before the first tap.
  await page.waitForFunction(v => document.documentElement.dataset.version === v &&
    window.gate?.ready && document.getElementById("tab-settings")?.onclick, version);
  stage("controlled and cached " + version);
  return saved;
}

// Record both ends of a failed update. A controlled response need not imply
// that the final document still has a controller after a redirect or reload.
async function workerState(page, version) {
  return page.evaluate(async v => {
    const reg = await navigator.serviceWorker?.getRegistration();
    const controller = navigator.serviceWorker?.controller;
    const active = reg?.active;
    async function probe(worker) {
      if (!worker) return null;
      const state = {url:worker.scriptURL,state:worker.state};
      const start = performance.now();
      const answer = await new Promise(resolve => {
        const channel = new MessageChannel();
        const timeout = setTimeout(() => resolve({timeout:true}),5000);
        channel.port1.onmessage = ({data}) => {
          clearTimeout(timeout);
          resolve({version:data.version,whole:data.whole});
        };
        try {
          worker.postMessage({type:"version?"},[channel.port2]);
        } catch (e) {
          clearTimeout(timeout);
          resolve({error:e.message});
        }
      });
      return {...state,...answer,ms:performance.now()-start};
    }
    async function marker() {
      const key = "pajaritos-" + v;
      if (!await caches.has(key)) return null;
      const response = await (await caches.open(key)).match("./");
      if (!response) return null;
      const bytes = await crypto.subtle.digest("SHA-256",await response.arrayBuffer());
      return [...new Uint8Array(bytes)].map(x => x.toString(16).padStart(2,"0")).join("");
    }
    const [controlled,registered,hash] = await Promise.all([probe(controller),probe(active),
      marker().catch(e => ({error:e.message}))]);
    return {url:location.pathname + location.search,state:document.readyState,
      redirects:performance.getEntriesByType("navigation")[0]?.redirectCount,
      ready:window.gate?.ready,version:document.documentElement.dataset.version,
      updating:document.documentElement.hasAttribute("data-updating"),
      hasController:!!controller,sameWorker:!!controller && controller === active,
      controller:controlled,active:registered,marker:hash,scope:reg?.scope,
      installing:reg?.installing?.state,waiting:reg?.waiting?.state,
      caches:await caches.keys(),installError:window.gate?.installError};
  },version).catch(e => ({error:e.message}));
}

async function finderSettings(page) {
  return page.evaluate(() => {
    const stored = JSON.parse(localStorage.getItem("pajaritos-settings") || "{}");
    return {initial:window.gate.storedOnLoad,selected:document.getElementById("setting-finder-id").value,
      stored:stored.finderId || null,marker:stored.finderChoiceVersion ?? null};
  });
}

async function screens(page, phase) {
  stage("screens " + phase);
  const test = {phase,version:assets.version,entries:[],failures:[]};
  result.screens.push(test);
  test.lang = await page.evaluate(() => document.documentElement.lang);
  test.finder = await finderSettings(page);
  const expected = assets.version === "v147" && language === "ja" ? "en" : language;
  if (test.lang.split("-")[0] !== expected)
    test.failures.push({what:"language",error:"expected " + expected + ", got " + test.lang});
  test.notes = await page.evaluate(() => {
    const box = document.getElementById("whats-new-dialog");
    const button = document.getElementById("whats-new-ok");
    const r = button?.getBoundingClientRect();
    return {open:!!box?.classList.contains("is-on"),before:window.gate.seenOnLoad,
      after:localStorage.getItem("pajaritos-seen-version"),
      lines:[...document.querySelectorAll("#whats-new-list li")].filter(li => !li.querySelector("ul"))
        .map(li => li.textContent.trim()),
      fits:!!r && r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight &&
        button.scrollWidth <= button.clientWidth + 1};
  });
  if (test.notes.open) {
    if (!phase.endsWith("-reload-1") || !test.notes.fits || !test.notes.lines.length)
      test.failures.push({what:"release-notes",error:"unexpected, clipped or empty update dialog"});
    await checkpoint(page,phase+"-notes",await page.evaluate(() => window.gate.mark()));
    const closed = await tap(page,"release-notes","whats-new-ok",phase+"-dismiss");
    if (closed.ms > 500) test.failures.push({what:"release-notes",error:"slow dismissal"});
  }
  // Settings is deliberately the first deferred import on each new page.
  for (const [what,id] of [["settings","tab-settings"],["stats","show-stats"],
      ["settings-view","show-settings"],["identify","tab-identify"],["visits","tab-visits"],
      ["species","tab-species"],["more","tab-more"],["qr-scanner","more-scan"],
      ["close-qr","qr-scanner-cancel"],["watch","tab-watch"],["tour","help"],["close-tour","tour-skip"]]) {
    const name = phase + "-" + what;
    if (["stats","settings-view"].includes(what) && test.failures.some(f => f.what === "settings")) {
      test.failures.push({what,error:"blocked by Settings"});
      continue;
    }
    try {
      if (!id.startsWith("tab-")) await page.locator("#"+id).scrollIntoViewIfNeeded({timeout:2000});
      const t = await tap(page,what,id,name);
      const toasts = await page.evaluate(() => window.gate.toasts.splice(0));
      if (toasts.length || t.ms > 2000 || (["settings","watch"].includes(what) && t.ms > 500))
        throw Error(toasts.join(", ") || what + " took " + t.ms.toFixed(1) + " ms");
      test.entries.push({what,ms:t.ms,raf:t.frames.raf});
      if (!what.startsWith("close-") && what !== "settings-view")
        await checkpoint(page,name,{...t.frames,response:t.ms});
      if (what === "more" && assets.get("index.html").includes('id="more-downloads-tab"')) {
        const expected = {es:"Descargas",en:"Downloads",ja:"ダウンロード"}[language];
        for (const [action,id] of [["downloads","more-downloads-tab"],["app-info","more-app-tab"]]) {
          await page.locator("#"+id).evaluate(el => el.scrollIntoView({block:"center",behavior:"instant"}));
          const selected = await tap(page,action,id,name+"-"+action);
          if (selected.ms > 500 || (action === "downloads" && selected.point.label !== expected))
            throw Error(action + " response " + selected.ms.toFixed(1) + " ms, label " + selected.point.label);
        }
        test.downloads = true;
      }
    } catch (e) {
      const state = await page.evaluate(() => ({
        active:document.querySelector('[role=tab][aria-selected=true]')?.id,
        toasts:window.gate.toasts.splice(0)
      })).catch(() => ({}));
      // Probe the same URL only after a failure. The app catches the rejection
      // and displays a localized message, so pageerror cannot explain it.
      state.diagnostic = await page.evaluate(async what => {
        const file = {settings:"screens/settings-screen",stats:"screens/stats",identify:"screens/identify",
          species:"screens/field-guide",tour:"screens/tour","qr-scanner":"multivista/join-code-scan"}[what];
        if (!file) return;
        const info = {version:document.documentElement.dataset.version,url:window.gate.url(file)};
        try {
          const lang = await window.gate.load("i18n/i18n");
          info.i18n = Object.keys(lang);
          const format = await window.gate.load("i18n/format");
          info.format = Object.keys(format);
          await import(info.url);
          info.loaded = true;
        } catch (e) { info.error = String(e); info.stack = String(e.stack).slice(0,500); }
        return info;
      },what).catch(e => ({error:String(e)}));
      test.failures.push({what,error:String(e).slice(0,240),...state});
      await page.screenshot({path:path.join(output,name+"-failed.jpg"),scale:"css",timeout:3000}).catch(() => {});
    }
  }
  // A new release may be running with the previous page's module graph.
  // Also try the camera controls in that very document before the next reload.
  test.modules = await page.evaluate(async () => {
    const lang = await window.gate.load("i18n/i18n");
    const format = await window.gate.load("i18n/format");
    window.gate.activity = await window.gate.load("state/activity");
    return {technicalDetail:"technicalDetail" in lang,timingValue:"timingValue" in format};
  });
  for (const [what,action,id] of [["start","start","watch-toggle"],
      ["active-settings","settings","tab-settings"],["active-back","watch","tab-watch"],
      ["stop","stop","watch-toggle"],["paused-settings","settings","tab-settings"],
      ["paused-back","watch","tab-watch"]]) {
    const name = phase + "-" + what;
    try {
      const t = await tap(page,action,id,name);
      if (action === "start") {
        await activeVideo(page);
        await delay(750);
        if (cfg.verifyOffline && cfg.expectedFinder === "basic") {
          test.finder.running = await waitForValue(page,"watching finder",async () =>
            (await window.gate.load("finder/finder")).finder?.id,null,15000);
        }
      }
      const toasts = await page.evaluate(() => window.gate.toasts.splice(0));
      if (toasts.length || t.ms > 500)
        throw Error(toasts.join(", ") || what + " took " + t.ms.toFixed(1) + " ms");
      test.entries.push({what,ms:t.ms,raf:t.frames.raf});
      if (what.startsWith("active-")) await checkButtons(page,name);
      if (action !== "watch") await checkpoint(page,name,{...t.frames,response:t.ms});
    } catch (e) {
      const toasts = await page.evaluate(() => window.gate.toasts.splice(0)).catch(() => []);
      test.failures.push({what,error:String(e).slice(0,240),toasts});
      await page.screenshot({path:path.join(output,name+"-failed.jpg"),scale:"css",timeout:3000}).catch(() => {});
    }
  }
}

async function downloads(page, name) {
  await tap(page,"more","tab-more",name+"-more");
  const labels = await page.evaluate(() => ["more-app-tab","more-downloads-tab"].map(
    id => document.getElementById(id).textContent.trim()));
  if (labels.join("/") !== "La app/Descargas") error(name + " untranslated tabs " + labels.join("/"));
  if (await page.locator("#more-info:visible,#more-signup:visible,#panel-more form").count())
    error(name + " obsolete link or form");
  const [response,opened] = await Promise.all([
    page.waitForResponse(r => r.url() === origin + "/downloads/available.json",{timeout:6000}),
    tap(page,"downloads","more-downloads-tab",name+"-downloads")
  ]);
  const request = response.request();
  if (!response.ok() || request.method() !== "GET" || request.headers().referer ||
      !response.headers()["cache-control"]?.includes("no-store"))
    throw Error("download catalog request or caching policy");
  const {version,files} = await response.json();
  if (!Array.isArray(files)) throw Error("invalid download catalog");
  const available = [...new Set(files.filter(f => f?.name).map(f => f.platform))].sort();
  await page.waitForFunction(list => {
    const links = [...document.querySelectorAll("#more-downloads [data-platform]")];
    return links.length === 3 && links.every(a => a.querySelector("span").textContent ===
      (list.includes(a.dataset.platform) ? "Descargar" : "Próximamente"));
  },available,{timeout:3000});
  const links = page.locator("#more-downloads [data-platform]");
  const platforms = await links.evaluateAll(list => list.map(a => ({
    id:a.dataset.platform,href:a.href,label:a.querySelector("span").textContent
  })));
  (result.downloads ??= {})[name] = {version,available,files:files.length,platforms,labels};
  await checkpoint(page,name+"-downloads",{...opened.frames,response:opened.ms});
  if (platforms.map(p => p.id).sort().join() !== "linux,mac,windows" ||
      platforms.some(p => p.href !== "https://pajaritos.app/downloads/")) throw Error("incorrect download choices");
}

async function countrySearch(page,name) {
  const bringIntoView = id => page.locator("#" + id).evaluate(
    el => el.scrollIntoView({block:"center",inline:"center",behavior:"instant"}));
  await bringIntoView("settings-tab-appearance");
  await tap(page,"appearance","settings-tab-appearance",name+"-appearance");
  await bringIntoView("country-find");
  const opened = await tap(page,"country","country-find",name+"-country");
  const count = await page.locator("#country-results [role=option]").count();
  await checkpoint(page,name+"-country",{...opened.frames,response:opened.ms});
  const label = opened.point.label;
  if (count !== 251 || label !== "Buscar país") error(name + " country picker " + label + " " + count);
  await page.locator("#country-search").fill("canada",{timeout:2000});
  await page.waitForFunction(() => document.querySelectorAll("#country-results [role=option]").length === 1
    && document.getElementById("country-option-CA"),null,{timeout:2000});
  // In Spanish, a substring match in Australia used to steal Enter from US.
  const search = page.locator("#country-search");
  await search.fill(" us ",{timeout:2000});
  const active = await search.getAttribute("aria-activedescendant");
  await search.press("Enter",{timeout:2000});
  await page.waitForFunction(() => !document.getElementById("country-dialog").open,null,{timeout:2000});
  const selected = await page.locator("#setting-country").inputValue({timeout:2000});
  (result.countries ??= {})[name] = {count,label,match:"CA",active,selected};
  if (active !== "country-option-US" || selected !== "US")
    throw Error("US + Enter highlighted " + active + " and selected " + selected);
}

// Exercise the real update guard on an uncontrolled page. Give both documents
// a stale version response and reject only the retry counter's storage write.
async function reloadLimit(browser) {
  stage("blocked update counter");
  const context = await browser.newContext(profile);
  await context.addInitScript(install,{photo:cfg.photo,quiet:true,journey:false});
  await context.addInitScript(version => {
    if (window !== window.top) return;
    Object.defineProperty(navigator,"serviceWorker",{value:undefined});
    const send = window.fetch.bind(window), write = Storage.prototype.setItem;
    window.fetch = (input,init) => {
      const u = new URL(input.url || input,location.href);
      if (u.origin === location.origin && u.pathname === "/app/sw.js" && !u.search)
        return Promise.resolve(new Response("const VERSION = 'pajaritos-" + version + "';"));
      return send(input,init);
    };
    Storage.prototype.setItem = function(key,value) {
      if (this === sessionStorage && key === "pajaritos-guard-round") {
        localStorage.setItem("gate-blocked",String(1 + Number(localStorage.getItem("gate-blocked"))));
        throw new DOMException("Blocked by the gate","QuotaExceededError");
      }
      return write.call(this,key,value);
    };
  },cfg.entry.live.version);
  const page = await context.newPage();
  const trace = result.reloadLimit = {navigations:[],served:cfg.entry.live.version};
  page.on("framenavigated", frame => {
    if (frame === page.mainFrame() && frame.url().startsWith(url) && trace.navigations.length < 4)
      trace.navigations.push(frame.url().slice(url.length));
  });
  await page.goto(url+"?lang=es#link",{waitUntil:"commit"});
  trace.blocked = await waitForValue(page,"bounded update retry",() => {
    const attempts = Number(localStorage.getItem("gate-blocked"));
    if (attempts > 2) throw Error("Unbounded reload after a blocked counter write");
    if (attempts === 2 && !document.documentElement.hasAttribute("data-updating") &&
        window.gate?.ready && document.getElementById("tab-settings")?.onclick) return attempts;
  },null,30000);
  const last = new URL(page.url());
  if (!last.searchParams.get("r") || last.searchParams.get("lang") !== "es" || last.hash !== "#link")
    throw Error("Missing retry marker or lost URL state");
  const opened = await tap(page,"settings","tab-settings","blocked-settings");
  await checkpoint(page,"blocked-settings",{...opened.frames,response:opened.ms});
  if (trace.navigations.length !== 2 || opened.ms > 500)
    throw Error("Update retry did not settle with responsive Settings");
  await context.close();
}

// An operator can change the diagnostic flag independently of the app. On a
// second navigation, replace that response alone in this local public profile.
async function flagCheck(page) {
  const flags = JSON.parse(assets.get("flags.json"));
  if (typeof flags.debug !== "boolean") throw Error("missing diagnostic flag");
  result.flags = [];
  async function observe(expected) {
    await waitForValue(page,"debug " + expected,async value => {
      const current = await window.gate.load("core/flags");
      return current.debugEnabled === value && localStorage.getItem("pajaritos-debug") === String(value);
    },expected,6000);
    result.flags.push({debug:expected,version:assets.version});
  }
  await observe(flags.debug);
  try {
    overrideFlags = {...flags,debug:!flags.debug};
    await page.reload({waitUntil:"domcontentloaded"});
    await saved(page,assets.version);
    await observe(overrideFlags.debug);
  } finally {
    overrideFlags = undefined;
  }
}

// Keep response hashes, never response bodies. A new HTML document can
// still be running code from a previous page's memory cache on WebKit.
function traceNavigation(page) {
  page.on("framenavigated", frame => {
    if (frame === page.mainFrame()) stage("navigation " + frame.url());
  });
  page.on("response", response => {
    const file = new URL(response.url()).pathname;
    if (!/^\/app\/(?:(?:v\d+(?:\.\d+)?\/)?js\/(?:main|screens\/more|i18n\/i18n)\.js|sw\.js)?$/.test(file)) return;
    const item = {file,status:response.status(),fromWorker:response.fromServiceWorker()};
    (result.responses ??= []).push(item);
    response.body().then(bytes => {
      item.sha256 = require("node:crypto").createHash("sha256").update(bytes).digest("hex");
    }).catch(() => { item.unavailable = true; });
  });
}

// Collect computed names on the old site only. Leave the timed watch and
// the page being graded free of instrumentation on the DOM lookup methods.
function traceOldIds() {
  if (location.pathname !== "/app/" || localStorage.getItem("gate-existing-origin")) return;
  const ids = window.startupIds = new Set();
  for (const prototype of [Document.prototype,Element.prototype]) {
    for (const method of ["getElementById","querySelector"]) {
      const original = prototype[method];
      if (!original) continue;
      prototype[method] = function(selector) {
        const result = Reflect.apply(original,this,arguments);
        const id = method === "getElementById" ? selector : String(selector).match(/^#([\w-]+)/)?.[1];
        if (result && id) ids.add(id);
        return result;
      };
    }
  }
}

// A previous release can replace its own page while WebKit is committing
// the redirect. Never retry the navigation. Accept only a single automatic
// replacement containing the exact candidate, then run the normal checks.
async function cachedRoot(page, dest) {
  const requests = [], failures = [], responses = [];
  const sent = r => { if (r.isNavigationRequest()) requests.push(r); };
  const failed = r => { if (r.isNavigationRequest()) failures.push(r); };
  const received = r => { if (r.request().isNavigationRequest()) responses.push(r); };
  page.on("request",sent);
  page.on("requestfailed",failed);
  page.on("response",received);
  try {
    return await page.goto(dest,{waitUntil:"domcontentloaded"});
  } catch (e) {
    const original = failures[0];
    if (!/^page\.goto: cancelled\b/i.test(e.message) || failures.length !== 1 ||
        original.url() !== url || original.redirectedFrom()?.url() !== dest ||
        !/^Provisional navigation cancel+ed\.?$/i.test(original.failure()?.errorText)) throw e;
    const start = performance.now();
    while (performance.now()-start < 3000) {
      if (requests.length > 3 || failures.length > 1) throw e;
      const [first,redirect,next] = requests;
      const response = responses.find(r => r.request() === next);
      if (!response) {
        await delay(20);
        continue;
      }
      const target = next.url();
      if (first.url() !== dest || redirect !== original || next.method() !== "GET" ||
          response.frame() !== page.mainFrame() ||
          !target.startsWith(url) || !/^\?r=[a-z0-9]+$/.test(target.slice(url.length)) ||
          response.status() !== 200 || !response.fromServiceWorker()) throw e;
      await page.waitForURL(target,{waitUntil:"domcontentloaded",timeout:3000});
      const html = await response.body();
      if (page.url() !== target || requests.length !== 3 || failures.length !== 1 ||
          !html.equals(assets.get("index.html"))) throw e;
      result.rootUpdate = {from:original.url(),target,reason:original.failure().errorText,
        status:response.status(),fromWorker:true,ms:performance.now()-start,
        sha256:require("node:crypto").createHash("sha256").update(html).digest("hex")};
      stage("Automatic root update " + JSON.stringify(result.rootUpdate));
      return response;
    }
    throw e;
  } finally {
    page.off("request",sent);
    page.off("requestfailed",failed);
    page.off("response",received);
  }
}

async function entryChecks(browser) {
  const target = await siteWorker(cfg.entry.candidate);
  const before = await siteWorker(cfg.entry.live);
  result.routes = [];
  result.entry = [];
  result.lookups = {};
  // The redirect and the previous bookmark must both be the first transition
  // from a fully installed older release. Do not share an upgraded context.
  for (const method of ["fresh","root","link"]) {
    const context = await browser.newContext(profile);
    try {
      await visit(context,method);
    } catch (e) {
      error(method + " " + e.message);
      const page = context.pages().at(-1);
      if (page) {
        (result.diagnostics ??= {})[method] = await workerState(page,assets.version);
        await page.screenshot({path:path.join(output,method+"-failed.jpg"),scale:"css",timeout:4000})
          .catch(() => {});
      }
    } finally {
      checkingEntry = offline = false;
      overrideFlags = undefined;
      await context.close();
    }
  }
  await reloadLimit(browser);

  async function visit(context,method) {
    const cached = method !== "fresh";
    context.setDefaultNavigationTimeout(90000);
    if (cached) await context.addInitScript(traceOldIds);
    await context.addInitScript(install,{photo:cfg.photo,quiet:true,journey:false});
    context.on("page", page => {
      traceNavigation(page);
      page.on("pageerror", e => {
        if (!checkingEntry) return;
        error(page.url() + " " + e.message);
        (result.pageErrors ??= []).push({url:page.url(),stack:String(e.stack || e).slice(0,450)});
      });
    });
    context.on("request", r => {
      const u = new URL(r.url());
      if (checkingEntry && /^https?:$/.test(u.protocol) && u.origin !== origin)
        error("external app request " + u.hostname);
    });
    let page = await context.newPage();
    if (cached) {
      stage("previous root and saved app");
      serving = before;
      const old = await page.goto(origin+"/",{waitUntil:"domcontentloaded"});
      if (!old?.ok()) throw Error("previous root unavailable");
      if (method === "root") await page.screenshot({path:path.join(output,"previous-root.jpg"),scale:"css"});
      await page.goto(url,{waitUntil:"domcontentloaded"});
      await saved(page,cfg.entry.live.version);
      const ids = await page.evaluate(() => [...window.startupIds].sort());
      const removed = cfg.entry.live.removed;
      result.lookups[method] = {count:ids.length,missing:ids.filter(id => removed.includes(id))};
      if (!ids.length || result.lookups[method].missing.length)
        error("startup ID mismatch " + JSON.stringify(result.lookups));
      await page.evaluate(() => localStorage.setItem("gate-existing-origin","saved"));
    }
    serving = target;
    checkingEntry = true;
    const visits = {fresh:["fresh-root"],root:["cached-root","root-reload","shared-root"],
      link:["app-link","link-reload","offline-app"]}[method];
    for (const name of visits) {
      stage(name);
      const start = performance.now();
      offline = name === "offline-app";
      if (offline) {
        await page.close();
        page = await context.newPage();
      }
      const shared = name === "shared-root";
      const dest = shared ? origin+"/en/?gate=1#link" : name.endsWith("root") ? origin+"/" : url;
      const startRoute = result.routes.length;
      const response = name.endsWith("reload") ? await page.reload({waitUntil:"domcontentloaded"})
        : webkit && name === "cached-root" ? await cachedRoot(page,dest)
        : await page.goto(dest,{waitUntil:"domcontentloaded"});
      if (!response?.ok()) throw Error(name + " navigation failed");
      if (name.endsWith("root")) {
        // Service-worker-served navigations may lack Playwright's redirectedFrom
        // chain. Check each actual HTTP hop at the local origin instead.
        const redirects = result.routes.slice(startRoute).filter(r => r.status >= 300 && r.status < 400);
        const hop = redirects[0];
        if (redirects.length !== 1 || hop.path !== new URL(dest).pathname || hop.status !== 302 ||
            hop.location !== url + new URL(dest).search || hop.bytes || !hop.cache?.includes("no-store") || hop.cookie)
          throw Error(name + " expected a single temporary, uncached redirect");
      }
      if (shared && page.url() !== url + "?gate=1#link") throw Error("query or fragment dropped");
      stage(name + " awaiting controller");
      let registration;
      // Capture page/worker disagreement while it is visible. The older
      // page can finish a long guard wait before the final success check.
      const timers = [];
      if (name === "cached-root" || name === "app-link") {
        for (const wait of [2500,11000,25000]) timers.push(setTimeout(async () => {
          const state = await workerState(page,assets.version);
          (result.transitions ??= []).push({name,wait,state});
          stage(name + " " + wait + " " + JSON.stringify(state));
        },wait));
      }
      try {
        registration = await saved(page,assets.version);
      } catch (e) {
        // Keep the failing grade. A ready page can still reveal broken controls
        // and whether its next reload or a new offline tab recovers.
        const state = await workerState(page,assets.version);
        (result.diagnostics ??= {})[name] = state;
        error(name + " " + e.message);
        if (!state.ready || state.version !== assets.version) throw e;
        registration = {scope:state.scope};
      } finally {
        timers.forEach(clearTimeout);
      }
      if (await page.locator("#whats-new-dialog.is-on").count())
        await tap(page,"release-notes","whats-new-ok",name+"-dismiss");
      const info = await page.evaluate(async () => ({
        path:location.pathname,version:document.documentElement.dataset.version,
        isolated:crossOriginIsolated,
        oldStorage:localStorage.getItem("gate-existing-origin"),policy:window.gate.policy,
        public:(await window.gate.load("core/env")).isPublicSite(),
        watch:window.gate.aim("watch-toggle"),
        tracking:[...document.scripts].some(s => /tag-manager|googletagmanager|cloudflareinsights/.test(s.src))
      }));
      const entry = {name,...info,scope:registration.scope,ms:performance.now()-start,
        fromWorker:response.fromServiceWorker()};
      result.entry.push(entry);
      stage(name + " capturing");
      await checkpoint(page,name,{...await page.evaluate(() => window.gate.mark()),response:entry.ms});
      if (!info.watch.ok || !info.public || !info.isolated || info.tracking || info.policy.length ||
          (cached && info.oldStorage !== "saved") || info.path !== "/app/" || entry.scope !== url ||
          (offline && !entry.fromWorker)) throw Error(name + " app, storage, offline or policy failure");
      await verifyGPU(page);
      const open = await tap(page,"settings","tab-settings",name+"-settings");
      const first = name === visits[0];
      const exercise = async (label,fn) => {
        try { await fn(page,name); }
        catch (e) {
          error(name + " " + label + " " + e.message);
          await page.screenshot({path:path.join(output,name+"-"+label+"-failed.jpg"),scale:"css",
            timeout:3000}).catch(() => {});
        }
      };
      if (first && assets.get("index.html").includes('id="country-find"')) await exercise("country",countrySearch);
      const back = await tap(page,"watch","tab-watch",name+"-back");
      if (Math.max(open.ms,back.ms) > 500) throw Error(name + " Settings or Back over 500 ms");
      if (first && assets.get("index.html").includes('id="more-downloads-tab"')) await exercise("downloads",downloads);
      if (!cached && assets.has("flags.json")) await flagCheck(page);
    }
  }
}

// Synthetic rows exist only in isolated contexts and never enter the playback inventory.
async function seedCards(page) {
  await page.evaluate(async photo => {
    const {visits, visitsLoadPromise} = await window.gate.load("storage/visit-store");
    await visitsLoadPromise;
    if (visits.length) throw Error("expected a new profile");
    const now = Date.now();
    for (let i=1; i<=10; i++) {
      visits.push({id:i,recordedAt:now-i*1000,thumb:photo,durationSeconds:6,
        species:{es:"Ave "+i,en:"Bird "+i,sci:"Species "+i,sure:true},
        photos:[],extras:[],otherSpecies:[],blob:new Blob([],{type:"video/mp4"}),
        metadataStripped:true,saved:"photos"});
    }
    const {renderVisitsNow} = await window.gate.load("screens/visits-list");
    renderVisitsNow();
  },cfg.photo);
}

async function layoutCheck(browser) {
  const context = await browser.newContext(profile);
  await context.addInitScript(install,{photo:cfg.photo,quiet:true,journey:false});
  const page = await context.newPage();
  page.on("pageerror", e => error(e.message));
  await page.goto(url,{waitUntil:"domcontentloaded"});
  await saved(page,assets.version);
  await verifyGPU(page);
  await page.evaluate(async () => { window.gate.activity = await window.gate.load("state/activity"); });
  await tap(page,"start","watch-toggle");
  await activeVideo(page);
  await seedCards(page);
  for (const [width,height] of cfg.layout) {
    const key = width + "x" + height;
    stage("layout " + key);
    await page.setViewportSize({width,height});
    for (const tab of ["settings","visits"]) {
      const name = key + "-" + tab;
      await tap(page,tab,"tab-"+tab,name);
      if (tab === "visits") {
        await page.waitForFunction(() => document.querySelectorAll(".visit-card .actions").length === 10);
      } else {
        await page.waitForSelector("#setting-camera-id",{state:"attached"});
      }
      const rows = await page.evaluate(async tab => {
        await document.fonts.ready;
        document.getElementById("panel-"+tab).scrollTop = 0;
        window.scrollTo({top:0,behavior:"instant"});
        const rows = new Map();
        if (tab === "visits") {
          document.querySelectorAll(".visit-card .actions").forEach((el,i) => {
            const top = Math.round(el.getBoundingClientRect().top);
            if (!rows.has(top)) rows.set(top,i);
          });
        }
        return [...rows.values()];
      },tab);
      const positions = tab === "settings" ? ["selector","device"] : rows;
      for (const step of ["entry",...positions]) {
        const position = name + "-" + step;
        await page.evaluate(async step => {
          const node = step === "selector" ? document.getElementById("setting-camera-id") :
            step === "device" ? document.getElementById("device-test-start") :
            document.querySelectorAll(".visit-card .actions")[step];
          if (step !== "entry") node.scrollIntoView({block:"center",inline:"nearest",behavior:"instant"});
          await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        },step);
        const scan = await checkButtons(page,position);
        if (step === "device" || tab === "visits" && step === "entry" ||
            scan.buttons.some(b => !b.ok || b.previewHit || b.edgeHit)) {
          await checkpoint(page,position,{at:scan.at});
        }
      }
      await tap(page,"watch","back-to-watch",name+"-return");
    }
  }
  await tap(page,"stop","watch-toggle");
  await context.close();
}

// Local, framed responses exercise the direct pairing transport without ICE,
// a real computer, a real token or a system camera.
function installPhone({paired,delayed,viewer}) {
  if (location.protocol !== "https:" || top !== window) return;
  const g = viewer ? (window.gate = {marks:{}}) : window.gate;
  const mark = key => { g.marks[key] ??= performance.now(); };
  const image = viewer && Uint8Array.from(atob(viewer.photo),c => c.charCodeAt(0));
  g.phone = {checks:[],peers:0,disconnects:0,media:0,denied:false,registrations:[]};
  const phone = g.phone;
  if (delayed) {
    // A preinstalled worker would satisfy the lazy scanner import before
    // the server could hold it. Test a normal denied-registration result.
    Object.defineProperty(navigator.serviceWorker,"register",{value:async path => {
      phone.registrations.push(path);
      throw new DOMException("Registration denied for this fixture","SecurityError");
    }});
  }
  const camera = navigator.mediaDevices.getUserMedia;
  navigator.mediaDevices.getUserMedia = async options => {
    phone.media++;
    if (viewer) throw new DOMException("Fixture has no camera","NotAllowedError");
    if (!g.qr) return camera(options);
    if (!options.video || options.audio) throw Error("not silent fixture video");
    const canvas = document.createElement("canvas");
    canvas.width = 1920;
    canvas.height = 1080;
    const c = canvas.getContext("2d"), feed = g.qrStream = canvas.captureStream(30);
    const {size,modules} = g.qr;
    // In portrait the video fills the entire height. The visible aiming
    // square spans only about 380 of the original camera pixels.
    const unit = Math.floor(290/(size+8)), left = 960-Math.floor(size*unit/2), top = 540-Math.floor(size*unit/2);
    function frame() {
      if (!feed.active) return;
      c.fillStyle = "#888";
      c.fillRect(0,0,1920,1080);
      c.fillStyle = "#fff";
      c.fillRect(left-unit*4,top-unit*4,(size+8)*unit,(size+8)*unit);
      c.fillStyle = "#000";
      modules.forEach((row,y) => row.forEach((on,x) => {
        if (on) c.fillRect(left+x*unit,top+y*unit,unit,unit);
      }));
      setTimeout(frame,40);
    }
    frame();
    return feed;
  };
  class Peer extends EventTarget {
    async createOffer() { return {type:"offer",sdp:"a=ice-pwd:"+"x".repeat(24)+"\r\na=mid:0\r\n"}; }
    async setLocalDescription(offer) { this.localDescription = offer; }
    async setRemoteDescription() {
      if (viewer) await new Promise(resolve => setTimeout(resolve,45));
      if (this.channel.readyState === "closed") return;
      this.channel.readyState = "open";
      this.channel.dispatchEvent(new Event("open"));
    }
    close() {
      if (!this.channel || this.channel.readyState === "closed") return;
      this.channel.readyState = "closed";
      this.channel.dispatchEvent(new Event("close"));
    }
    createDataChannel(label) {
      if (label !== "pajaritos") throw Error("unexpected data channel");
      phone.peers++;
      const channel = this.channel = Object.assign(new EventTarget(),{readyState:"connecting",bufferedAmount:0});
      const pending = new Map();
      function reply(kind,id,data) {
        if (channel.readyState === "closed") return;
        const payload = data === undefined ? new Uint8Array() :
          data instanceof Uint8Array ? data : new TextEncoder().encode(JSON.stringify(data));
        const frame = new Uint8Array(payload.length+5);
        frame[0] = kind;
        new DataView(frame.buffer).setUint32(1,id);
        frame.set(payload,5);
        queueMicrotask(() => channel.dispatchEvent(new MessageEvent("message",{data:frame.buffer})));
      }
      channel.send = message => {
        const bytes = message instanceof Uint8Array ? message : new Uint8Array(message);
        const kind = bytes[0], id = new DataView(bytes.buffer,bytes.byteOffset).getUint32(1);
        if (kind === 1) return setTimeout(() => reply(1,id,{protocol:1,engine:"fixture"}),viewer ? 6 : 0);
        if (kind === 2) pending.set(id,JSON.parse(new TextDecoder().decode(bytes.subarray(5))));
        if (kind === 6) pending.delete(id);
        if (kind !== 5 || !pending.has(id)) return;
        const path = pending.get(id).target.split("?")[0];
        pending.delete(id);
        if (viewer) {
          const status = ["/_status","/_visits"].includes(path);
          const picture = /^\/_(shots|videos|frames)\//.test(path);
          if (status) mark("statusRequest");
          return setTimeout(() => {
            if (status) mark("statusReply");
            if (path.startsWith("/_shots/")) mark("imageReply");
            reply(3,id,{status:200,headers:[["content-type",picture ? "image/webp" : "application/json"]]});
            if (picture) {
              for (let i=0; i<image.length; i+=12288) reply(4,id,image.subarray(i,i+12288));
            } else reply(4,id,status ? viewer.fixture : {});
            reply(5,id);
          },12);
        }
        const pairing = path === "/_pairing/check";
        const status = pairing && phone.denied ? 401 : path === "/_rtc/pending" ? 204 : 200;
        if (pairing) phone.checks.push(status);
        if (path === "/_pairing/disconnect") phone.disconnects++;
        reply(3,id,{status,headers:[["content-type","application/json"]]});
        if (status !== 204) reply(4,id,pairing ? {state:"paired",computer:"Casa de prueba"} :
          path === "/_inventory" ? {ids:[],clockTimes:[]} : {});
        reply(5,id);
      };
      return channel;
    }
  }
  Object.defineProperty(window,"RTCPeerConnection",{value:Peer});
  if (window.RTCPeerConnection !== Peer) throw Error("failed to isolate RTC");
  if (paired && !sessionStorage.getItem("test-paired")) {
    localStorage.setItem("pajaritos-direct-home",JSON.stringify({
      address:"127.0.0.1",udpPort:34567,fingerprint:"A".repeat(43)
    }));
    localStorage.setItem("pajaritos-pairing-token","local-fixture-only");
    sessionStorage.setItem("test-paired","1");
  }
}

// Render a non-join QR in a second stream. Its localized rejection proves
// that real pixels were decoded without following a link or pairing a phone.
async function scanDuringWatch(page,touch,record) {
  await page.evaluate(async () => { window.gate.activity = await window.gate.load("state/activity"); });
  await touch("start","watch-toggle");
  await activeVideo(page);
  await page.evaluate(async () => {
    const g = window.gate;
    g.bird = document.getElementById("camera-video").srcObject;
    g.birdTrack = g.bird.getVideoTracks()[0];
    g.qr = (await g.load("ui/qr-code")).qrCode("release fixture");
  });
  await touch("more","tab-more");
  await touch("qr-scanner","more-scan");
  const message = await page.evaluate(async () =>
    (await window.gate.load("i18n/i18n")).t("scan.thatCodeIsNotTheComputers"));
  await page.waitForFunction(expected =>
    document.getElementById("qr-scanner-instruction").textContent.trim() === expected,message,{timeout:10000});
  record.rejection = await page.evaluate(async () => {
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    return document.getElementById("qr-scanner-instruction").innerText.trim();
  });
  record.decoded = await page.evaluate(() => {
    const g = window.gate;
    return g.qrStream !== g.bird && g.bird.active && g.qrStream.active &&
      document.getElementById("qr-scanner-video").srcObject === g.qrStream;
  });
  if (!record.decoded || !message || message !== record.rejection) throw Error("QR rejection not visible");
  await checkpoint(page,"qr-camera-read",await page.evaluate(() => window.gate.mark()));
  await touch("close-qr","qr-scanner-cancel");
  await touch("watch","tab-watch");
  await activeVideo(page);
  record.independent = await page.evaluate(() => {
    const g = window.gate;
    return g.activity.watching && !g.qrStream.active && g.bird.active && g.birdTrack.readyState === "live" &&
      document.getElementById("camera-video").srcObject?.getVideoTracks()[0] === g.birdTrack;
  });
  await touch("stop","watch-toggle");
}

async function recoverPhone(page,action,touch,record) {
  record.status = await page.evaluate(async () => {
    const g = window.gate;
    g.mode = await g.load("core/env");
    const {multivistaFetch} = await g.load("protocol/multivista");
    g.phone.denied = true;
    try { return (await multivistaFetch("_pairing/check")).status; }
    finally { g.phone.denied = false; }
  });
  await page.waitForFunction(() => document.getElementById("joining-scan")?.getClientRects().length &&
    document.getElementById("tab-watch").closest("[inert]") !== null);
  record.prompt = await page.evaluate(() => window.gate.aim("joining-scan"));
  await checkpoint(page,"pair-"+action+"-refused",await page.evaluate(() => window.gate.mark()));
  await page.evaluate(action => {
    const g = window.gate;
    const token = "pajaritos-pairing-token", home = "pajaritos-direct-home";
    const old = localStorage.getItem(home), prior = localStorage.getItem(token);
    if (!old || prior !== "local-fixture-only") throw Error("fixture credentials were erased");
    g.expectedHome = ["same","offline"].includes(action) ? old :
      JSON.stringify({...JSON.parse(old),fingerprint:"Y".repeat(42)+"A"});
    g.expectedToken = action === "offline" ? prior : "renewed";
    g.since = g.phone.checks.length;
    if (action === "offline") return;
    localStorage.setItem(token,g.expectedToken);
    localStorage.setItem(home,g.expectedHome);
    if (action === "storage") {
      for (const [key,oldValue] of [[home,old],[token,prior]]) {
        dispatchEvent(new StorageEvent("storage",{key,oldValue,newValue:localStorage.getItem(key),storageArea:localStorage}));
      }
    } else {
      dispatchEvent(new Event("pageshow"));
      document.dispatchEvent(new Event("visibilitychange"));
    }
  },action);
  if (action === "offline") await touch("local","joining-offline");
  const linked = action === "same";
  await page.waitForFunction(linked => {
    const el = id => document.getElementById(id);
    return !el("joining-screen").getClientRects().length && !el("tab-watch").closest("[inert]") &&
      window.gate.mode.IS_MULTIVISTA === linked && el("phone-tools").hidden !== linked;
  },linked,{timeout:3500});
  await touch("visits","tab-visits");
  await touch("watch","tab-watch");
  record.result = await page.evaluate(() => {
    const g = window.gate;
    return {updated:g.expectedHome === localStorage.getItem("pajaritos-direct-home") &&
      g.expectedToken === localStorage.getItem("pajaritos-pairing-token"),
      linked:g.mode.IS_MULTIVISTA,checks:g.phone.checks.slice(g.since)};
  });
}

async function delayedScanner(page,action,touch,record) {
  const routes = {
    country:["country-find","country-dialog","country-close"],
    date:["date-pick","date-picker","picker-close"],
    filters:["visit-filters","visit-filter-sheet","filter-close"]
  };
  const route = routes[action];
  await touch("requested","scan-computer-code");
  if (action === "country") await touch("appearance","settings-tab-appearance");
  else if (action === "watch") await touch("watch","tab-watch");
  else await touch("visits","tab-visits");
  if (route) await touch(action,route[0]);
  const state = () => page.evaluate(() => {
    const picker = document.querySelector("dialog[open]");
    return {tab:document.querySelector("nav.tabs [aria-selected=true]")?.id,dialog:picker?.id || null,
      modal:!!picker?.matches(":modal"),inert:!!picker?.closest("[inert]"),
      scanner:!!document.querySelector("#qr-scanner.is-on"),media:window.gate.phone.media};
  });
  record.before = await state();
  record.held = pendingScan.length;
  if (record.held !== 1) throw Error("scanner request count "+record.held);
  pendingScan.pop()();
  pendingScan = null;
  await page.evaluate(async () => {
    await window.gate.load("multivista/join-code-scan");
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  });
  record.after = await state();
  await checkpoint(page,"resolved-"+record.name,await page.evaluate(() => window.gate.mark()));
  if (JSON.stringify(record.before) !== JSON.stringify(record.after) ||
      record.after.dialog !== (route?.[1] || null) || record.after.media || record.after.scanner || record.after.inert)
    throw Error("late scanner displaced the newer interaction");
  if (route) await touch("close-"+action,route[2]);
  if (action === "watch") await touch("visits","tab-visits");
  else await touch("watch","tab-watch");
}

async function phoneChecks(browser) {
  result.phone = {};
  for (const name of cfg.phone) {
    stage("phone " + name);
    const [mode,action] = name.split("-");
    const paired = mode === "paired" || mode === "pair";
    const delayed = ["public","paired"].includes(mode);
    const record = result.phone[name] = {name,taps:[]};
    const context = await browser.newContext({...profile,serviceWorkers:delayed ? "block" : "allow"});
    const flags = JSON.stringify({photo:cfg.photo,quiet:true,journey:false});
    const fixture = JSON.stringify({paired,delayed});
    await context.addInitScript({content:"("+install+")("+flags+");("+installPhone+")("+fixture+");"});
    const page = await context.newPage();
    page.setDefaultTimeout(7000);
    page.on("pageerror", e => error(name + " " + e.message));
    pendingScan = delayed ? [] : null;
    const touch = async (action,id) => {
      const selector = id === "date-pick" ? "#visit-shortcuts .date-pick" : "#"+id;
      if (!id.startsWith("tab-")) await page.locator(selector).evaluate(
        el => el.scrollIntoView({block:"center",inline:"center",behavior:"instant"}));
      const label = name+"-"+record.taps.length+"-"+action;
      record.taps.push(label);
      const t = await tap(page,action,id,label);
      if (t.ms > 500) throw Error(action + " took " + t.ms.toFixed(1) + " ms");
    };
    try {
      await page.goto(url,{waitUntil:"domcontentloaded",timeout:30000});
      await page.waitForFunction(() => window.gate?.ready && window.gate?.phone);
      if (!delayed) await saved(page,assets.version);
      record.version = await page.evaluate(() => document.documentElement.dataset.version);
      if (!result.gpu) await verifyGPU(page);
      if (name === "qr-camera") await scanDuringWatch(page,touch,record);
      else {
        if (action === "date" || action === "filters") await seedCards(page);
        await touch("settings","tab-settings");
        await touch("connection","settings-tab-connection");
        if (paired) await page.waitForFunction(() =>
          document.getElementById("disconnect-phone").innerText.includes("Casa de prueba"));
        if (mode === "pair") await recoverPhone(page,action,touch,record);
        else await delayedScanner(page,action,touch,record);
      }
      record.finished = true;
    } catch (e) {
      record.error = String(e.stack || e).slice(0,420);
    } finally {
      record.phone = await page.evaluate(() => window.gate?.phone).catch(() => null);
      await checkpoint(page,name,await page.evaluate(() => window.gate.mark())).catch(e => error(e.message));
      for (const send of pendingScan || []) send();
      pendingScan = null;
      await context.close();
    }
  }
}

// Record a real phone-to-viewer navigation. Warm opens reuse this profile.
// No viewer code, schedule or application request is patched inside the page.
function viewerTiming(version) {
  if (location.origin !== "https://pajaritos.test" || top !== window) return;
  const g = window.gate, marks = g.marks;
  const now = () => performance.timeOrigin + performance.now();
  g.point = id => {
    const el = document.getElementById(id);
    const box = el.getBoundingClientRect(), x = Math.round(box.left+box.width/2), y = Math.round(box.top+box.height/2);
    return {x,y,ok:el.contains(document.elementFromPoint(x,y)) && !el.disabled && !el.closest("[inert]")};
  };
  addEventListener("click",e => {
    if (!e.isTrusted) return;
    if (e.target.closest("#more-multivista")) sessionStorage.setItem("viewer-open",String(now()));
    if (e.target.closest("#settingsButton")) marks.trusted = performance.now();
  },true);
  g.faults = [];
  addEventListener("unhandledrejection",e =>
    g.faults.push(String(e.reason?.stack || e.reason).slice(0,480)));
  // WebKit reports the inline style its automation inspector inserts as the page's violation.
  // Page code never runs from web-inspector://, so only that source is excluded.
  document.addEventListener("securitypolicyviolation",e => {
    if (!(new Error().stack || "").includes("web-inspector://")) g.faults.push(e.effectiveDirective);
  });
  if (location.pathname === "/app/") {
    localStorage.setItem("pajaritos-tour","1");
    localStorage.setItem("pajaritos-seen-version",version);
    localStorage.setItem("pajaritos-release-notes",version);
    if (!localStorage.getItem("pajaritos-computer-session"))
      localStorage.setItem("pajaritos-computer-session",JSON.stringify({id:"sample-view",key:"T".repeat(43),
        home:{address:"127.0.0.1",udpPort:34567,fingerprint:"A".repeat(43)}}));
    return;
  }
  g.offset = performance.timeOrigin - Number(sessionStorage.getItem("viewer-open"));
  const visible = e => {
    if (!e || e.hidden || !e.getClientRects().length) return false;
    const b = e.getBoundingClientRect();
    return b.bottom>0 && b.top<innerHeight && b.left<innerWidth && b.right>0 &&
      getComputedStyle(e).visibility !== "hidden";
  };
  const picture = e => e.complete && e.naturalWidth &&
    /(_shots\/|_videos\/|^blob:|^data:image)/.test(e.currentSrc || e.src);
  let last = performance.now();
  function frame() {
    const time = performance.now();
    g.maxGap = Math.max(g.maxGap || 0,time-last);
    last = time;
    for (const selector of ["#firstView[data-screen]","#appNav"]) {
      if (visible(document.querySelector(selector))) marks.shell ??= time;
    }
    const settings = document.getElementById("settingsButton");
    if (visible(settings) && g.point(settings.id).ok) marks.control ??= time;
    if (!marks.image && [...document.images].some(i => picture(i) && visible(i))) marks.image = time;
    if (marks.imageReply && [...document.querySelectorAll("#phones img")].some(picture))
      marks.cameraPhoto ??= time;
    if (time < 20000 && !marks.trusted) requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
}

async function viewerChecks(browser) {
  const init = JSON.stringify({viewer:{fixture:cfg.viewer,photo:assets.get(cfg.photo).toString("base64")}});
  result.openings = [];
  for (let trial=1; trial<=3; trial++) {
    const context = await browser.newContext(profile);
    await context.addInitScript({content:"("+installPhone+")("+init+");("+viewerTiming+")("+
      JSON.stringify(assets.version)+");"});
    const page = await context.newPage();
    let opening;
    page.on("pageerror",e => {
      if (opening) opening.exceptions.push(String(e.stack || e.message).slice(0,480));
      else error(e.message);
    });
    page.on("request", r => {
      if (/^https?:/.test(r.url()) && !r.url().startsWith(origin+"/")) error("external viewer request");
    });
    page.on("response", r => {
      if (r.request().resourceType() === "script" && r.status() >= 400)
        error("viewer script " + r.status() + " " + new URL(r.url()).pathname);
    });
    const hit = async id => {
      const point = await page.evaluate(id => window.gate.point(id),id);
      if (!point.ok) throw Error(id + " covered");
      await page.touchscreen.tap(point.x,point.y);
      return point;
    };
    for (const mode of ["cold","warm"]) {
      const name = trial+"-"+mode;
      stage("viewer " + name + " " + cfg.delay + " ms");
      switching = null;
      const row = {name,version:assets.version,delay:cfg.delay,bundleRequests:0,split:assets.externalViewer};
      opening = row;
      row.exceptions = [];
      result.openings.push(row);
      await page.goto(url,{waitUntil:"commit"});
      await page.waitForFunction(() => document.documentElement.hasAttribute("data-started") &&
        !document.getElementById("tab-more")?.hidden,null,{timeout:20000});
      row.more = await hit("tab-more");
      const link = page.locator("#more-multivista");
      await link.waitFor({state:"visible",timeout:5000});
      await link.evaluate(el => el.scrollIntoView({block:"center",behavior:"instant"}));
      row.phone = await page.evaluate(() => ({
        version:document.documentElement.dataset.version,media:window.gate.phone.media,
        peers:window.gate.phone.peers,faults:window.gate.faults
      }));
      switching = row;
      const [,point] = await Promise.all([
        page.waitForURL(u => u.pathname === "/app/multivista/",{waitUntil:"commit",timeout:16000}),
        hit("more-multivista")
      ]);
      row.point = point;
      await page.waitForFunction(() => {
        const marks = window.gate?.marks;
        return marks?.cameraPhoto && marks.image && marks.control && marks.statusReply &&
          navigator.serviceWorker.controller?.scriptURL.endsWith("/multivista/sw.js");
      },null,{timeout:15000}).catch(() => { row.incomplete = true; });
      await delay(180);
      Object.assign(row,await page.evaluate(() => {
        const g = window.gate;
        return {marks:g.marks,offset:g.offset,maxGap:g.maxGap,faults:g.faults,media:g.phone.media,
          peers:g.phone.peers,worker:navigator.serviceWorker.controller?.scriptURL,
          cards:document.querySelectorAll("#phones .phone-card").length,hidden:document.hidden,
          scripts:performance.getEntriesByType("resource").filter(r =>
            new URL(r.name).pathname.endsWith("/viewer-ui.js")).map(r =>
              ({path:new URL(r.name).pathname,bytes:r.transferSize,at:r.startTime,duration:r.duration}))};
      }));
      await checkpoint(page,name,{at:row.marks.cameraPhoto});
      if (!result.gpu) await verifyGPU(page);
      const start = performance.now();
      row.settings = await hit("settingsButton");
      await page.waitForSelector("#settingsDialog:not([hidden])",{state:"visible",timeout:2500});
      row.ms = performance.now()-start;
      row.trusted = !!await page.evaluate(() => window.gate.marks.trusted);
      row.faults = await page.evaluate(() => window.gate.faults);
      stage(name + " " + JSON.stringify({marks:row.marks,cards:row.cards,settings:row.ms}));
      if (row.incomplete) throw Error("viewer did not show a fresh image and working controls");
      if (trial === 1) await checkpoint(page,name+"-settings",{response:row.ms});
    }
    await context.close();
  }
}

// A failed same-number installation leaves a different history from a clean
// upgrade. Keep watching in the same tab through four rejected checks and the
// first successful installation. Confirm the saved page bytes on both sides.
async function collisionChecks(browser) {
  const target = assets;
  const marker = () => require("node:crypto").createHash("sha256").update(assets.get("index.html")).digest("hex");
  result.collisions = [];
  for (const [i,[held,incoming]] of cfg.collision.entries()) {
    const context = await browser.newContext(profile);
    assets = preload(held);
    const from = assets.version;
    const row = {held:marker(),version:from,attempts:[],recovery:[]};
    result.collisions.push(row);
    await context.addInitScript(install,{photo:cfg.photo,quiet:false,journey:true,seedFinder:"tuned"});
    const page = await context.newPage();
    traceNavigation(page);
    page.on("pageerror",e => error(e.message));
    await page.goto(url,{waitUntil:"domcontentloaded"});
    await saved(page,from);
    await verifyGPU(page);
    await waitForFinder(page);
    await tap(page,"start","watch-toggle",i+"-start");
    await activeVideo(page);
    await page.evaluate(() => window.gate.begin());
    row.before = await workerState(page,from);
    assets = preload(incoming);
    row.rejected = marker();
    stage("rejecting changed " + from + " page " + row.rejected.slice(0,8));
    const update = () => page.evaluate(async () => {
      delete window.gate.installError;
      await (await navigator.serviceWorker.getRegistration()).update().catch(() => {});
    });
    for (let attempt=0; attempt<4; attempt++) {
      await update();
      await page.waitForFunction(() => window.gate.installError,null,{timeout:12000});
      row.attempts.push(await page.evaluate(() => window.gate.installError));
      await waitForValue(page,"conflicting worker discarded",async () =>
        !(await navigator.serviceWorker.getRegistration())?.installing);
    }
    row.kept = await workerState(page,from);
    assets = target;
    await update();
    await waitForValue(page,"new worker waiting",async () =>
      (await navigator.serviceWorker.getRegistration())?.waiting?.state === "installed",null,90000);
    row.pending = await workerState(page,assets.version);
    row.alive = await page.evaluate(() => !!window.gate.activity?.watching &&
      window.gate.stream.getVideoTracks()[0].readyState === "live");
    await tap(page,"stop","watch-toggle",i+"-stop");
    // Stop can finish storing a visit and trigger its own controller change.
    // Do not race an automatic navigation with the first deliberate reload.
    const stopAt = performance.now();
    while (performance.now()-stopAt < 12000) {
      if (await page.evaluate(v => document.documentElement.dataset.version === v &&
          !!window.gate?.ready,assets.version).catch(() => false)) break;
      await delay(160);
    }
    row.afterStopMs = performance.now()-stopAt;
    row.stopped = await workerState(page,assets.version);
    for (const disconnected of [false,false,true]) {
      offline = disconnected;
      await context.setOffline(offline);
      const response = await page.reload({waitUntil:"domcontentloaded"});
      await saved(page,assets.version);
      const state = await workerState(page,assets.version);
      row.recovery.push({online:await page.evaluate(() => navigator.onLine),
        fromWorker:!!response?.ok() && response.fromServiceWorker(),state,finder:await finderSettings(page)});
    }
    offline = false;
    await context.close();
  }
}

async function screenChecks(browser) {
  const target = assets;
  result.screens = [];
  for (const [i,source] of [null,...cfg.upgrades].entries()) {
    assets = source ? preload(source) : target;
    const context = await browser.newContext(profile);
    await context.addInitScript(install,{photo:cfg.photo,quiet:true,journey:false,
      seedFinder:source && cfg.verifyOffline ? cfg.previousFinders?.[i-1] : undefined});
    const page = await context.newPage();
    traceNavigation(page);
    page.on("pageerror", e => error(e.message));
    page.on("console", m => {
      if (m.type() === "error" && (result.console ??= []).length < 10)
        result.console.push(m.text().slice(0,250));
    });
    page.on("requestfailed", r => {
      if (r.resourceType() === "script" && !/cancel|aborted/i.test(r.failure()?.errorText))
        error(r.url() + " " + r.failure()?.errorText);
    });
    const from = assets.version, label = cfg.names?.[i-1] || from;
    stage("install " + from);
    await page.goto(url,{waitUntil:"domcontentloaded"});
    await saved(page,from);
    await verifyGPU(page);
    if (!source) await screens(page,"fresh");
    else {
      (result.preUpgrade ??= {})[label] = await finderSettings(page);
      assets = target;
      // Same page, origin, cache, HTTP state and storage throughout both reloads.
      for (let reload=1; reload<=2; reload++) {
        stage(from + " to " + assets.version + " reload " + reload);
        await page.reload({waitUntil:"domcontentloaded"});
        await saved(page,assets.version);
        await screens(page,label + "-reload-" + reload);
      }
    }
    if (cfg.verifyOffline) {
      const name = (source ? label : "fresh") + "-offline";
      stage(name);
      // Refuse network traffic at the origin as well as in the browser.
      // A successful HTTP reload from the loopback server must never pass.
      offline = true;
      try {
        await context.setOffline(true);
        const response = await page.reload({waitUntil:"domcontentloaded"});
        const proof = await page.evaluate(() => ({
          online:navigator.onLine,controlled:!!navigator.serviceWorker?.controller,
          version:document.documentElement.dataset.version,path:location.pathname
        }));
        proof.fromWorker = !!response?.ok() && response.fromServiceWorker();
        (result.offline ??= {})[name] = proof;
        if (!proof.fromWorker || proof.online || !proof.controlled || proof.version !== target.version)
          throw Error(name + " offline controller or version failed");
        await saved(page,target.version);
        await screens(page,name);
      } finally {
        offline = false;
        await context.setOffline(false);
      }
    }
    await context.close();
  }
}

async function heap(page) {
  const bytes = await page.evaluate(() => performance.memory?.usedJSHeapSize);
  if (bytes) return {source:"performance.memory", bytes};
  if (!webkit) {
    const session = await page.context().newCDPSession(page);
    return {source:"Runtime.getHeapUsage", bytes:(await session.send("Runtime.getHeapUsage")).usedSize};
  }
  const inspector = page._connection.toImpl(page).delegate._session;
  await inspector.send("Heap.enable");
  const {snapshotData} = await inspector.send("Heap.snapshot");
  await inspector.send("Heap.disable");
  // WebInspector's Inspector format uses [id, size, class, flags].
  const {nodes,type,version} = JSON.parse(snapshotData);
  if (type !== "Inspector" || ![1,2,3].includes(version) || nodes.length % 4)
    throw Error("unrecognized WebKit JS heap format");
  let total = 0;
  for (let i=1; i<nodes.length; i+=4) total += nodes[i];
  return {source:"WebKit Heap.snapshot", bytes:total};
}

async function verifyGPU(page) {
  result.gpu = await page.evaluate(async () => {
    const canvas = document.createElement("canvas");
    const gl = canvas.getContext("webgl2") || canvas.getContext("webgl");
    const debug = gl?.getExtension("WEBGL_debug_renderer_info");
    if (debug) return gl.getParameter(debug.UNMASKED_RENDERER_WEBGL);
    const adapter = await navigator.gpu?.requestAdapter();
    if (adapter?.info && !adapter.info.isFallbackAdapter)
      return [adapter.info.vendor,adapter.info.architecture,adapter.info.description].join(" ").trim();
    return null;
  });
  if (!result.gpu || /swiftshader|llvmpipe|software|virtualbox|swift shader/i.test(result.gpu))
    throw Error("hardware GPU unavailable " + result.gpu);
  stage("GPU " + result.gpu);
}

// Sample playback in the page. A loaded poster, decoder state or a moving
// control alone cannot show that the saved video is progressing.
async function playWindow() {
  const video = document.getElementById("visit-video");
  const canvas = document.createElement("canvas");
  canvas.width = 32;
  canvas.height = 18;
  const ctx = canvas.getContext("2d", {willReadFrequently:true});
  const samples = [], issues = new Set();
  let frames = 0, media = 0, last = 0, latest = 0, gap = 0, colors = 0, changed = 0, previous;
  const start = performance.now();
  const frame = (_, info) => {
    const at = performance.now() - start;
    gap = Math.max(gap, at-last);
    last = at;
    if (info.mediaTime < media) issues.add("video time moved backwards");
    media = info.mediaTime;
    frames++;
    token = video.requestVideoFrameCallback(frame);
  };
  let token = video.requestVideoFrameCallback(frame);
  try {
    do {
      const at = performance.now() - start;
      if (video.error || video.paused || video.ended || video.seeking || document.hidden)
        issues.add("interrupted playback");
      const bounds = video.getBoundingClientRect();
      const target = document.elementFromPoint(bounds.x+bounds.width/2,bounds.y+bounds.height/2);
      if (!video.videoWidth || !video.videoHeight || !bounds.width || !bounds.height || video.playbackRate !== 1 ||
          !video.contains(target) || getComputedStyle(video).visibility !== "visible" ||
          Number(getComputedStyle(video).opacity) === 0 ||
          video.checkVisibility?.({opacityProperty:true,visibilityProperty:true}) === false)
        issues.add("empty, hidden or nonstandard player");
      if (video.readyState >= 2) {
        ctx.drawImage(video,0,0,32,18);
        const data = ctx.getImageData(0,0,32,18).data;
        let low = 255, high = 0, delta = 0;
        for (let i=0;i<data.length;i+=4) {
          const level = (data[i]+data[i+1]+data[i+2])/3;
          low = Math.min(low,level);
          high = Math.max(high,level);
          if (previous && Math.abs(data[i+1]-previous[i+1])>10) delta++;
        }
        if (high-low>20) colors++;
        if (delta>=4) changed++;
        previous = data;
      }
      samples.push({at,time:video.currentTime,frames,media});
      latest = at;
      if (at>=3400 || issues.size) break;
      await new Promise(resolve=>setTimeout(resolve,120));
    } while (true);
  } finally {
    video.cancelVideoFrameCallback(token);
  }
  return {samples,gap:Math.max(gap,latest-last),colors,changed,issues:[...issues]};
}

async function playSavedVisit(page, phase) {
  const state = result.playback[phase] = {};
  const stored = await storedVisits(page);
  if (!stored.keys?.length || stored.error) throw Error(phase+" missing stored recording");
  await tap(page,"visits","tab-visits",phase+"-visits");
  const play = page.locator(".visit-card .actions button:first-child").first();
  await play.waitFor({state:"visible",timeout:6000});
  await play.scrollIntoViewIfNeeded();
  await tap(page,"visit","visit",phase+"-open");
  await page.waitForFunction(() => document.getElementById("visit-video").readyState >= 2,null,{timeout:10000});
  const clip = state.clip = await page.evaluate(async () => {
    const {openVisit,openVideoUrl} = await window.gate.load("screens/visit-dialog");
    const video = document.getElementById("visit-video");
    const env = await window.gate.load("core/env");
    const blob = openVisit.blob;
    const bytes = new Uint8Array(await crypto.subtle.digest("SHA-256",await blob.arrayBuffer()));
    return {id:String(openVisit.id),size:blob.size,public:env.isPublicSite() && !env.IS_MULTIVISTA,
      sha256:Array.from(bytes,x=>x.toString(16).padStart(2,"0")).join(""),
      local:video.currentSrc===openVideoUrl && video.currentSrc.startsWith("blob:"),
      document:performance.timeOrigin, navigation:performance.getEntriesByType("navigation")[0]?.type,
      at:video.currentTime, width:video.videoWidth,height:video.videoHeight,
      version:document.documentElement.dataset.version,lang:document.documentElement.lang,
      viewport:[innerWidth,innerHeight], isolated:crossOriginIsolated};
  });
  state.stored = stored.keys.includes(clip.id) && !stored.memoryOnly.includes(clip.id) &&
    stored.clips.some(c=>c.id===clip.id && c.bytes===clip.size);
  if (!state.stored) throw Error(phase+" selected clip missing from storage");
  await page.locator("#video-play").scrollIntoViewIfNeeded();
  await tap(page,"play","video-play",phase+"-play");
  state.play = await page.evaluate(playWindow);
  state.file = phase+"-playing.jpg";
  const bytes = await page.screenshot({path:path.join(output,state.file),scale:"css",type:"jpeg",quality:84});
  state.sha256 = require("node:crypto").createHash("sha256").update(bytes).digest("hex");
  await tap(page,"pause","video-play",phase+"-pause");
  state.pause = await page.evaluate(async () => {
    const video = document.getElementById("visit-video"), at = video.currentTime;
    await new Promise(resolve=>setTimeout(resolve,300));
    return {at,now:video.currentTime,paused:video.paused};
  });
  await tap(page,"close-visit","visit-close",phase+"-close");
  await tap(page,"watch","tab-watch",phase+"-back");
}

// Measure a public watch independently of the paired auto-resume test.
// The first tap after the public watch is Stop. An earlier Settings visit
// could warm a slow lazy module and hide a failure after Stop. Wait for the
// current clip to finish so the first card remains first after the reload.
async function playback(context) {
  await context.addInitScript(install,{photo:cfg.photo,quiet:false,journey:false});
  const page = context.pages()[0] || await context.newPage();
  page.setDefaultTimeout(45000);
  page.on("pageerror", e => error(e.message));
  page.on("crash", () => error("renderer crashed"));
  result.playback = {};
  await page.goto(url,{waitUntil:"domcontentloaded"});
  await saved(page,assets.version);
  await waitForFinder(page);
  await verifyGPU(page);
  await page.reload({waitUntil:"domcontentloaded"});
  await page.waitForFunction(() => window.gate?.ready);
  const original = await storedVisits(page);
  if (original.error || original.keys.length || original.clips.length)
    throw Error("playback requires empty fixture storage");
  await tap(page,"start","watch-toggle");
  await activeVideo(page);
  if (seconds >= 180) await collectHeap(page,"initialHeap");
  await page.evaluate(() => window.gate.begin());
  stage("public silent camera");
  await delay(seconds*1000);
  await waitForValue(page,"completed stored visit",async () => {
    const {visits} = await window.gate.load("storage/visit-store");
    const {recording,storingCount} = window.gate.activity;
    return visits[0]?.blob?.size && !recording && !storingCount;
  },null,30000);
  result.camera = await page.evaluate(() => ({
    ...window.gate.end(), began:window.gate.start, audio:window.gate.stream.getAudioTracks().length
  }));
  if (seconds >= 180) await collectHeap(page,"heap");
  await tap(page,"stop","watch-toggle");
  if (seconds >= 180) {
    try {
      await tap(page,"settings","tab-settings");
      await tap(page,"watch","tab-watch");
    } catch (e) {
      result.publicError = e.message.slice(0,250);
      await page.screenshot({path:path.join(output,"after-stop-failed.jpg"),scale:"css",timeout:3000}).catch(() => {});
    }
  }
  for (const phase of ["before","after"]) {
    if (phase==="after") {
      await page.reload({waitUntil:"domcontentloaded"});
      await saved(page,assets.version);
    }
    stage("playback "+phase+" reload");
    await playSavedVisit(page,phase);
  }
  stage("playback complete");
}

async function collectHeap(page, name) {
  try { result[name] = await heap(page); }
  catch (e) { result[name+"Error"] = String(e); }
}

// This paired journey keeps its own profile. Upgrade a real saved tuned
// choice, record a visit with the new default, then choose tuned by hand.
async function migrationCheck(context) {
  const target = assets;
  assets = preload(cfg.migration);
  await context.addInitScript(install,{photo:cfg.photo,quiet:false,journey:true,seedFinder:"tuned"});
  const page = context.pages()[0] || await context.newPage();
  page.on("pageerror", e => error(e.message));
  traceNavigation(page);
  await page.goto(url,{waitUntil:"domcontentloaded"});
  await saved(page,assets.version);
  await waitForFinder(page);
  await verifyGPU(page);
  result.previous = await finderSettings(page);
  assets = target;
  await page.reload({waitUntil:"domcontentloaded"});
  await saved(page,assets.version);
  result.upgraded = await finderSettings(page);
  await tap(page,"start","watch-toggle");
  await activeVideo(page);
  await page.evaluate(() => window.gate.begin());
  stage("awaiting confirmation from the second finder");
  await page.waitForFunction(() => window.gate.twoStep.some(e => /two-step .* confirmed:/.test(e.line)),
    null,{timeout:65000}).catch(() => error("no confirmed visit reported after upgrade"));
  result.watch = await page.evaluate(() => window.gate.end());
  await tap(page,"stop","watch-toggle");
  result.stored = await storedVisits(page);
  await tap(page,"settings","tab-settings");
  if (await page.locator("#settings-tab-species").isVisible())
    await tap(page,"finder-list","settings-tab-species");
  await page.waitForSelector('.finder-option[data-id="tuned"] input:enabled',{state:"attached"});
  const choice = page.locator('.finder-option[data-id="tuned"] label');
  if (!await choice.isVisible()) {
    await page.locator("#finder-advanced > summary").scrollIntoViewIfNeeded();
    await tap(page,"finder-details","finder-details");
  }
  await choice.evaluate(el => el.scrollIntoView({block:"center",behavior:"instant"}));
  await tap(page,"finder-tuned","finder-tuned");
  result.chosen = await finderSettings(page);
  await checkpoint(page,"chosen",await page.evaluate(() => window.gate.mark()));
  await page.reload({waitUntil:"domcontentloaded"});
  await saved(page,assets.version);
  result.reopened = await finderSettings(page);
}

async function watch(context) {
  stage("context ready");
  await context.addInitScript(install, {photo:cfg.photo,quiet:cfg.quiet,journey:cfg.journey});
  const page = context.pages()[0] || await context.newPage();
  stage("page created");
  page.setDefaultTimeout(45000);
  page.on("pageerror", e => error(e.message));
  page.on("console", m => {
    if (m.type() === "error" && !m.text().includes("iconName") && (result.console ??= []).length < 10)
      result.console.push(m.text().slice(0,250));
  });
  page.on("crash", () => error("renderer crashed"));
  await startup(page);
  await verifyGPU(page);
  await saved(page,assets.version);
  // Independent navigation so screenshots never delay the first real touch.
  // Keep the downloaded finder, like a returning observer.
  await page.reload({waitUntil:"domcontentloaded"});
  await page.waitForFunction(() => window.gate?.ready);
  const started = await tap(page, "start", "watch-toggle");
  stage("watch tap received");
  await activeVideo(page);
  const camera = await page.evaluate(() => window.gate.mark());
  await checkpoint(page,"start",{...camera,response:started.ms,raf:Math.max(camera.raf,started.frames.raf)});
  await collectHeap(page,"initialHeap");
  await page.evaluate(() => window.gate.begin());
  stage("watching");
  await delay(seconds*1000);
  result.watch = await page.evaluate(() => window.gate.end());
  stage("sampling memory");
  // Stop the stall clock before Inspector, which can itself cause a long GC.
  // The page is still watching when its heap is sampled.
  await collectHeap(page,"heap");
  const {elapsed,frames,raf} = result.watch;
  await checkpoint(page,"watching",{elapsed,frames,raf});
  if (cfg.journey) {
    await action(page,"active-settings","settings","tab-settings");
    await action(page,"active-back","watch","tab-watch");
  }
  await action(page,"stop","stop","watch-toggle");
  await action(page,"settings","settings","tab-settings");
  await action(page,"watch","watch","tab-watch");
  if (cfg.journey) {
    try { await restartAndVisit(page); }
    finally { result.visitsAfter = await storedVisits(page); }
  }
  stage("taps complete");
}

(async () => {
  let browser, context;
  try {
    stage("preloading");
    assets = preload(root);
    const proxy = await updateServer();
    const crypto = require("node:crypto");
    const publicKey = crypto.createPublicKey(cfg.tls.cert).export({format:"der",type:"spki"});
    const spki = crypto.createHash("sha256").update(publicKey).digest("base64");
    stage("launching");
    const launch = webkit ? {headless:true, proxy, timeout:180000} : {headless:true,proxy,
      channel:process.env.GATE_CHROMIUM_CHANNEL || "chromium",
      args:["--enable-gpu","--use-angle=metal","--ignore-gpu-blocklist","--disable-software-rasterizer",
        "--enable-precise-memory-info","--ignore-certificate-errors-spki-list=" + spki]};
    if (cfg.screens || !webkit) {
      browser = await pw[engine].launch(launch);
      if (!cfg.screens) context = await browser.newContext(profile);
    } else {
      // WebKit's private contexts refuse IndexedDB Blob writes. A fresh
      // temporary persistent profile lets the app store and reopen real clips.
      context = await pw[engine].launchPersistentContext("",{...launch,...profile});
      browser = context.browser();
    }
    stage("browser launched");
    result.browser = browser.version();
    if (cfg.entry) await entryChecks(browser);
    else if (cfg.viewer) await viewerChecks(browser);
    else if (cfg.collision) await collisionChecks(browser);
    else if (cfg.migration) await migrationCheck(context);
    else if (cfg.phone) await phoneChecks(browser);
    else if (cfg.layout) await layoutCheck(browser);
    else if (cfg.screens) await screenChecks(browser);
    else if (cfg.playback) await playback(context);
    else await watch(context);
  } catch (e) {
    result.errors.unshift(String(e.stack || e).slice(0,700));
    const page = browser?.contexts()[0]?.pages()[0];
    if (page) {
      await page.screenshot({path:path.join(output,"failure.jpg"),scale:"css",timeout:4000}).catch(() => {});
      result.status = await page.evaluate(async () => {
        const reg = await navigator.serviceWorker?.getRegistration();
        const worker = await new Promise(resolve => {
          if (!navigator.serviceWorker?.controller) return resolve(null);
          const channel = new MessageChannel();
          channel.port1.onmessage = ({data}) => resolve({version:data.version,whole:data.whole});
          navigator.serviceWorker.controller.postMessage({type:"version?"},[channel.port2]);
          setTimeout(() => resolve(null),1000);
        });
        return {
          url:location.pathname, status:document.querySelector("#status")?.textContent,
          ready:window.gate?.ready, visual:window.gate?.visual?.slice(0,8),
          title:document.title, lang:document.documentElement.lang,
          version:document.documentElement.dataset.version, worker,
          caches:await caches.keys(),installing:reg?.installing?.state,waiting:reg?.waiting?.state,
          scope:reg?.scope,installError:window.gate?.installError
        };
      }).catch(() => null);
    }
  } finally {
    checkingEntry = false;
    if (context && webkit) await context.close();
    else await browser?.close();
    for (const mf of workers) await mf.dispose();
    console.log(JSON.stringify(result));
  }
})();
"""


def look_time(row):
    reports = row.get("watch", {}).get("reports", [])
    if len(reports) < 3 or any(r["perMinute"] <= 0 or r["meanMs"] <= 0 for r in reports):
        return None
    return sum(r["meanMs"] * r["perMinute"] for r in reports) / sum(r["perMinute"] for r in reports)


def stall(row):
    watch = row.get("watch", {})
    return max(watch.get("heartbeat", 0), watch.get("raf", 0))


def installation_matches(row, versions, journey=False):
    scope = "https://gate.local/app/" if journey else "https://pajaritos.test/app/"
    expected = [{"version": "pajaritos-" + v, "whole": True, "scope": scope} for v in versions]
    return row.get("saved") == expected


def profile_matches(row, case, role, manifest):
    start = row.get("startup", {})
    version = manifest[role]["version"]
    language = "en" if version == "v147" and case[1] == "ja" else case[1]
    size = [390, 844] if case[2] == "portrait" else [844, 390]
    return (row.get("case") == "-".join(case) and row.get("role") == role
            and row.get("journey") == manifest["journey"] and start.get("version") == version
            and start.get("lang", "").split("-")[0] == language and start.get("size") == size)


def capture_timing_errors(shots):
    if [s.get("ms") for s in shots] != list(SHOTS):
        return ["missing startup screenshot"]
    errors = []
    for shot in shots:
        target, at, returned = shot["ms"], shot.get("at"), shot.get("returned")
        if at is None or returned is None or not 0 <= at <= returned:
            errors.append(f"invalid screenshot timing at {target} ms")
        elif abs(at - target) > 100:
            errors.append(f"late screenshot request at {target} ms")
        elif target < 1000 and returned > 1000:
            # On a loaded browser even an on-time request can wait until
            # the first second is gone. Such a frame cannot clear startup.
            errors.append(f"{target} ms screenshot returned at {returned:.0f} ms, outside the first second")
    return errors


def visual_errors(row, previous):
    startup = row.get("startup", {})
    shots = row.get("shots", [])
    if not all(startup.get(k) for k in ("paint", "ready", "actionable")) or [s.get("ms") for s in shots] != list(SHOTS):
        return ["missing startup timing or screenshot", *row.get("captureErrors", [])]
    errors = [*startup["bad"], *capture_timing_errors(shots)]
    if any(s["toSettled"] is None for s in shots):
        errors.append("screenshot size changed before startup settled")
    states = [frame["state"] for frame in startup["visual"]]
    if "blank" in states[1:] or "watch" not in states or states[-1] != "watch":
        errors.append(f"startup sequence {states}")
    # A complete first and last picture can hide a flash between captures.
    # Leave the intentional storage migration progress screen alone.
    # Match the screenshot clock. Paint and frame times include navigation.
    committed = max(0, startup.get("commit", 0))
    for frame, following in zip(startup["visual"], startup["visual"][1:]):
        if (frame["state"] == "watch" and following["state"] == "skeleton"
                and startup["paint"] <= following["ms"] <= committed + 1000
                and not (frame.get("migrating") and frame.get("progress"))):
            errors.append(f'cover returned after Watch at {following["ms"] - committed:.0f} ms from commit')
    if previous is not None:
        before = previous.get("shots", [])
        if (capture_timing_errors(before) or any(s["difference"] is None for s in shots)
                or any(s["toSettled"] is None for s in shots + before)):
            errors.append("screenshot comparison missing or out of time")
        else:
            # Allow a new steady layout, but flag a new flash or a late blank
            # screen. Keep the exact pixels and times for human review.
            for s, old in zip(shots, before):
                if (s["difference"] > 0.15 and s["toSettled"] > old["toSettled"] + 0.15
                        and (s["ms"] == 1000 or s["ms"] + startup["commit"] >= startup["ready"])):
                    errors.append(f'visual regression at {s["ms"]} ms')
    return errors


def overlap_errors(row, phases=None):
    """A successful tap in the first column cannot prove the next one is clear."""
    required = {"active-settings": "panel-settings", "active-back": "panel-watch"}
    checks = {"visits-entry": "panel-visits", "visits": "panel-visits", **required}
    if phases is not None:
        checks = {f'{phase["phase"]}-{name}': panel for phase in phases for name, panel in required.items()
                  if any(e["what"] == name for e in phase.get("entries", []))}
    return blocked_buttons(row, checks)


def blocked_buttons(row, checks):
    issues = []
    for name, panel in checks.items():
        scan = row.get("buttons", {}).get(name, {})
        buttons = scan.get("buttons", [])
        if scan.get("panel") != panel or not scan.get("watching") or not buttons:
            issues.append(f"{name} missing active button check")
            continue
        if name == "visits" and not any(b["card"] and b["action"] == 0 for b in buttons):
            issues.append("no visible visit play control")
        for b in buttons:
            if "previewHit" not in b:
                issues.append(f"{name} missing preview overlap evidence")
                continue
            if "edgeHit" not in b:
                issues.append(f"{name} missing visit edge evidence")
                continue
            blocked = (b["previewHit"] or b["edgeHit"]) if b.get("ok") else b
            if blocked is None:
                continue
            where = f'card {b["card"]} ' if b["card"] else ""
            control = b["id"] or b["label"] or "button"
            issues.append(f'{name} {where}{control} ({blocked["x"]}, {blocked["y"]}) hit {blocked["hit"]}')
    return issues


def layout_errors(row, width, height):
    """Require all ten cards and every action, even if initially below the fold."""
    key = f"{width}x{height}"
    scans = {n: s for n, s in row.get("buttons", {}).items() if n.startswith(key + "-")}
    checks = {n: "panel-visits" if "-visits-" in n else "panel-settings" for n in scans}
    problems = blocked_buttons(row, checks)
    for tab in ("settings", "visits"):
        for suffix in ("", "-return"):
            name = f"{key}-{tab}{suffix}"
            if issue := tap_issue(name, row.get("taps", {}).get(name, {})):
                problems.append(issue)
        if f"{key}-{tab}-entry" not in scans:
            problems.append(f"{key} missing {tab} entry")
    for step, control in (("selector", "setting-camera-id"), ("device", "device-test-start")):
        group = scans.get(f"{key}-settings-{step}", {})
        if not any(b["id"] == control and b["ok"] and not b["disabled"] and
                   b["visible"][1] >= 44 and b["visible"][0] >= b["rect"][2]-1 for b in group.get("buttons", [])):
            problems.append(f"{key} cannot reach {control}")
    for name, scan in scans.items():
        if scan.get("viewport") != [width, height] or not scan.get("aligned") or scan.get("overflow", 2) > 1:
            problems.append(name + " wrong viewport, misaligned camera or horizontal overflow")
        if not any(b["id"] == "back-to-watch" and min(b["visible"]) >= 44 for b in scan["buttons"]):
            problems.append(name + " missing or clipped preview return")
    buttons = [b for scan in scans.values() for b in scan["buttons"] if b["card"]]
    actions = {(b["card"], b["action"]) for b in buttons if b.get("samples", 0) >= int(b["rect"][2]) > 0}
    photos = {b["card"] for b in buttons if b.get("thumbnail") and min(b["visible"]) >= 30}
    if actions != set(itertools.product(range(1, 11), range(3))) or photos != set(range(1, 11)):
        problems.append(f"{key} covered {len(actions)}/30 actions and {len(photos)}/10 photos")
    return problems


def layout_report(out, version):
    lines = ["## Active camera overlap", "", "| Engine | Size | Positions | Buttons | Midline pixels | Result |",
             "|---|---|---:|---:|---:|---|"]
    failures = []
    for engine in ("webkit", "chromium"):
        folder = out / "layout" / engine
        path = folder / "result.json"
        if not path.is_file():
            failures.append(f"{engine} missing layout evidence")
            continue
        row = json.loads(path.read_text())
        if (not row.get("gpu") or row.get("errors") or not installation_matches(row, [version])
                or not all(tap_on_time(row.get("taps", {}).get(k, {})) for k in ("start", "stop"))):
            failures.append(f'{engine} incomplete layout run {row.get("errors", [])}')
        for width, height in LAYOUT:
            key = f"{width}x{height}"
            issues = layout_errors(row, width, height)
            scans = [s for n, s in row.get("buttons", {}).items() if n.startswith(key + "-")]
            buttons = [b for s in scans for b in s["buttons"]]
            for suffix in ("settings-device", "visits-entry"):
                file = folder / f"{key}-{suffix}.jpg"
                if not file.is_file() or not file.stat().st_size:
                    issues.append(f"{key} missing {suffix} capture")
            failures.extend(engine + " " + issue for issue in issues)
            pixels = sum(b.get("samples", 0) for b in buttons)
            evidence = folder.relative_to(out) / f"{key}-visits-entry.jpg"
            lines.append(f'| [{engine}]({path.relative_to(out)}) | [{key}]({evidence}) | {len(scans)} | '
                         f'{len(buttons)} | {pixels} | {"FAIL" if issues else "PASS"} |')
    return lines, failures


def phone_errors(row, name, version):
    mode, action = name.split("-")
    record = row.get("phone", {}).get(name, {})
    if record.get("error"):
        return [record["error"].splitlines()[0]]
    phone = record.get("phone") or {}
    paired = mode in ("pair", "paired")
    problems = []
    if (not record.get("finished") or record.get("version") != version or phone.get("disconnects") != 0
            or bool(phone.get("peers")) != paired or phone.get("media") != (2 if mode == "qr" else 0)):
        problems.append("incomplete, wrong pairing, media opened unexpectedly or computer disconnected")
    steps = ["settings", "connection"]
    if mode == "pair":
        linked = action == "same"
        expected = dict(updated=True, linked=linked, checks=[200] if linked else [])
        if (record.get("status") != 401 or not record.get("prompt", {}).get("ok")
                or record.get("result") != expected or 401 not in phone.get("checks", [])):
            problems.append("refusal, recovery or retained choice not verified")
        if action == "offline":
            steps.append("local")
        steps.extend(["visits", "watch"])
    elif mode == "qr":
        steps = ["start", "more", "qr-scanner", "close-qr", "watch", "stop"]
        if not record.get("decoded") or not record.get("rejection") or not record.get("independent"):
            problems.append("missing decoded QR feedback or bird track changed")
    else:
        dialog = {"country": "country-dialog", "date": "date-picker", "filters": "visit-filter-sheet"}.get(action)
        tab = "settings" if action == "country" else "visits" if dialog else "watch"
        expected = dict(tab="tab-" + tab, dialog=dialog, modal=bool(dialog), inert=False, scanner=False, media=0)
        if (record.get("held") != 1 or record.get("before") != expected or record.get("after") != expected
                or not phone.get("registrations")):
            problems.append("missing scanner delay or newer control displaced")
        steps.extend(["requested", "appearance" if action == "country" else tab])
        steps.extend([action, "close-" + action, "watch"] if dialog else ["visits"])
    names = [f"{name}-{i}-{step}" for i, step in enumerate(steps)]
    if record.get("taps") != names or not all(tap_on_time(row.get("taps", {}).get(key, {})) for key in names):
        problems.append("unexpected or missed touches")
    return problems


def phone_report(out, version):
    lines = ["## Paired phones and QR", "", "| Engine | Exercise | Taps | Result |", "|---|---|---:|---|"]
    failures = []
    for engine in ("webkit", "chromium"):
        folder = out / "phone" / engine
        path = folder / "result.json"
        if not path.is_file():
            failures.append(f"{engine} missing phone evidence")
            continue
        row = json.loads(path.read_text())
        if not row.get("gpu") or row.get("errors") or not installation_matches(row, [version] * 5):
            failures.append(f'{engine} invalid phone fixture or worker {row.get("errors", [])}')
        for name in PHONE_CASES:
            issues = phone_errors(row, name, version)
            key = (name + "-refused" if name.startswith("pair-") else
                   "qr-camera-read" if name == "qr-camera" else "resolved-" + name)
            file = folder / f"{key}.jpg"
            if not file.is_file() or not file.stat().st_size:
                issues.append("missing capture")
            failures.extend(f"{engine} {name} {problem}" for problem in issues)
            count = len(row.get("phone", {}).get(name, {}).get("taps", []))
            lines.append(f'| [{engine}]({path.relative_to(out)}) | [{name}]({file.relative_to(out)}) | '
                         f'{count} | {"FAIL" if issues else "PASS"} |')
    return lines, failures


def missing_visits(row):
    """Each stored or listed visit from the fixture must survive auto-resume."""
    before = row.get("visitsBefore", {})
    after = row.get("visitsAfter", {})
    errors = [scan["error"] for scan in (before, after) if scan.get("error")]
    saved = set(before.get("keys", []))
    if not saved:
        errors.append("no stored clip before resume")
    expected = saved.union(c["id"] for c in before.get("clips", []))
    restored = set(after.get("keys", [])).intersection(c["id"] for c in after.get("clips", []) if c["bytes"] > 0)
    if missing := sorted(expected - restored):
        errors.append(f"visits unverified after resume {missing}")
    if after.get("memoryOnly"):
        errors.append("visits only in memory after resume")
    return errors


def moving_video(play):
    """Re-evaluate progress from recorded samples, including gaps between samples."""
    samples = play.get("samples", [])
    if (len(samples) < 12 or play.get("issues") != [] or not 0 < play.get("gap", 501) <= 500
            or play.get("colors", 0) < len(samples) / 2 or play.get("changed", 0) < 3):
        return False
    if any(not all(isinstance(s.get(k), (int, float)) and 0 <= s[k] < 60000
                   for k in ("at", "time", "media", "frames")) for s in samples):
        return False
    first, last = samples[0], samples[-1]
    elapsed = last["at"] - first["at"]
    if (not 3300 <= elapsed <= 4000 or first["at"] > 50 or first["time"] > 0.5
            or last["frames"] < 12 or last["media"] - first["media"] < 3
            or not 3 <= last["time"] - first["time"] <= elapsed / 1000 + 0.25):
        return False
    progress = {key: first["at"] for key in ("time", "media", "frames")}
    for earlier, item in zip(samples, samples[1:]):
        if not 0 < item["at"] - earlier["at"] <= 500:
            return False
        if abs((item["time"] - first["time"]) * 1000 - (item["at"] - first["at"])) > 500:
            return False
        for key in progress:
            if item[key] < earlier[key] or item["at"] - progress[key] > 500:
                return False
            if item[key] > earlier[key]:
                progress[key] = item["at"]
    return True


def tap_on_time(tap):
    effect = tap.get("effect", {})
    click = effect.get("click") or {}
    return (tap.get("point", {}).get("ok") and effect.get("touch", {}).get("ok") and click.get("trusted")
            and click.get("inside") and 0 < tap.get("ms", 0) <= 500)


def tap_issue(action, tap):
    if not tap_on_time(tap):
        ms = tap.get("ms", 0)
        return f"{action} {ms:.1f} ms" if ms > 500 else f"{action} missed"
    return None


def playback_errors(record, case, role, package, folder, verify=False, reference=None):
    """A trusted Play action and the same persisted video must work after reload."""
    if not record:
        return ["missing public playback"]
    issues = list(record.get("errors", []))
    version = package["version"]
    if (record.get("case") != "-".join(case) or record.get("role") != role or record.get("journey") is not False
            or record.get("worker") != package["worker"] or not record.get("browser") or not record.get("gpu")
            or re.search("swiftshader|llvmpipe|software|virtualbox", record.get("gpu", ""), re.I)
            or reference and any(record.get(k) != reference.get(k) for k in ("gpu", "browser"))):
        issues.append("wrong playback profile, package or browser")
    if not installation_matches(record, [version, version]):
        issues.append("both offline copies must be complete")
    camera = record.get("camera", {})
    if (camera.get("audio") != 0 or camera.get("size") != [1920, 1080] or camera.get("failures") != []
            or camera.get("elapsed", 0) < 24000 or not camera.get("recordings") or not camera.get("videoFrames")):
        issues.append("missing silent fixture recording")
    phases = record.get("playback", {})
    expected = "en" if version == "v147" and case[1] == "ja" else case[1]
    size = [390, 844] if case[2] == "portrait" else [844, 390]
    taps = ["start", "stop"]
    for phase in ("before", "after"):
        state = phases.get(phase, {})
        clip = state.get("clip", {})
        if (not state.get("stored") or not clip.get("id") or clip.get("size", 0) <= 0
                or not clip.get("public") or not clip.get("local") or not clip.get("isolated")
                or clip.get("version") != version or clip.get("lang", "").split("-")[0] != expected
                or clip.get("viewport") != size or not clip.get("width") or not clip.get("height")
                or not 0 <= clip.get("at", 99) <= 0.5
                or not re.fullmatch("[a-f0-9]{64}", clip.get("sha256", ""))):
            issues.append(phase + " missing local clip or public profile")
        if not moving_video(state.get("play", {})):
            issues.append(phase + " video failed to advance continuously")
        pause = state.get("pause", {})
        if (not pause.get("paused") or pause.get("at", 0) < 3
                or abs(pause.get("now", 0) - pause.get("at", 0)) > 0.05):
            issues.append(phase + " pause not confirmed")
        picture = folder / (phase + "-playing.jpg")
        if (state.get("file") != picture.name or not re.fullmatch("[a-f0-9]{64}", state.get("sha256", ""))
                or not picture.is_file() or not picture.stat().st_size
                or verify and digest(picture.read_bytes()) != state.get("sha256")):
            issues.append(phase + " missing or changed playback screenshot")
        taps.extend(phase + "-" + key for key in ("visits", "open", "play", "pause", "close", "back"))
    for name in taps:
        tap = record.get("taps", {}).get(name, {})
        if not tap_on_time(tap):
            issues.append(name + " missed or late")
    first = phases.get("before", {}).get("clip", {})
    last = phases.get("after", {}).get("clip", {})
    if (last.get("navigation") != "reload" or not 0 < first.get("document", 0) < last.get("document", 0)
            or any(first.get(k) != last.get(k) for k in ("id", "size", "sha256"))):
        issues.append("same clip and real reload not confirmed")
    return issues


def playback_line(out, tag, role, record, folder, errors):
    cells = [tag, role]
    if record:
        cells[1] = f'[{role}]({(folder / "result.json").relative_to(out)})'
    for phase in ("before", "after"):
        state = record.get("playback", {}).get(phase, {})
        samples = state.get("play", {}).get("samples", [])
        picture = folder / (phase + "-playing.jpg")
        if samples and picture.is_file():
            duration = samples[-1].get("time", 0) - samples[0].get("time", 0)
            cells.append(f'[{duration:.2f} s, {samples[-1].get("frames", 0)} frames]({picture.relative_to(out)})')
        else:
            cells.append("missing")
    return "| " + " | ".join(cells + ["FAIL" if errors else "PASS"]) + " |"


PLAYBACK_COLUMNS = ["| Profile | Build | First play | After reload | Result |", "|---|---|---|---|---|"]


def confirmed_visit(watch, stored):
    """Match a saved, visible visit to an affirmative message, never an unconfirmed one."""
    data = watch.get("twoStep", {})
    if (watch.get("finder") != "basic" or watch.get("selected") != "basic" or
            not data.get("enabled") or data.get("finder") != "tuned" or not data.get("name")):
        return None
    for visit in data.get("visits", []):
        if (visit.get("by") != "second-finder" or visit.get("hidden", True) or
                visit.get("id") not in stored.get("keys", []) or not visit.get("clock") or
                not 0 < (visit.get("score") or 0) <= 1 or visit.get("where") not in ("photo", "frame")):
            continue
        marker = f'two-step · visit of {visit["clock"]} confirmed: {data["name"]} sees a bird '
        for event in data.get("lines", []):
            if marker in event["line"] and 0 <= event["at"] <= watch.get("elapsed", 0):
                return event["line"]
    return None


def migration_errors(row, live, version):
    if (not row.get("gpu") or row.get("errors") or
            not installation_matches(row, [live, version, version], journey=True)):
        return row.get("errors") or ["missing upgrade or reload with the expected worker"]
    problems = []
    taps = row.get("taps", {})
    if (not all(tap_on_time(t) for t in taps.values()) or
            not {"start", "stop", "settings", "finder-tuned"}.issubset(taps)):
        problems.append("migration and manual selection taps")
    previous = row.get("previous", {})
    if previous.get("stored") != "tuned" or previous.get("selected") != "tuned" or previous.get("marker") is not None:
        problems.append("expected a saved unmarked tuned choice")
    for step, choice in (("upgraded", "basic"), ("chosen", "tuned"), ("reopened", "tuned")):
        state = row.get(step, {})
        if state.get("selected") != choice or state.get("stored") != choice or state.get("marker") != 1:
            problems.append(f"{step} expected {choice} with migration marker")
    watch = row.get("watch", {})
    if watch.get("failures") or not confirmed_visit(watch, row.get("stored", {})):
        problems.append("no saved tuned confirmation during basic watching")
    return problems


def needs_migration(manifest):
    return watching_finder(manifest["live"]["version"]) == "tuned" and (
        watching_finder(manifest["candidate"]["version"]) == "basic")


def migration_report(out, manifest):
    lines = ["## Finder migration", "", "| Browser | Previous | After update | Chosen | Reopened | Visit | Result |",
             "|---|---|---|---|---|---|---|"]
    failures = []
    for engine in ("webkit", "chromium"):
        path = out / "migration" / engine / "result.json"
        if not path.is_file():
            failures.append(f"{engine} missing finder migration evidence")
            continue
        row = json.loads(path.read_text())
        issues = migration_errors(row, manifest["live"]["version"], manifest["candidate"]["version"])
        if not (path.parent / "chosen.jpg").is_file():
            issues.append("missing Settings evidence")
        failures.extend(f"{engine} {issue}" for issue in issues)
        states = " | ".join(row.get(step, {}).get("selected", "–") for step in
                            ("previous", "upgraded", "chosen", "reopened"))
        proof = confirmed_visit(row.get("watch", {}), row.get("stored", {})) or "missing"
        lines.append(f'| [{engine}]({path.relative_to(out)}) | {states} | {proof} | {"FAIL" if issues else "PASS"} |')
    return lines, failures


def collision_pairs(manifest):
    entries = prior_sites(manifest)
    return [(a, b) for a, b in itertools.permutations(entries, 2)
            if entries[a]["version"] == entries[b]["version"] and entries[a]["page"] != entries[b]["page"]]


def collision_errors(row, manifest):
    pairs = collision_pairs(manifest)
    packages = prior_sites(manifest)
    target = manifest["candidate"]
    tests = row.get("collisions", [])
    versions = [v for a, _ in pairs for v in [packages[a]["version"], *([target["version"]] * 3)]]
    if (not row.get("gpu") or row.get("errors") or len(tests) != len(pairs) or
            not installation_matches(row, versions, journey=True)):
        return row.get("errors") or ["missing collision or recovery with the expected workers"]

    def controlled(state, version, marker):
        sw = state.get("controller") or {}
        return (state.get("version") == version and state.get("sameWorker") and state.get("marker") == marker
                and sw.get("whole") is True and sw.get("version") == "pajaritos-" + version)

    problems = []
    for i, ((a, b), test) in enumerate(zip(pairs, tests)):
        held, incoming = packages[a], packages[b]
        start = held["version"]
        key = "pajaritos-" + start
        reason = f"{key} is already saved with another page: a release needs a higher number"
        prefix = f"{a} then {b}"
        if (test.get("held") != held["page"] or test.get("rejected") != incoming["page"] or
                test.get("attempts") != [{"version": key, "reason": reason}] * 4 or
                not all(controlled(test.get(k, {}), start, held["page"]) for k in ("before", "kept"))):
            problems.append(f"{prefix} did not reject all four conflicts and preserve the saved release")
        waiting = test.get("pending", {})
        if (not test.get("alive") or waiting.get("waiting") != "installed" or
                not controlled(waiting, start, target["page"]) or
                not all(tap_on_time(row.get("taps", {}).get(f"{i}-{k}", {})) for k in ("start", "stop"))):
            problems.append(f"{prefix} update interrupted watching or failed to wait")
        recovery = test.get("recovery", [])
        if len(recovery) != 3:
            problems.append(f"{prefix} missing reloads")
        for n, reload in enumerate(recovery):
            if (not controlled(reload.get("state", {}), target["version"], target["page"]) or
                    reload.get("online") is not (n < 2) or (n == 2 and not reload.get("fromWorker")) or
                    reload.get("finder", {}).get("selected") != watching_finder(target["version"])):
                problems.append(f"{prefix} invalid recovery on reload {n+1}")
    return problems


def collision_report(out, manifest):
    lines = ["## Reused version number", "",
             "Four rejected checks while watching must preserve the saved release. The candidate must wait",
             "for Stop and work on both online reloads and from the offline worker in the same tab.", "",
             "| Browser | Held page | Rejected page | Errors | Watching | Before manual reload | Reloads | Browser result |",
             "|---|---|---|---|---|---|---|---|"]
    failures = []
    for engine in ("webkit", "chromium"):
        path = out / "collision" / engine / "result.json"
        if not path.is_file():
            failures.append(f"{engine} missing collision recovery evidence")
            continue
        row = json.loads(path.read_text())
        issues = collision_errors(row, manifest)
        failures.extend(f"{engine} {issue}" for issue in issues)
        for test in row.get("collisions", []):
            lines.append(f'| [{engine}]({path.relative_to(out)}) | {test["held"][:8]} | '
                         f'{test.get("rejected", "")[:8]} | {len(test["attempts"])}/4 | '
                         f'{test.get("pending", {}).get("version", "–")} | {test.get("stopped", {}).get("version", "–")} | '
                         f'{len(test["recovery"])}/3 | {"FAIL" if issues else "PASS"} |')
    return lines, failures


def timing_checks(row, references, failed, expected="tuned"):
    watch = row.get("watch", {})
    previous = references[-1] if references else None
    if watch.get("elapsed", 0) < 180000 or not watch.get("beats") or not watch.get("frames") or stall(row) > 1000:
        failed["Stalls"].append(f"{stall(row):.1f} ms or missing heartbeat/frames")
    for ref in references:
        if (not stall(ref) or ref.get("watch", {}).get("elapsed", 0) < 180000
                or stall(row) > 1.2 * stall(ref)):
            failed["Stalls"].append(f'{stall(row):.1f} vs {ref.get("role", "?")} {stall(ref):.1f} ms')
    looks = look_time(row)
    if (looks is None or watch.get("finder") != expected or watch.get("selected", expected) != expected
            or watch.get("elapsed", 0) < 180000
            or watch.get("lookSource") != ("_diag" if row.get("journey") else "currentFinderDuty.report()")):
        failed["Looks"].append(f"missing three {expected} finder reports or wrong finder")
    elif previous is not None:
        base = look_time(previous)
        if base is None or looks > 1.2 * base:
            failed["Looks"].append(f"{looks:.1f} vs {base or 0:.1f} ms/look")
    heap = row.get("heap", {})
    if (watch.get("elapsed", 0) < 180000 or not heap.get("bytes")
            or not row.get("initialHeap", {}).get("bytes")):
        failed["Heap"].append(row.get("heapError") or row.get("initialHeapError", "missing heap measurement"))
    elif previous is not None:
        base = previous.get("heap", {})
        if heap["source"] != base.get("source") or heap["bytes"] > 1.2 * base.get("bytes", 0):
            failed["Heap"].append(f'{heap["bytes"]} vs {base.get("bytes")} bytes')


def public_sequence(record):
    """Confirm the first public actions and the 180-second interval on the same document clock."""
    taps = record.get("taps", {})
    camera = record.get("camera", {})
    errors = [record["publicError"]] if record.get("publicError") else []
    sequence = ["start", "stop", "settings", "watch"]
    if list(taps)[:4] != sequence:
        errors.append("expected Start, Stop, first Settings and Back in order")
    times = []
    for action in sequence:
        tap = taps.get(action, {})
        times.append(tap.get("effect", {}).get("touch", {}).get("ms", 0))
        if issue := tap_issue(action, tap):
            errors.append(issue)
    began = camera.get("began", 0)
    elapsed = camera.get("elapsed", 0)
    if not (0 < times[0] <= began and elapsed >= 180000 and
            began + elapsed <= times[1] + 0.01 and times[1] < times[2] < times[3]):
        errors.append("public touch timing or three-minute watch unconfirmed")
    if (not camera.get("videoFrames") or camera.get("videoGap", 1001) > 1000
            or camera.get("failures") != [] or camera.get("audio") != 0 or camera.get("size") != [1920, 1080]):
        errors.append("public camera watch interrupted")
    return errors


def public_line(out, tag, role, record, folder, errors):
    times = record.get("taps", {})
    camera = record.get("camera", {})
    cells = [tag, f'[{role}]({(folder / "result.json").relative_to(out)})', f'{camera.get("elapsed", 0) / 1000:.1f}']
    cells += [f'{times.get(k, {}).get("ms", 0):.1f}' for k in ("stop", "settings", "watch")]
    cells += [f'{camera.get("heartbeat", 0):.1f} / {camera.get("raf", 0):.1f}',
              f'{look_time(record) or 0:.1f}', f'{record.get("heap", {}).get("bytes", 0) / 1048576:.1f}',
              "FAIL" if errors else "PASS"]
    return "| " + " | ".join(cells) + " |"


def grade(role, row, references, expected="tuned"):
    """Compare only matching browser, viewport, language and fixture cells."""
    failed = {name: [] for name in CHECKS}
    watch = row.get("watch", {})
    previous = references[-1] if references else None
    for reason in row.get("errors", []):
        failed["Taps"].append(reason.splitlines()[0])
    if watch.get("elapsed", 0) < 180000 or not watch.get("videoFrames") or watch.get("failures"):
        failed["Taps"].extend(watch.get("failures") or ["incomplete 180 s watch"])
    if watch.get("size") != [1920, 1080] or watch.get("videoGap", 0) > 1000:
        failed["Taps"].append("camera resolution mismatch or video paused over 1 s")
    if not row.get("gpu") or not row.get("startup", {}).get("isolated"):
        failed["Taps"].append("hardware GPU or site isolation not verified")
    if not installation_matches(row, [row.get("startup", {}).get("version", "")], row.get("journey")):
        failed["Startup"].append("complete offline copy not confirmed")
    if any((row.get("browser"), row.get("gpu")) != (ref.get("browser"), ref.get("gpu")) for ref in references):
        failed["Taps"].append("different browser build or GPU from reference")
    actions = ["start", "stop", "settings", "watch"]
    if row.get("journey"):
        if expected == "basic" and not confirmed_visit(watch, row.get("visitsBefore", {})):
            failed["Looks"].append("no matching tuned confirmation in log and saved visits")
        failed["Overlap"].extend(overlap_errors(row))
        failed["Taps"].extend(missing_visits(row))
        actions += ["active-settings", "active-back", "restart", "visits", "visit"]
        if not any(s["name"] == "resumed" and s.get("cleared") for s in row.get("steps", [])):
            failed["Taps"].append("no automatic resume")
        if not watch.get("recordings") or not any(s["name"] == "visit" for s in row.get("steps", [])):
            failed["Taps"].append("visit did not load")
    for action in actions:
        tap = row.get("taps", {}).get(action, {})
        if issue := tap_issue(action, tap):
            failed["Taps"].append(issue)
    if not tap_on_time(row.get("taps", {}).get("start", {})):
        failed["Startup"].append("watch button did not respond")
    failed["Startup"].extend(visual_errors(row, previous))
    timing_checks(row, references, failed, expected)
    return {k: v for k, v in failed.items() if v}


def screen_plan(sources, target, offline):
    installs, phases = [target], ["fresh"]
    if offline:
        installs.append(target)
        phases.append("fresh-offline")
    for source in sources:
        installs.extend([source.split("-", 1)[0], target, target])
        phases.extend([f"{source}-reload-1", f"{source}-reload-2"])
        if offline:
            installs.append(target)
            phases.append(source + "-offline")
    return installs, phases


def screen_grade(row, sources, expected=None, offline=False):
    phases = {s["phase"]: s for s in row.get("screens", [])}
    problems = {}
    if errors := overlap_errors(row, phases.values()):
        problems["Overlap"] = errors
    target = expected or phases.get("fresh", {}).get("version", "")
    installs, required = screen_plan(sources, target, offline)
    if not installation_matches(row, installs):
        problems["Update" if sources else "Screens"] = ["missing or mismatched offline worker responses"]
    if [p["phase"] for p in row.get("screens", [])] != required:
        problems.setdefault("Update" if sources else "Screens", []).append("missing or reordered screen checks")
    if offline:
        for source in sources:
            previous = row.get("preUpgrade", {}).get(source, {})
            choice = watching_finder(source.split("-", 1)[0])
            if any(previous.get(key) != choice for key in ("stored", "initial", "selected")):
                problems.setdefault("Update", []).append(f"{source} saved choice not verified")
    for name in required:
        phase = phases.get(name, {})
        reasons = [f'{name} {f["what"]} {", ".join(f.get("toasts", [])) or f["error"].splitlines()[0]}'
                   for f in phase.get("failures", [])]
        if phase.get("version") != target or len({e["what"] for e in phase.get("entries", [])}) != 18:
            reasons.append(f"{name} incomplete")
        if offline and watching_finder(target) == "basic":
            model = phase.get("finder", {})
            if model.get("selected") != "basic" or model.get("running") != "basic":
                reasons.append(f"{name} not watching with basic")
            if name == "fresh" and model.get("initial") is not None:
                reasons.append("fresh profile had a seeded finder")
            if not name.startswith("fresh") and (model.get("stored") != "basic" or model.get("marker") != 1):
                reasons.append(f"{name} finder migration was not saved")
        if name.endswith("-offline"):
            proof = dict(online=False, controlled=True, version=target, path="/app/", fromWorker=True)
            if row.get("offline", {}).get(name) != proof:
                reasons.append(f"{name} not served by the saved worker while offline")
        if reasons:
            problems.setdefault("Screens" if name.startswith("fresh") else "Update", []).extend(reasons)
    if row.get("errors"):
        problems.setdefault("Update" if sources else "Screens", []).extend(row["errors"])
    return problems


def write_json(path, obj):
    pending = path.with_suffix(".tmp")
    pending.write_text(json.dumps(obj, ensure_ascii=False, indent=2) + "\n")
    pending.replace(path)


def source_names(manifest, index):
    names = [manifest[r]["version"] for r in ROLES[:index]]
    if index == 2:
        for cached in manifest.get("cached", []):
            names.append(cached["version"] + "-" + cached["worker"][:8])
    return names


def prior_sites(manifest):
    return {"live": manifest["live"], "old": manifest["old"],
            **{f"cached-{n}": item for n, item in enumerate(manifest.get("cached", []))}}


def entry_cases(out, manifest):
    for source, package_info in prior_sites(manifest).items():
        for browser in ("webkit", "chromium"):
            yield browser, source, package_info, out / "entry" / browser / source


def viewer_fixture(lib, version):
    """The repository's four fictional phones, with the viewer's local status shape."""
    sys.path.insert(0, str(lib))
    try:
        from viewer_made_up_days import HISTORY, MadeUpStatus
    finally:
        sys.path.pop(0)
    data = MadeUpStatus([dict(v) for v in HISTORY]).answer(
        {"actual": version, "lines": [], "shots": [], "cuenta": {}},
        {"vdia": ["hoy"], "size": ["48"], "home": ["1"]})
    data.update(revision="fixture", offset=0, states={"possible": 0, "favourite": data["favs"]},
                dates={r["dia"]: r["n"] for r in data["dias"]}, newDays={}, speciesOptions=data["hoy"]["especies"],
                highlights=data["visitas"][:3])
    data["shots"] = [{k: r[k] for k in ("cam", "f", "t")} for r in data["camaras"] if r["hace"] <= 120]
    if len(data["visitas"]) != 9 or len(data["camaras"]) != 4:
        raise ValueError("unexpected viewer fixture")
    return data


def viewer_trials(out):
    for engine, delay in itertools.product(("webkit", "chromium"), (0, 45)):
        for role in ("live", "candidate"):
            yield engine, delay, role, out / "viewer" / f"{engine}-{delay}" / role


def viewer_errors(row, version, delay, folder, reference_issues=None):
    problems = list(row.get("errors", []))
    behavior = problems if reference_issues is None else reference_issues
    def number(value):
        return type(value) in (float, int) and math.isfinite(value)

    trials = row.get("openings", [])
    expected = [f"{i}-{mode}" for i in range(1, 4) for mode in ("cold", "warm")]
    if not row.get("gpu") or [r["name"] for r in trials] != expected:
        problems.append("missing GPU, cold openings or returning openings")
    for trial in trials:
        name = trial["name"]
        phone = trial.get("phone", {})
        marks = trial.get("marks", {})
        if (trial.get("incomplete") or trial.get("version") != version or phone.get("version") != version or
                trial.get("delay") != delay or not trial.get("peers") or trial.get("cards") != 4 or
                trial.get("worker") != "https://pajaritos.test/app/multivista/sw.js" or
                phone.get("media") or phone.get("peers") or
                trial.get("media") or trial.get("hidden", True)):
            problems.append(name + " wrong page, viewer worker, media or session")
        if phone.get("faults") or trial.get("faults") or trial.get("exceptions"):
            behavior.append(name + " viewer exception")
        if (not trial.get("trusted") or not number(trial.get("ms")) or trial["ms"] <= 0 or
                not all(trial.get(k, {}).get("ok") for k in ("more", "point", "settings"))):
            problems.append(name + " viewer link or Settings tap")
        elif trial["ms"] > 500:
            behavior.append(name + " viewer Settings exceeded 500 ms")
        keys = ("shell", "control", "statusReply", "image", "imageReply", "cameraPhoto")
        if (not number(trial.get("offset")) or abs(trial["offset"]) >= 3000 or
                not all(number(marks.get(k)) and marks[k] > 0 for k in keys) or
                not number(marks.get("statusRequest")) or
                marks["cameraPhoto"] < marks["imageReply"] or marks["statusReply"] < marks.get("statusRequest", 0)):
            problems.append(name + " incomplete opening timing")
        scripts = trial.get("scripts", [])
        if trial.get("split") and (len(scripts) != 1 or trial.get("bundleRequests", 2) > 1 or
                                  scripts[0]["path"] != f"/app/{version}/multivista/js/viewer-ui.js"):
            problems.append(name + " missing, duplicate or stale viewer script")
        for label in (name, name + "-settings") if name.startswith("1-") else (name,):
            image = folder / f"{label}.jpg"
            if not image.is_file() or not image.stat().st_size:
                problems.append(name + " missing viewer capture " + label)
    return problems


def viewer_report(out, manifest):
    lines = ["## Multivista opening", "",
             "Each value is the median of three visits, in milliseconds from the trusted link click.",
             "A returning visit reuses the same session. The local origin delays each static response",
             "by the listed amount. Camera images require a new image reply and a rendered phone card.",
             "Both builds need complete timings. Script exceptions and slow taps fail the affected build.",
             "", "| Engine | Delay | Build | Visit | Shell | Control | Data | Visible image | Camera | Settings tap | Result |",
             "|---|---:|---|---|---:|---:|---:|---:|---:|---:|---|"]
    failures, pairs = [], {}
    for engine, delay, role, folder in viewer_trials(out):
        path = folder / "result.json"
        if not path.is_file():
            failures.append(f"{engine} {delay} {role} missing viewer evidence")
            continue
        row = json.loads(path.read_text())
        version = manifest[role]["version"]
        defects = []
        issues = viewer_errors(row, version, delay, folder, defects)
        if row.get("fixture") != manifest["viewer"]:
            issues.append("different viewer fixture")
        platform = (row.get("browser"), row.get("gpu"), row.get("fixture"))
        if role == "live":
            pairs[engine, delay] = platform
        elif platform != pairs.get((engine, delay)):
            issues.append("different browser, GPU or fixture")
        failures.extend(f"{engine} {delay} {role} {issue}" for issue in issues)
        if role == "candidate":
            failures.extend(f"{engine} {delay} {role} {issue}" for issue in defects)
        if issues:
            continue
        for mode in ("cold", "warm"):
            trials = [r for r in row["openings"] if r["name"].endswith(mode)]
            cells = [statistics.median(t["marks"][n] + t["offset"] for t in trials)
                     for n in ("shell", "control", "statusReply", "image", "cameraPhoto")]
            cells.append(statistics.median(t["ms"] for t in trials))
            image = folder.relative_to(out) / f"1-{mode}.jpg"
            notes = [d for d in defects if "-" + mode + " " in d]
            status = "FAIL " + ", ".join(notes) if notes else "PASS"
            lines.append(f'| {engine} | {delay} | [{version}]({path.relative_to(out)}) | [{mode}]({image}) | '
                         + " | ".join(f"{n:.1f}" for n in cells) + f" | {status} |")
    return lines, failures


def site_inputs(roots, cached, manifest):
    """Use the real route configuration and the same built assets as the release."""
    import tomllib
    sites, fingerprints = {}, {}
    folders = {**roots, **{f"cached-{n}": p for n, p in enumerate(cached)}}
    for role, identity in {**prior_sites(manifest), "candidate": manifest["candidate"]}.items():
        app = folders[role]
        if app.parent.name != "dist" and role != "candidate":
            app = app.parent / "landing/dist/app"
            if package(app) != identity:
                raise ValueError("the saved site and app package differ for " + role)
        dist, worker = app.parent, app.parent.parent / "worker"
        config = worker / "wrangler.toml"
        if not config.is_file() or app.name != "app":
            raise ValueError(f"--site needs {role} at landing/dist/app with its Worker")
        spec = tomllib.loads(config.read_text())
        if (worker / spec["assets"]["directory"]).resolve() != dist:
            raise ValueError("the Worker serves a different build")
        sites[role] = dict(dir=str(worker), config=spec, version=identity["version"],
                           removed=manifest["contracts"].get(role, {}).get("removed", []))
        files = [config, worker / "package-lock.json"]
        files += [p for p in (worker / "src").rglob("*") if p.is_file()]
        # Include the online viewer and the release checksums as well as the
        # offline app. This also pins the exact site used for a gate replay.
        files += [p for p in dist.rglob("*") if p.is_file()]
        fingerprints[role] = digest(json.dumps({
            str(p.relative_to(dist.parent)): digest(p.read_bytes()) for p in files
        }, sort_keys=True).encode())
    deps = Path(os.environ.get("GATE_NODE_MODULES", Path(sites["candidate"]["dir"]) / "node_modules")).resolve()
    locked = json.loads((Path(sites["candidate"]["dir"]) / "package-lock.json").read_text())["packages"]
    for name in ("esbuild", "miniflare", "workerd"):
        version = json.loads((deps / name / "package.json").read_text())["version"]
        if version != locked["node_modules/" + name]["version"]:
            raise ValueError(f"{name} must match the Worker lockfile")
        fingerprints[name] = version
    page = (roots["candidate"] / "index.html").read_text()
    fingerprints["controls"] = dict(downloads='id="more-downloads-tab"' in page, countries='id="country-find"' in page)
    if fingerprints["controls"]["downloads"]:
        catalog = json.loads((roots["candidate"].parent / "downloads/available.json").read_text())
        files = catalog["files"]
        fingerprints["downloads"] = dict(version=catalog.get("version"), files=len(files),
                                         available=sorted({f["platform"] for f in files if f.get("name")}))
    return sites, str(deps), fingerprints


def entry_report(out, manifest):
    lines = ["## Site entry", "", "| Browser | Entry | Time | Destination |",
             "|---|---|---|---|"]
    passed = True
    for browser, source, package_info, folder in entry_cases(out, manifest):
        engine = f'{browser} {package_info["version"]} {package_info["worker"][:8]}'
        record = folder / "result.json"
        row = json.loads(record.read_text()) if record.exists() else {}
        steps = row.get("entry", [])
        valid = bool(row.get("gpu")) and not row.get("errors") and (folder / "previous-root.jpg").is_file()
        valid &= [s["name"] for s in steps] == list(ENTRY_STEPS)
        target = manifest["candidate"]["version"]
        has_flags = bool(manifest["candidate"].get("flags"))
        installs = [target] * (2 if has_flags else 1) + ([package_info["version"]] + [target] * 3) * 2
        valid &= installation_matches(row, installs) and has_flags == ("flags" in row)
        guard = row.get("reloadLimit", {})
        opened = row.get("taps", {}).get("blocked-settings", {})
        proof = folder / "blocked-settings.jpg"
        valid &= (len(guard.get("navigations", [])) == 2 and guard.get("blocked") == 2
                  and guard.get("served") == package_info["version"] and proof.is_file()
                  and opened.get("ms", 501) <= 500 and opened.get("effect", {}).get("touch", {}).get("ok", False))
        if proof.is_file() and "ms" in opened:
            lines.append(f'| {engine} | [Blocked counter]({proof.relative_to(out)}) | {opened["ms"]:.0f} ms | Settings |')
        for method in ("root", "link"):
            lookups = row.get("lookups", {}).get(method, {})
            valid &= lookups.get("count", 0) > 0 and lookups.get("missing") == []
        for kind, enabled in manifest["site"]["controls"].items():
            if not enabled:
                continue
            for step in ("fresh-root", "cached-root", "app-link"):
                action = "downloads" if kind == "downloads" else "country"
                file = folder / f"{step}-{action}.jpg"
                item = row.get(kind, {}).get(step)
                valid &= bool(item) and file.is_file()
                if not item:
                    continue
                if kind == "downloads":
                    expected = manifest["site"]["downloads"]
                    valid &= all(item.get(k) == v for k, v in expected.items())
                    links = item.get("platforms", [])
                    valid &= sorted(a["id"] for a in links) == ["linux", "mac", "windows"]
                    for link in links:
                        text = "Descargar" if link["id"] in expected["available"] else "Próximamente"
                        valid &= link["href"] == "https://pajaritos.app/downloads/" and link["label"] == text
                    label = f'{item["files"]} files {item.get("version", "")}'
                else:
                    valid &= (item.get("active") == "country-option-US" and item.get("selected") == "US"
                              and item.get("match") == "CA")
                    label = f'{item["count"]} options, Enter → {item.get("selected", "?")}'
                lines.append(f'| {engine} | [{step} {action}]({file.relative_to(out)}) | | {label} |')
        if "flags" in row:
            states = row["flags"]
            valid &= (len(states) == 2 and states[0]["debug"] != states[1]["debug"]
                      and states[0]["version"] == states[1]["version"])
            changes = " → ".join("on" if s["debug"] else "off" for s in states)
            lines.append(f"| {engine} | Same-version debug flag | | {changes} |")
        if "rootUpdate" in row:
            event = row["rootUpdate"]
            valid &= (browser == "webkit" and event.get("from") == "https://pajaritos.test/app/"
                      and bool(re.fullmatch(r"Provisional navigation cancel+ed\.?", event.get("reason", ""), re.I))
                      and bool(re.fullmatch(r"https://pajaritos\.test/app/\?r=[a-z0-9]+", event.get("target", "")))
                      and event.get("status") == 200 and event.get("fromWorker") is True
                      and event.get("sha256") == manifest["candidate"]["page"])
            lines.append(f'| {engine} | Automatic replacement after cancelled root | '
                         f'{event.get("ms",0):.0f} ms | {event.get("target","?")} |')
        for sample in row.get("transitions", []):
            state = sample["state"]
            page = state.get("version", "?")
            worker = (state.get("controller") or {}).get("version", "no response")
            activity = "updating" if state.get("updating") else "waiting for confirmation"
            lines.append(f'| {engine} | {sample["name"]} {activity} | {sample["wait"]} ms | {page} / {worker} |')
        for s in steps:
            name = s["name"]
            image = folder / (name + ".jpg")
            valid &= (image.is_file() and image.stat().st_size > 0 and s["public"] and s["isolated"]
                      and s.get("version") == target and s.get("scope") == "https://pajaritos.test/app/"
                      and s["watch"]["ok"] and s["path"] == "/app/" and not s["tracking"]
                      and not s["policy"] and (name == "fresh-root" or s["oldStorage"] == "saved")
                      and (name != "offline-app" or s["fromWorker"]))
            for action in ("settings", "back"):
                tap = row.get("taps", {}).get(f"{name}-{action}", {})
                valid &= tap.get("ms", 501) <= 500 and tap.get("effect", {}).get("touch", {}).get("ok", False)
            lines.append(f'| {engine} | [{name}]({image.relative_to(out)}) | {s["ms"]:.0f} ms | {s["path"]} |')
        label = "PASS" if valid else "FAIL"
        reason = " ".join(s.splitlines()[0] for s in row.get("errors", []))
        lines.append(f'| {engine} | [{label}]({record.relative_to(out)}) | | {reason} |')
        passed &= valid
    return passed, lines


def report(out, manifest, verify_images=False):
    historical = "archive" in manifest
    roles = ("old", "archive") if historical else ROLES
    totals = {r: {c: 0 for c in CHECKS} for r in roles}
    primary = ("stop", "settings", "watch")
    controls = primary + (("active-settings", "active-back") if manifest["journey"] else ())
    hits = {r: dict.fromkeys(controls, 0) for r in roles}
    details, failures, steps, upgrades, images, playback = [], [], [], [], [], []
    direct = []
    complete = True
    for case in MATRIX:
        tag = "-".join(case)
        refs, public_refs = [], []
        for i, role in enumerate(roles):
            path = out / tag / role / "result.json"
            row = json.loads(path.read_text()) if path.exists() else {}
            screen_path = path.parent / "screens" / "result.json"
            public = json.loads(screen_path.read_text()) if screen_path.exists() else {}
            expected = watching_finder(manifest[role]["version"])
            issues = grade(role, row, refs, expected) if row else {c:["missing"] for c in CHECKS[:-3]}
            if row.get("watch", {}).get("elapsed", 0) >= 180000:
                for key in controls:
                    t = row.get("taps", {}).get(key, {})
                    if tap_on_time(t):
                        hits[role][key] += 1
            if row and not profile_matches(row, case, role, manifest):
                issues.setdefault("Taps", []).append("wrong profile, role, watch mode, version, locale or viewport")
                complete = False
            if capture_timing_errors(row.get("shots", [])):
                complete = False
            for shot in row.get("shots", []):
                file = path.parent / f'{shot["ms"]}.png'
                if (not file.is_file() or not file.stat().st_size or
                        verify_images and digest(file.read_bytes()) != shot.get("sha256")):
                    issues.setdefault("Startup", []).append(f'missing or changed {file.name}')
                    complete = False
            names = source_names(manifest, i)
            offline = role == "candidate"
            version = manifest[role]["version"]
            for check, reasons in screen_grade(public, names, version, offline).items():
                issues.setdefault(check, []).extend(reasons)
            if not row or not public or len(public.get("screens", [])) != len(screen_plan(names, version, offline)[1]):
                complete = False
            if (row.get("watch", {}).get("elapsed", 0) < 180000 or not look_time(row)
                    or not row.get("heap") or not row.get("startup") or not stall(row)
                    or not installation_matches(row, [manifest[role]["version"]], row.get("journey"))):
                complete = False
            for phase in public.get("screens", []):
                latency = {e["what"]: round(e["ms"]) for e in phase["entries"]}
                values = " / ".join(str(latency.get(a, "–")) for a in ("settings", "active-settings", "stop", "paused-settings"))
                upgrades.append(f'| {tag} | {role} | {phase["phase"]} | {phase.get("lang","?")} | '
                                f'{len(latency)}/18 | {values} |')
            movie_dir = path.parent / "playback"
            movie_path = movie_dir / "result.json"
            video = json.loads(movie_path.read_text()) if movie_path.exists() else {}
            play_failures = playback_errors(video, case, role, manifest[role], movie_dir, verify_images, row)
            if play_failures:
                issues["Playback"] = play_failures
            standalone = dict(video, watch=video.get("camera", {}))
            public_issues = {name: [] for name in ("Stalls", "Looks", "Heap")}
            timing_checks(standalone, public_refs, public_issues, expected)
            for name, reasons in public_issues.items():
                if reasons:
                    issues.setdefault(name, []).extend("public " + reason for reason in reasons)
            first = public_sequence(video)
            if first:
                issues["Stop first"] = first
            if video:
                direct.append(public_line(out, tag, role, standalone, movie_dir, first))
            if (not video or video.get("camera", {}).get("elapsed", 0) < 180000 or not stall(standalone)
                    or not look_time(standalone) or not video.get("heap") or not video.get("initialHeap")):
                complete = False
            public_refs.append(standalone)
            if video or row:
                playback.append(playback_line(out, tag, role, video, movie_dir, play_failures))
            for check in CHECKS:
                totals[role][check] += int(check not in issues)
            if row or public:
                for name, messages in issues.items():
                    failures.append(f"- {tag} {role} {name} — {', '.join(messages)}")
            if row:
                start = row.get("startup", {})
                taps = row.get("taps", {})
                times = " / ".join(str(round(taps.get(t, {}).get("ms", 0))) for t in ("stop", "settings", "watch"))
                response = taps.get("start", {}).get("effect", {}).get("ms", 0)
                mb = row.get("heap", {}).get("bytes", 0) / 1048576
                before = row.get("initialHeap", {}).get("bytes", 0) / 1048576
                watch = row.get("watch", {})
                details.append(f'| {tag} | [{role}]({path.relative_to(out)}) | {start.get("lang", "?")} | {times} | '
                               f'{watch.get("heartbeat",0):.1f} / {watch.get("raf",0):.1f} | '
                               f'{look_time(row) or 0:.1f} | {start.get("paint") or 0:.0f} / '
                               f'{start.get("actionable") or 0:.0f} / {response:.0f} | {mb:.1f} ({mb-before:+.1f}) |')
                for s in row.get("shots", []):
                    file = path.parent / f'{s["ms"]}.png'
                    delta = f'{s["difference"]:.1%}' if s.get("difference") is not None else "–"
                    requested = [t["at"] for t in s.get("attempts", [])] + [s["at"]]
                    attempts = ", ".join(f"{t:.0f}" for t in requested)
                    images.append(f'| {tag} | {role} | [{s["ms"]}]({file.relative_to(out)}) | '
                                  f'{attempts} / {s["returned"]:.0f} | {delta} |')
                for f in row.get("captureFailures", []):
                    attempts = ", ".join(f'{t["at"]:.0f}' for t in f["attempts"])
                    images.append(f'| {tag} | {role} | {f["ms"]} | {attempts} / unavailable | FAIL |')
            for batch, directory in ((row, path.parent), (public, screen_path.parent)):
                for step in batch.get("steps", []):
                    image = directory.relative_to(out) / step["file"]
                    if not (out / image).is_file() or not (out / image).stat().st_size:
                        failures.append(f"- Missing step evidence {image}")
                        complete = False
                    steps.append(f'| {tag} | {role} | [{step["name"]}]({image}) | '
                                 f'{step.get("response",0):.0f} | {step["raf"]:.1f} |')
            refs.append(row)
    lines = ["| Build | " + " | ".join(CHECKS) + " |", "|---|" + "---|" * len(CHECKS)]
    success = complete and manifest["journey"] and manifest["seconds"] >= 180
    for role in roles:
        cells = []
        for name, passed in totals[role].items():
            if name == "Update" and role == "old":
                cells.append("Reference")
                continue
            if role == roles[-1]:
                success &= passed == len(MATRIX)
            cells.append("PASS" if passed == len(MATRIX) else f"FAIL {passed}/{len(MATRIX)} passed")
        label = f'{role} {manifest[role]["version"]} ({manifest[role]["worker"][:8]})'
        lines.append(f'| {label} | ' + " | ".join(cells) + " |")
    labels = ["Stop", "Settings", "Back", "Active Settings", "Active Back"]
    lines.extend(["", "| After 3 minutes | " + " | ".join(labels[:len(controls)]) + " |",
                  "|---|" + "---|" * len(controls)])
    for role in roles:
        cells = ["PASS" if n == len(MATRIX) else f"FAIL {n}/{len(MATRIX)}" for n in hits[role].values()]
        lines.append(f'| {role} {manifest[role]["version"]} | ' + " | ".join(cells) + " |")
    entry_lines, layout_lines, phone_lines, migration_lines, viewer_lines = [], [], [], [], []
    collision_lines, home_lines = [], []
    if not historical:
        layout_lines, missed = layout_report(out, manifest["candidate"]["version"])
        success &= not missed
        failures.extend("- " + item for item in missed)
        lines.extend(["", "Candidate overlap at ten sizes " + ("FAIL" if missed else "PASS")])
        phone_lines, missed = phone_report(out, manifest["candidate"]["version"])
        success &= not missed
        failures.extend("- " + item for item in missed)
        lines.extend(["", "Candidate pairing and QR " + ("FAIL" if missed else "PASS")])
        if collision_pairs(manifest):
            collision_lines, missed = collision_report(out, manifest)
            success &= not missed
            failures.extend("- " + item for item in missed)
            lines.extend(["", "Recovery after a version collision " + ("FAIL" if missed else "PASS")])
        if needs_migration(manifest):
            migration_lines, missed = migration_report(out, manifest)
            success &= not missed
            failures.extend("- " + item for item in missed)
            lines.extend(["", "Basic watching and tuned confirmation after update " + ("FAIL" if missed else "PASS")])
    if not historical and manifest.get("contracts"):
        problems = contract_failures(manifest)
        success &= not problems
        lines.extend(["", "Startup element IDs " + ("FAIL" if problems else "PASS")])
        for name, data in manifest["contracts"].items():
            count = data["required"]
            lines.append(f'- {name} {count - len(data["missing"])}/{count} unique IDs in {data["modules"]} sources')
        failures.extend("- " + item for item in problems)
    if manifest.get("site") and not historical:
        site_ok, entry_lines = entry_report(out, manifest)
        success &= site_ok
        lines.extend(["", "Candidate site entry " + ("PASS" if site_ok else "FAIL")])
    if manifest.get("viewer") and not historical:
        viewer_lines, missed = viewer_report(out, manifest)
        success &= not missed
        failures.extend("- " + item for item in missed)
        lines.extend(["", "Multivista opening " + ("FAIL" if missed else "PASS")])
    elif not historical:
        success = False
        failures.append("- A release requires --site with both packaged viewers.")
    if not historical:
        if snapshot := manifest.get("arrivals"):
            target = manifest["candidate"]["version"]
            home_lines, missed = arrival_report(snapshot, target)
            success &= not missed
            failures.extend("- " + item for item in missed)
            observed = any(target in p["rows"] for p in snapshot["phones"])
            status = "FAIL" if missed else "PASS" if observed else "baseline measured, candidate unobserved"
            lines.extend(["", "Home arrival check " + status])
        else:
            success = False
            failures.append("- A release requires local home recording evidence via --home-data.")
    summary = "\n".join(lines)
    subject = "Archived build" if historical else "Candidate"
    filename = "archive.md" if historical else "report.md"
    (out / filename).write_text("\n".join([
        "# Web watch gate", "", subject + " " + ("PASS" if success else "FAIL"), "", summary, "",
        *(["Historical comparison only. Archive is the first cached package in the manifest.",
           "Compare its watch metrics and startup images with the old release.", ""] if historical else []),
        "Each check requires all 12 profiles. Release requires complete reference data and a passing candidate.",
        "A reproduced defect on an older build does not veto a fixed release.",
        "Taps covers the entire journey. The detail table separates Stop, Settings and Back.",
        "Stop first checks a fresh standalone watch where Settings cannot be warm from the paired journey.",
        "Stalls, Looks and Heap each require both long watches to pass against their matching references.",
        "The second table counts each paired control independently, including trusted touch and click delivery.",
        "A failed fraction gives the number of passing profiles. Unmeasured controls count as failures.",
        "The visit inventory compares saved keys and reloaded clip sizes across automatic resume.",
        "v147 has no Japanese translation. Its Japanese device profile uses the English fallback.",
        "The old release is the reference. Live compares with old. Candidate stalls compare with both,",
        "other candidate comparisons use live. Limits are 500 ms per tap, 1000 ms per gap and 20% growth",
        "in maximum gap, weighted mean ms/look or JS heap. Startup PNGs are retained for review.",
        "Overlap checks the visible center of every button in active Settings, on return to Watch",
        "and in Visits before and after scrolling to the first recording. No save or delete is invoked.",
        "If the preview overlaps a clear button, the gate also tests the intersection for a blocked edge.",
        "Visit actions also test both ends of their horizontal midline for interference while scrolling.",
        "A separate active camera test uses a fresh profile with ten synthetic visits per engine.",
        "It inspects every whole CSS pixel across each action, the photo controls, camera selector",
        "and device test. Each preview return must work by touch. The fixture never accesses a real camera.",
        "The candidate must complete the same tabs and camera actions after a fully offline reload",
        "on both fresh and upgraded profiles. Each upgraded profile first completes two online reloads.",
        "Pairing uses a synthetic computer with genuine app requests. QR cancellation preserves the bird",
        "track while a separate video stream displays a non-join QR. For delayed scanner imports only,",
        "registration is denied so the origin can hold the lazy module until a newer tap takes effect.",
        "Fresh watches use the shipping finder. An upgrade starts from the old saved choice. From v149.1",
        "the gate expects basic watching and checks the paired log against a visible visit confirmed by",
        "the tuned second finder. A later deliberate choice must survive another reload.",
        "The buttons field records center hits and the coordinates of any extra edge hit.",
        "The watch field retains up to 100 slow frames, camera events and the recording throttle state.",
        "Event times are relative to watch sampling. Diagnostic log time is when the line was received.",
        "Paint uses Paint Timing or the first visible animation frame. Ready means the cold button accepts a hit.",
        "Response is the first confirmed effect of a real Start tap on the next load. Times are milliseconds.",
        "The screenshot times include each request and the final return relative to navigation commit.",
        "Only a rejected 0 ms surface request in Chromium can retry, at most twice before 80 ms.",
        "The first three requests must return within the first second. Late evidence fails startup.",
        "Final verification rechecks the SHA-256 of each first-second image.",
        "Zero in the detail table means absent data. [Build hashes and test environment](manifest.json)",
        "", *entry_lines, "", *layout_lines, "", *phone_lines, "", *migration_lines, "", *collision_lines, "",
        *viewer_lines, "", *home_lines, "",
        "| Profile | Build | UI | Stop / Settings / Back | Heartbeat / rAF | Look | Paint / Ready / Response | Heap MiB (change) |",
        "|---|---|---|---|---|---|---|---|", *details, "", "## Findings", "", *failures, "",
        "## Public watch with Stop first", "",
        "The first action after three minutes is Stop. The next two are the first Settings tap and Back.",
        "The camera stays on through the final clip write. The sequence column grades input and watch continuity.",
        "The other checks compare each watch against the same kind of reference watch.", "",
        "| Profile | Build | Seconds | Stop | Settings | Back | Heartbeat / rAF | ms/look | Heap MiB | Sequence |",
        "|---|---|---|---|---|---|---|---|---|---|", *direct, "",
        "## Continuous public playback", "",
        "A separate public watch records a silent visit. A trusted Play tap must advance the same saved clip",
        "for at least three seconds before and after reload. Video frames, visible changes, media timestamps,",
        "clip identity, control response and pause are checked independently.", "", *PLAYBACK_COLUMNS, *playback, "",
        "## Cached and fresh entries", "", "| Profile | Build | Phase | UI | Passed | Settings / Active / Stop / Paused |",
        "|---|---|---|---|---|---|", *upgrades, "", "## First second", "",
        "| Profile | Build | Target | Requested / Returned | Changed pixels |", "|---|---|---|---|---|", *images, "",
        "## Steps", "", "| Profile | Build | Evidence | Response | Max frame gap |",
        "|---|---|---|---|---|", *steps, ""
    ]))
    return success, summary


def test_certificate():
    with tempfile.TemporaryDirectory() as temp:
        key, cert = Path(temp) / "key.pem", Path(temp) / "cert.pem"
        subprocess.run(["openssl", "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1",
                        "-subj", "/CN=pajaritos.test", "-keyout", str(key), "-out", str(cert)],
                       check=True, capture_output=True)
        return dict(key=key.read_text(), cert=cert.read_text())


def measure(config):
    config["tls"] = test_certificate()
    node = os.environ.get("PLAYWRIGHT_NODEJS_PATH") or Path(config["driver"]).parent / "node"
    env = dict(os.environ, PW_TEST_SCREENSHOT_NO_FONTS_READY="1")
    if config["engine"] == "webkit" and env.get("GATE_WEBKIT_PATH"):
        env["PLAYWRIGHT_BROWSERS_PATH"] = env["GATE_WEBKIT_PATH"]
    log = Path(config["output"]) / "stages.log"
    with log.open("w") as stream:
        proc = subprocess.Popen([node, "-e", BROWSER], env=env, start_new_session=True, text=True,
                                stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=stream)
    try:
        stdout, _ = proc.communicate(json.dumps(config), timeout=config["seconds"] + 330)
    except (subprocess.TimeoutExpired, KeyboardInterrupt) as exc:
        os.killpg(proc.pid, signal.SIGTERM)
        try:
            proc.wait(timeout=8)
        except subprocess.TimeoutExpired:
            os.killpg(proc.pid, signal.SIGKILL)
            proc.wait()
        if isinstance(exc, KeyboardInterrupt):
            raise
        return {"errors": ["browser or page unresponsive beyond watchdog"]}
    if proc.returncode or not stdout.strip():
        return {"errors": [f"driver exited {proc.returncode} {log.read_text()[-700:]}"]}
    return json.loads(stdout.splitlines()[-1])


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    for role in ROLES:
        parser.add_argument("--" + role, type=Path)
    parser.add_argument("--out", required=True, type=Path)
    parser.add_argument("--home-data", type=Path, help="local Multivista folder with diag.log and videos/")
    parser.add_argument("--home-only", action="store_true", help="read only home metadata for the listed versions")
    parser.add_argument("--home-versions", nargs="+", help="ordered releases for the standalone field check")
    parser.add_argument("--cached", type=Path, action="append", default=[],
                        help="additional offline build to upgrade to the candidate")
    parser.add_argument("--compare-cached", action="store_true",
                        help="after the gate, compare the first cached build with the old baseline")
    parser.add_argument("--resume", action="store_true")
    parser.add_argument("--verify", action="store_true", help="recheck completed evidence and live digests before release")
    parser.add_argument("--case", choices=["-".join(case) for case in MATRIX])
    parser.add_argument("--only", choices=ROLES)
    parser.add_argument("--probe", action="store_true", help="short harness check, never a release PASS")
    parser.add_argument("--quiet", action="store_true", help="standalone 1080p reproduction without a bird")
    parser.add_argument("--public", action="store_true", help="standalone public mode without home auto-resume")
    parser.add_argument("--playback-only", action="store_true", help="independent public clip diagnostic only")
    parser.add_argument("--screens-only", action="store_true", help="run public entry and cached update checks first")
    parser.add_argument("--site", action="store_true", help="require root, cached origin, old and offline links")
    parser.add_argument("--entry-only", action="store_true", help="check both local Workers before the watch matrix")
    parser.add_argument("--preflight", action="store_true", help="verify package inputs without a browser")
    args = parser.parse_args()
    os.umask(0o077)
    if args.home_only:
        if not args.home_data or not args.home_versions or any(getattr(args, r) for r in ROLES) or any((
                args.resume, args.verify, args.compare_cached, args.entry_only, args.playback_only, args.screens_only,
                args.site, args.probe, args.preflight, args.case, args.only, args.quiet, args.public, args.cached)):
            parser.error("use --home-only with just --home-data, --home-versions and --out")
        if args.home_versions != sorted(set(args.home_versions), key=version_key):
            parser.error("use distinct versions from oldest to newest")
        snapshot = arrival_snapshot(args.home_data, args.home_versions)
        target = args.home_versions[-1]
        lines, failures = arrival_report(snapshot, target)
        observed = any(target in p["rows"] for p in snapshot["phones"])
        status = "FAIL" if failures else "PASS" if observed else "UNOBSERVED"
        if args.out.exists() and any(args.out.iterdir()):
            parser.error("provide an empty directory for a new field snapshot")
        args.out.mkdir(parents=True, exist_ok=True)
        write_json(args.out / "arrivals.json", snapshot)
        (args.out / "arrivals.md").write_text("\n".join(
            ["# Field check for " + target, "", status, "", *lines, "", *failures, ""]))
        print("\n".join(lines), "\nFIELD CHECK", status, args.out / "arrivals.md")
        return 1 if failures else 0 if observed else 2
    if args.home_versions or not all(getattr(args, r) for r in ROLES):
        parser.error("supply --old, --live and --candidate. --home-versions is for --home-only")
    if args.playback_only and (args.compare_cached or args.verify or args.screens_only or args.entry_only
                               or args.preflight or args.probe or args.quiet):
        parser.error("--playback-only is a separate diagnostic. Use --resume to verify an existing trial.")
    if args.compare_cached and (not args.cached or args.only or args.entry_only or args.preflight or args.probe):
        parser.error("--compare-cached requires a completed baseline and --cached")
    if args.verify and (args.resume or args.preflight or args.probe or args.screens_only or args.case
                        or args.only or args.entry_only):
        parser.error("--verify requires the complete release run")
    import playwright
    driver = Path(playwright.__file__).resolve().parent / "driver" / "package"
    if os.getpriority(os.PRIO_PROCESS, 0) < 10:
        os.setpriority(os.PRIO_PROCESS, 0, 10)
    roots = {role: getattr(args, role).resolve() for role in ROLES}
    live_check(roots["live"])
    manifest = {role: package(root) for role, root in roots.items()}
    if len({m["photo"] for m in manifest.values()}) != 1:
        raise ValueError("camera photos are different")
    versions = [version_key(manifest[r]["version"]) for r in ROLES]
    if not versions[0] < versions[1] < versions[2]:
        raise ValueError("expected old < live < candidate, provide versioned packages")
    cached = [p.resolve() for p in args.cached]
    manifest["cached"] = [package(root) for root in cached]
    if any(version_key(m["version"]) >= versions[2] for m in manifest["cached"]):
        raise ValueError("cached versions must predate the candidate")
    manifest.update(script=digest(Path(__file__).read_bytes()), machine=platform.node(),
                    playwright=json.loads((driver / "package.json").read_text())["version"],
                    seconds=24 if args.probe else 182, live_url=LIVE, quiet=args.quiet,
                    journey=not args.public and not args.quiet, playback_only=args.playback_only,
                    chromium=os.environ.get("GATE_CHROMIUM_CHANNEL", "chromium"))
    manifest["contracts"] = startup_contracts(roots, cached)
    out = args.out.resolve()
    plan = out / "manifest.json"
    if args.home_data and plan.is_file() and (args.resume or args.verify or args.compare_cached):
        manifest["arrivals"] = json.loads(plan.read_text())["arrivals"]
    elif args.home_data:
        names = [s["version"] for s in [*prior_sites(manifest).values(), manifest["candidate"]]]
        manifest["arrivals"] = arrival_snapshot(args.home_data, names)
    if "arrivals" in manifest:
        _, issues = arrival_report(manifest["arrivals"], manifest["candidate"]["version"])
        print("Home recording baseline", issues or "measured", flush=True)
        if args.preflight and issues:
            return 1
    if args.site or args.entry_only:
        sites, deps, manifest["site"] = site_inputs(roots, cached, manifest)
    if args.site:
        status = out / "viewer-fixture.json"
        if status.is_file():
            viewer = json.loads(status.read_text())
        else:
            viewer = viewer_fixture(Path(__file__).resolve().parents[1] / "lib", manifest["live"]["version"])
        manifest["viewer"] = digest(json.dumps(viewer, sort_keys=True).encode())
    print("Verified", " ".join(f'{r} {manifest[r]["version"]} {manifest[r]["worker"][:12]}' for r in ROLES),
          flush=True)
    if args.preflight:
        issues = contract_failures(manifest)
        print("Startup ID check", "FAIL" if issues else "PASS", *issues, sep="\n")
        if issues:
            return 1
        return 0
    out.mkdir(parents=True, exist_ok=True)
    if plan.exists():
        if not (args.resume or args.verify or args.compare_cached) or json.loads(plan.read_text()) != manifest:
            raise ValueError("use a fresh output directory or --resume with the identical gate and builds")
    else:
        if args.verify or args.compare_cached:
            raise ValueError("no release evidence")
        if any(out.iterdir()):
            raise ValueError("expected an empty output directory")
        write_json(plan, manifest)
        if args.site:
            write_json(status, viewer)
    if args.compare_cached:
        if version_key(manifest["cached"][0]["version"]) <= versions[0]:
            raise ValueError("the archived build must be newer than the old baseline")
        manifest["archive"] = manifest["cached"][0]
        roots["archive"] = cached[0]
        for case in MATRIX:
            if not (out / "-".join(case) / "old" / "result.json").is_file():
                raise ValueError("run the old baseline first")
    if manifest.get("site") and not (args.verify or args.compare_cached or args.playback_only):
        for engine, source, package_info, folder in entry_cases(out, manifest):
            record = folder / "result.json"
            if record.exists():
                continue
            if (out / "PAUSE").exists():
                return 2
            print("Site entry", engine, source, package_info["worker"][:8], flush=True)
            folder.mkdir(parents=True, exist_ok=True)
            entry = measure(dict(entry=dict(live=sites[source],candidate=sites["candidate"]), deps=deps,
                                 driver=str(driver), root=str(roots["candidate"]), engine=engine,
                                 language="es", orientation="portrait", photo=PHOTO, screens=True,
                                 output=str(folder), seconds=180))
            write_json(record, entry)
            report(out, manifest)
            print("  ", entry.get("errors") or "entry complete", flush=True)
    if not (args.verify or args.compare_cached or args.playback_only or args.entry_only or args.case) and (
            not args.only or args.only == "candidate"):
        suites = {"layout": LAYOUT, "phone": PHONE_CASES}
        if pairs := collision_pairs(manifest):
            locations = dict(roots, **{f"cached-{n}": path for n, path in enumerate(cached)})
            suites["collision"] = [[str(locations[a]), str(locations[b])] for a, b in pairs]
        if needs_migration(manifest):
            suites["migration"] = str(roots["live"])
        for suite, engine in itertools.product(suites, ("webkit", "chromium")):
            folder = out / suite / engine
            record = folder / "result.json"
            if record.exists():
                continue
            if (out / "PAUSE").exists():
                return 2
            print(suite, engine, flush=True)
            folder.mkdir(parents=True, exist_ok=True)
            row = measure(dict(driver=str(driver), root=str(roots["candidate"]), engine=engine,
                               language="es", orientation="portrait", photo=PHOTO, screens=suite != "migration",
                               journey=suite in ("migration", "collision"), output=str(folder), seconds=180,
                               **{suite: suites[suite]}))
            write_json(record, row)
            report(out, manifest)
            if suite == "layout":
                failed = [size for size in LAYOUT if layout_errors(row, *size)]
            elif suite == "migration":
                failed = migration_errors(row, manifest["live"]["version"], manifest["candidate"]["version"])
            elif suite == "collision":
                failed = collision_errors(row, manifest)
            else:
                failed = [n for n in PHONE_CASES if phone_errors(row, n, manifest["candidate"]["version"])]
            print("  ", row.get("errors") or failed or "PASS", flush=True)
        if args.site:
            for engine, delay, role, folder in viewer_trials(out):
                record = folder / "result.json"
                if record.exists():
                    continue
                if (out / "PAUSE").exists():
                    return 2
                folder.mkdir(parents=True, exist_ok=True)
                version = manifest[role]["version"]
                print("Multivista", role, version, engine, delay, "ms", flush=True)
                site = Path(sites[role]["dir"]).parent / "dist/app"
                row = measure(dict(driver=str(driver), root=str(site), engine=engine, language="es",
                                   orientation="portrait", photo=PHOTO, screens=True, output=str(folder),
                                   viewer=dict(viewer, actual=version), delay=delay, seconds=180))
                row["fixture"] = manifest["viewer"]
                write_json(record, row)
                report(out, manifest)
                print("  ", viewer_errors(row, version, delay, folder) or "PASS", flush=True)
    for case in MATRIX:
        if args.verify or args.entry_only or args.playback_only:
            break
        tag = "-".join(case)
        if args.case and tag != args.case:
            continue
        trials = [(1, "archive")] if args.compare_cached else enumerate(ROLES)
        for i, role in trials:
            folder = out / tag / role
            record = folder / "result.json"
            if args.only and role != args.only:
                continue
            if (out / "PAUSE").exists():
                print("STOPPED after requested pause")
                return 2
            folder.mkdir(parents=True, exist_ok=True)
            options = dict(driver=str(driver),root=str(roots[role]),engine=case[0],language=case[1],
                           orientation=case[2],photo=PHOTO,shots=SHOTS)
            screen_dir = folder / "screens"
            if not (screen_dir / "result.json").exists():
                screen_dir.mkdir(exist_ok=True)
                print(time.strftime("%H:%M:%S"), tag, role, "screens", flush=True)
                upgrades = [roots[r] for r in ROLES[:i]] + (cached if role == "candidate" else [])
                names = source_names(manifest, i)
                public = measure(dict(options,output=str(screen_dir),screens=True,seconds=180,
                                      upgrades=list(map(str, upgrades)), names=names, verifyOffline=role == "candidate",
                                      expectedFinder=watching_finder(manifest[role]["version"]),
                                      previousFinders=[watching_finder(n.split("-", 1)[0]) for n in names]))
                write_json(screen_dir / "result.json",public)
                print("  ",screen_grade(public, names, manifest[role]["version"], role == "candidate") or "PASS",flush=True)
                report(out, manifest)
            if args.screens_only or record.exists():
                continue
            print(time.strftime("%H:%M:%S"), tag, role, "watch", flush=True)
            row = measure(dict(options,output=str(folder),seconds=manifest["seconds"],
                               quiet=args.quiet,journey=manifest["journey"],
                               previous=str(folder.parent / ROLES[i-1]) if i else None))
            row.update(role=role, case=tag)
            write_json(record, row)
            report(out, manifest)
            print("  ", row.get("gpu"), "gap", round(stall(row), 1), "look", look_time(row),
                  "heap", row.get("heap", row.get("heapError")), "errors", row["errors"], flush=True)
    if not (args.verify or args.screens_only or args.entry_only or args.probe):
        # Run the public watches together after the paired watches. Both
        # groups compare the same camera and order of actions across builds.
        playback_lines, playback_failures = [], []
        for case in MATRIX:
            tag = "-".join(case)
            if args.case and tag != args.case:
                continue
            for role in (("archive",) if args.compare_cached else ROLES):
                if args.only and role != args.only:
                    continue
                if (out / "PAUSE").exists():
                    return 2
                folder = out / tag / role / "playback"
                record = folder / "result.json"
                if not record.exists():
                    folder.mkdir(exist_ok=True, parents=True)
                    print(time.strftime("%H:%M:%S"), tag, role, "public playback", flush=True)
                    data = measure(dict(driver=str(driver), root=str(roots[role]), engine=case[0],
                                        language=case[1], orientation=case[2], photo=PHOTO, shots=SHOTS,
                                        output=str(folder), seconds=24 if args.playback_only else manifest["seconds"],
                                        journey=False, quiet=False, playback=True))
                    data.update(case=tag, role=role, worker=manifest[role]["worker"])
                    write_json(record, data)
                data = json.loads(record.read_text())
                bad = playback_errors(data, case, role, manifest[role], folder, True)
                playback_lines.append(playback_line(out, tag, role, data, folder, bad))
                playback_failures.extend(f"- {tag} {role} {message}" for message in bad)
                print(playback_lines[-1], *bad, flush=True)
        if args.playback_only:
            live_check(roots["live"])
            ok = bool(playback_lines) and not playback_failures
            status = "PASS" if ok else "FAIL"
            filename = out / "playback-only.md"
            filename.write_text("\n".join(["# Public playback diagnostic", "", status, "",
                "This diagnostic cannot clear a release. Each clip was recorded with the silent fixture.",
                "The same stored clip must play continuously for three seconds before and after a reload.",
                "A result links to the touch targets, time samples, video frames, media digests and pause checks.",
                "", *PLAYBACK_COLUMNS, *playback_lines, "", *playback_failures, ""]))
            print("PLAYBACK ONLY", status, filename)
            return 0 if ok else 1
    live_check(roots["live"])
    passed, summary = report(out, manifest, verify_images=True)
    print(summary)
    passed = passed and not args.probe
    print("RESULT", "PASS" if passed else "FAIL", out / ("archive.md" if args.compare_cached else "report.md"))
    return 0 if passed else 1


if __name__ == "__main__":
    try:
        sys.exit(main())
    except (OSError, ValueError, subprocess.CalledProcessError) as exc:
        sys.exit(f"RESULT FAIL {exc}")
