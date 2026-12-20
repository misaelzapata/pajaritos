// Phase summaries are carried only on existing, authorized diagnostic requests.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test, beforeEach } from "node:test";
import "./app_modules.mjs";
import { installBrowserFixture } from "./browser_fixture.mjs";
const { stored } = installBrowserFixture();
const links = JSON.parse(readFileSync(new URL("../fixtures/direct_join_links.json", import.meta.url)));
const env = await import("../../app/js/core/env.js");
const { clockMs, startupTiming, log } = await import("../../app/js/core/log.js");
const { loadFlags } = await import("../../app/js/core/flags.js");
const { joinDirectly, initJoining } = await import("../../app/js/multivista/joining.js");
const { storePairingToken } = await import("../../app/js/protocol/multivista.js");
const transport = await import("../../app/js/multivista/transport/transport.js");
const calls = [];
const session = new Map();
const marker = "pajaritos-start-after-join";
const token = "fixtureTokenNeverInLog";
function page(host, hash = "", search = "") {
  Object.assign(location, { hostname: host, origin: "https://" + host, hash, search, pathname: "/", reload() {} });
  env.initPrivateHost();
  env.initMultivistaMode();
}
beforeEach(async (t) => {
  stored.clear();
  session.clear();
  calls.length = 0;
  globalThis.sessionStorage = {
    getItem: (k) => session.get(k) ?? null,
    setItem: (k, v) => session.set(k, v),
    removeItem: (k) => session.delete(k),
  };
  globalThis.history = { state: null, replaceState() {} };
  t.mock.method(globalThis, "fetch", async (path) => {
    assert.equal(path, "flags.json");
    return Response.json({ debug: true });
  });
  await loadFlags();
  page("home.local", "", "?diag");
  transport.useTransport({
    kind: "direct",
    async fetch(path, options) {
      calls.push({ path, body: options.body });
      if (path === "_pairing/request") return Response.json({ state: "approved", token, computer: "private name" });
      if (path.startsWith("_pairing/check")) return Response.json({ state: "paired" });
      return new Response();
    },
  });
});
const drain = async () => {
  await new Promise(setImmediate);
};
test("same pairing only, short bounded summaries, no additional request", async () => {
  assert.ok(Number.isSafeInteger(clockMs()));
  startupTiming("unpaired 4 ms");
  storePairingToken("old");
  startupTiming("previous 3 ms");
  storePairingToken(token);
  log("first");
  startupTiming("a\nb");
  startupTiming("https://example.org/?s=private");
  startupTiming("x".repeat(221));
  startupTiming("scan: code read, camera restored in 20 ms");
  await drain();
  assert.equal(calls.length, 1);
  assert.match(calls[0].body, / first$/);
  log("second");
  log("third");
  await drain();
  assert.equal(calls.length, 3);
  assert.match(calls[1].body, / second · scan: code read, camera restored in 20 ms$/);
  assert.match(calls[2].body, / third$/);
  for (let i = 1; i <= 9; i++) startupTiming("phase " + i);
  log("fourth");
  await drain();
  assert.match(calls[3].body, / fourth · phase 4 · phase 5 · phase 6 · phase 7 · phase 8 · phase 9$/);
});
test("a visit's start report is delivered without a summary, which waits for the next line", async () => {
  const engineStartLine = new RegExp(
    readFileSync(new URL("../../multivista/internal/logline/events.go", import.meta.url), "utf8").match(
      /videoStart\s*=\s*regexp\.MustCompile\(`([^`]+)`\)/,
    )[1],
    "u",
  );
  storePairingToken(token);
  for (const report of ["▶ video starts", "▶ video starts · preroll 1.2 s"]) {
    calls.length = 0;
    startupTiming("direct: channel open in 532 ms (setup 300, hello 20)");
    log(report);
    log("standby: none adopted · 0");
    await drain();
    assert.equal(calls.length, 2);
    assert.ok(calls[0].body.endsWith(" " + report));
    assert.match(calls[0].body, engineStartLine);
    assert.match(calls[1].body, / standby: none adopted · 0 · direct: channel open in 532 ms \(setup 300, hello 20\)$/);
  }
});
test("public and joining pages cannot queue previous durations for a paired phone", async () => {
  storePairingToken(token);
  page("pajaritos.app");
  startupTiming("public 42 ms");
  log("not delivered");
  page("home.local", "#i=fixture", "?diag");
  assert.ok(env.IS_JOINING_LOCALLY);
  startupTiming("link 42 ms");
  page("home.local", "", "?diag");
  log("authorized");
  await drain();
  assert.equal(calls.length, 1);
  assert.match(calls[0].body, / authorized$/);
});
async function scan() {
  page("pajaritos.app", links.valid[0].link.slice(links.app.length));
  assert.ok(await joinDirectly(() => {}));
  assert.equal(calls.length, 1);
  assert.equal(calls[0].path, "_pairing/request");
  const saved = JSON.parse(session.get(marker));
  assert.deepEqual(Object.keys(saved.phases).sort(), ["approvalMs", "channelMs", "noticeMs", "pageMs"]);
  assert.equal(saved.phases.channelMs, null);
  page("pajaritos.app");
  return saved;
}
test("only successful post-QR guard contributes join timings and consumes them once", async () => {
  const saved = await scan();
  let reports = 0;
  await initJoining((paired, source, report) => {
    assert.ok(paired());
    assert.equal(source, "join");
    report(5100, 5150);
    reports++;
  }, "v149");
  assert.equal(reports, 1);
  assert.ok(!session.has(marker));
  assert.equal(calls.length, 2);
  log("start");
  await drain();
  assert.match(calls[2].body, /join: page start \d+ ms · channel unavailable · approved \d+ ms · notice \d+ ms/);
  assert.match(
    calls[2].body,
    /start after join: \d+ ms since approval · check answered at \d+ ms · guard at 5100 ms · click at 5150 ms/,
  );
  assert.ok(!calls[2].body.includes(token));
  assert.ok(!calls[2].body.includes(saved.fingerprint));
  assert.ok(!calls[2].body.includes("private name"));
  await initJoining(() => assert.fail("marker was consumed"), "v149");
});
test("untrusted phase text cannot turn session storage into a log line", async () => {
  const saved = await scan();
  saved.phases.approvalMs = "synthetic name";
  session.set(marker, JSON.stringify(saved));
  let count = 0;
  await initJoining((paired, source, report) => {
    assert.ok(paired());
    assert.equal(report, undefined);
    count++;
  }, "v149");
  assert.equal(count, 1);
  log("start");
  await drain();
  assert.match(calls.at(-1).body, / start$/);
});
