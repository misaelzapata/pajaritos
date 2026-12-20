// Use the real startup sequence with held module requests. No connection is opened in this test.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import vm from "node:vm";

const main = readFileSync(new URL("../../app/js/main.js", import.meta.url), "utf8");
const settings = readFileSync(new URL("../../app/js/state/settings.js", import.meta.url), "utf8");
const watchChoice = settings
  .slice(settings.indexOf("const FINDER_CHOICE_VERSION"), settings.indexOf("export function initStoredSettings"))
  .replace("export ", "");
const setup = main.slice(
  main.indexOf("  initHomeConnection();"),
  main.indexOf("  const reportMigrationProgress"),
);
const start = new vm.Script(
  "(async () => {" + watchChoice + setup.replaceAll("import(", "load(") + "return connection;})()",
);

for (const [mode, expected] of [
  ["public", []],
  ["direct", ["direct", "joining.js", "disconnect.js"]],
  ["invitation", ["direct", "joining.js"]],
  ["local", ["joining.js", "disconnect.js"]],
]) {
  test(mode + " startup starts only the necessary connection requests in one turn", async () => {
    const requests = [];
    let finish;
    const pending = new Promise((resolve) => {
      finish = resolve;
    });
    const load = (path) => {
      requests.push(path.split("/").at(-1));
      return pending;
    };
    const direct = mode === "direct" || mode === "invitation";
    const context = vm.createContext({
      DIRECT_HOME: direct ? {} : null,
      IS_MULTIVISTA: mode === "direct" || mode === "local",
      IS_JOINING_DIRECTLY: mode === "invitation",
      initHomeConnection() {},
      touchedDuringStartup: () => false,
      resumePending: () => false,
      initSpeciesUpdates() {},
      initTransport: () => direct && load("direct"),
      load,
    });
    const ready = start.runInContext(context);
    await new Promise(setImmediate);
    assert.deepEqual(requests.slice().sort(), [...expected].sort());
    finish({});
    await ready;
    assert.equal(requests.length, expected.length);
  });
}

for (const scenario of ["resume", "old-default", "join", "no-start", "touch", "channel-failure", "rejected-hint"]) {
  test("independent connection and local preparation before the storage lock clears " + scenario, async () => {
    const calls = [];
    const input = { value: "basic" };
    const context = vm.createContext({
      IS_MULTIVISTA: true,
      IS_JOINING_DIRECTLY: false,
      initHomeConnection() {},
      touchedDuringStartup: () => scenario === "touch",
      resumePending: () => ["resume", "old-default"].includes(scenario),
      localStorage: {
        getItem: () =>
          JSON.stringify({ finderId: "tuned", finderChoiceVersion: scenario === "old-default" ? undefined : 1 }),
      },
      $: (key) => {
        assert.equal(key, "setting-finder-id");
        return input;
      },
      initFinderSpeeds() {},
      initFinderCatalog: () => calls.push("catalog"),
      async loadFinder(show, { preparing }) {
        assert.equal(show(), false);
        assert.equal(preparing, true);
        calls.push(input.value);
        if (scenario === "rejected-hint") throw Error("cache");
      },
      async initTransport() {
        return {
          async prepare() {
            calls.push("connect");
            if (scenario === "channel-failure") throw Error("unavailable");
          },
        };
      },
      async load(path) {
        return path.endsWith("joining.js")
          ? { canPrepareCamera: (resume) => resume || ["join", "channel-failure", "rejected-hint"].includes(scenario) }
          : {};
      },
    });
    await start.runInContext(context);
    await new Promise(setImmediate);
    assert.deepEqual(
      calls,
      ["no-start", "touch"].includes(scenario)
        ? []
        : ["connect", "catalog", scenario === "old-default" ? "basic" : "tuned"],
    );
    assert.ok(
      main.indexOf("const connection =") < main.indexOf('navigator.locks.request("pajaritos-storage-migration"'),
    );
    assert.ok(main.indexOf("await connection") > main.indexOf("await openDatabase()"));
  });
}
