import test from "node:test";
import assert from "node:assert/strict";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { runInNewContext } from "node:vm";
import { apply } from "../index.js";
import { settingsFile, validSettings } from "../lib/settings.mjs";
import { PREFIX } from "../lib/settings-http.mjs";

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), "humanism-settings-"));
  const dataDir = join(root, "shared-ledger");
  const disposers = [];
  t.after(() => {
    for (const dispose of disposers.reverse()) dispose();
    rmSync(root, { recursive: true, force: true });
  });

  // All profiles deliberately share one ledger. Go through apply(), actual
  // tool registrations and HTTP handlers, including on every simulated reload.
  return function start(profile, config = {}, web = true) {
    const dir = profile && join(root, "profiles", profile);
    const routes = new Map();
    const tools = new Map();
    const webServer = {
      register(route) {
        assert.equal(route.kind, "exact");
        routes.set(route.path, route.handler);
        return () => routes.delete(route.path);
      },
    };
    const ctx = {
      get(name) {
        if (name === "profileContext" && dir) return { dir };
        if (name === "webServer" && web) return webServer;
      },
      tools: { register: (tool) => tools.set(tool.name, tool) },
      inject(names, fn) {
        assert.deepEqual(names, ["webServer"]);
        if (web) fn(this);
      },
      effect(setup) {
        disposers.push(setup());
      },
    };
    apply(ctx, { dataDir, ...config });

    async function request(
      action,
      body,
      method = "POST",
      type = "application/json",
    ) {
      const raw = typeof body === "string" ? body : JSON.stringify(body);
      const req = Readable.from(raw ? [Buffer.from(raw)] : []);
      req.method = method;
      req.headers = { "content-type": type };
      const res = {
        writeHead(code) {
          this.status = code;
        },
        end(text) {
          this.body = JSON.parse(text);
        },
      };
      await routes.get(PREFIX + "/" + action)(req, res);
      return res;
    }
    return {
      dataDir,
      tools,
      routes,
      request,
      file: settingsFile(dir),
      status: async () =>
        JSON.parse(await tools.get("bili_humanism_status").execute({}, {})),
      state: async () => (await request("state", undefined, "GET")).body,
      save: async (values) =>
        assert.equal((await request("save", { values })).status, 200),
      clear: async () => assert.equal((await request("clear", {})).status, 200),
    };
  };
}

test("switching A → B → A with a shared dataDir isolates preferences and backups", async (t) => {
  const start = fixture(t);
  const a = start("a", { maxReadTokens: 101 });
  await a.save({ maxReadTokens: 201 });
  const b = start("b", { maxReadTokens: 102 });
  assert.equal(b.dataDir, a.dataDir);
  assert.notEqual(a.file, b.file);
  assert.equal((await b.status()).tokens.limit, 102);
  await b.save({ maxReadTokens: 202, maxMediaSeconds: 60 });
  const again = start("a", { maxReadTokens: 101 });
  assert.equal((await again.status()).tokens.limit, 201);
  assert.equal((await again.status()).media.maxSourceSeconds, null);
  await again.save({ maxMediaSeconds: 120 });
  assert.deepEqual(JSON.parse(readFileSync(a.file + ".bak")).values, {
    maxReadTokens: 201,
  });
  assert.equal((await again.status()).tokens.limit, 201);
  assert.equal((await again.status()).media.maxSourceSeconds, 120);
  await again.clear();
  assert.equal((await again.status()).tokens.limit, 101);
  assert.equal(existsSync(a.file), false);
  assert.equal(
    JSON.parse(readFileSync(a.file + ".bak")).values.maxMediaSeconds,
    120,
  );
  assert.equal(existsSync(b.file + ".bak"), false);
  const back = await start("b").status();
  assert.equal(back.tokens.limit, 202);
  assert.equal(back.media.maxSourceSeconds, 60);
});

test("removing the overlay restores the original profile, including the legacy quota and question tool", async (t) => {
  const start = fixture(t);
  const config = {
    maxSessionTokens: 456,
    maxMediaSeconds: 90,
    enablePostViewingQuestions: false,
  };
  const a = start("a", config);
  assert.equal((await a.state()).sources.maxReadTokens, "config");
  await a.save({
    maxReadTokens: 42,
    maxMediaSeconds: null,
    enablePostViewingQuestions: true,
  });
  const edited = await a.state();
  assert.equal(edited.sources.maxMediaSeconds, "settings");
  assert.deepEqual(edited.restart, ["enablePostViewingQuestions"]);
  assert.equal((await a.status()).tokens.limit, 42);
  assert.equal((await a.status()).media.maxSourceSeconds, null);
  assert.equal(a.tools.has("bili_humanism_question"), false);
  const reloaded = start("a", config, false);
  assert.equal(reloaded.routes.size, 0);
  assert.equal(reloaded.tools.has("bili_humanism_question"), true);
  assert.equal((await reloaded.status()).tokens.limit, 42);
  rmSync(a.file);
  const original = start("a", config);
  assert.equal(original.tools.has("bili_humanism_question"), false);
  assert.equal((await original.status()).tokens.limit, 456);
  assert.equal((await original.status()).media.maxSourceSeconds, 90);
  assert.deepEqual((await original.state()).restart, []);
});

test("a separate local media budget remains a ceiling across save, reload and clear", async (t) => {
  const start = fixture(t);
  const config = { maxMediaSeconds: 300, limits: { asrSeconds: 90 } };
  const a = start("a", config);
  await a.save({ maxMediaSeconds: 45 });
  assert.equal((await a.status()).media.maxSourceSeconds, 45);
  const b = start("a", config);
  assert.equal((await b.status()).media.maxSourceSeconds, 45);
  await b.save({ maxMediaSeconds: null });
  assert.equal((await b.status()).media.maxSourceSeconds, 90);
  await b.clear();
  assert.equal((await b.status()).media.maxSourceSeconds, 90);
  assert.equal(config.limits.asrSeconds, 90);
});

test("clear applies numeric defaults immediately and reports registration changes until reload", async (t) => {
  const start = fixture(t);
  const a = start("a");
  await a.save({
    maxReadTokens: 33,
    maxMediaSeconds: 40,
    enablePostViewingQuestions: false,
  });
  const b = start("a");
  assert.equal(b.tools.has("bili_humanism_question"), false);
  assert.deepEqual((await b.state()).restart, []);
  await b.clear();
  const state = await b.state();
  assert.deepEqual(state.restart, ["enablePostViewingQuestions"]);
  assert.equal(state.sources.maxReadTokens, "default");
  assert.equal((await b.status()).tokens.limit, 600000);
  assert.equal((await b.status()).media.maxSourceSeconds, null);
  assert.equal(start("a").tools.has("bili_humanism_question"), true);
});

test("the page cannot enable learning or writes, inspect paths, or echo trusted configuration", async (t) => {
  const start = fixture(t);
  const local = {
    enableHistoryWrites: true,
    enableFavoriteWrites: false,
    enableLikeWrites: true,
    enableCoinWrites: false,
    enablePersonalityLearning: false,
    credentialPath: "private-credential",
    writePolicyPath: "private-grant",
    accountStateDir: "private-account",
    pythonPath: join(tmpdir(), "private-python"),
    asrModelPath: join(tmpdir(), "private-model"),
  };
  const a = start("a", local);
  assert.deepEqual(
    [...a.routes.keys()],
    ["state", "save", "clear"].map((p) => PREFIX + "/" + p),
  );
  const state = await a.state();
  assert.equal(state.learningEnabled, false);
  assert.deepEqual(state.values, {
    maxReadTokens: 600000,
    maxMediaSeconds: null,
    enablePostViewingQuestions: true,
    enableHistoryWrites: true,
    enableFavoriteWrites: false,
    enableLikeWrites: true,
    enableCoinWrites: false,
  });
  assert.doesNotMatch(
    JSON.stringify(state),
    /private-|Path|Dir|shared-ledger|settings\.json/,
  );
  for (const key of [
    ...Object.keys(local),
    "dataDir",
    "enableDailyFetching",
    "maxSessionTokens",
    "enablePersonalityShadow",
    "dailyFetchLimit",
    "__proto__",
    "constructor",
  ]) {
    const value = typeof local[key] === "boolean" ? !local[key] : "private";
    const res = await a.request("save", {
      values: { maxReadTokens: 7, [key]: value },
    });
    assert.equal(res.status, 400, key);
    assert.doesNotMatch(JSON.stringify(res.body), /private-/);
  }
  assert.equal(existsSync(a.file), false);
  await a.save({ enablePostViewingQuestions: true });
  assert.equal(start("a", local).tools.has("bili_humanism_question"), false);
  assert.deepEqual(JSON.parse(readFileSync(a.file)).values, {
    enablePostViewingQuestions: true,
  });
});

test("bad JSON and out-of-scope keys on disk cannot change trusted tool registration", async (t) => {
  const start = fixture(t);
  const a = start("a");
  await a.save({ maxReadTokens: 42 });
  for (const text of [
    "{",
    JSON.stringify({
      version: 1,
      values: {
        maxReadTokens: 1,
        enableCoinWrites: true,
        dataDir: "private-directory",
      },
    }),
  ]) {
    writeFileSync(a.file, text);
    const b = start("a", { maxReadTokens: 99 });
    assert.equal((await b.status()).tokens.limit, 99);
    assert.equal(b.tools.has("bili_humanism_coin"), false);
    assert.equal((await b.state()).file.error, "SETTINGS_INVALID");
  }
});

test("no profile identity means no shared overlay and no writable routes", async (t) => {
  const start = fixture(t);
  const a = start("a");
  mkdirSync(a.dataDir, { recursive: true });
  writeFileSync(
    join(a.dataDir, "settings.json"),
    JSON.stringify({ version: 1, values: { maxReadTokens: 1 } }),
  );
  for (const profile of [undefined, "b"]) {
    const b = start(profile);
    assert.equal((await b.status()).tokens.limit, 600000);
    if (!profile) assert.equal(b.routes.size, 0);
  }
  assert.equal(settingsFile("relative"), null);
});

test("reject invalid values, wrong methods and malformed requests without changing saved preferences", async (t) => {
  for (const value of [0, -1, 0.1, "1", 2 ** 53, true]) {
    assert.equal(validSettings({ maxReadTokens: value }), false);
    assert.equal(validSettings({ maxMediaSeconds: value }), false);
  }
  const a = fixture(t)("a");
  await a.save({ maxReadTokens: 99 });
  for (const values of [
    [],
    null,
    {},
    { maxReadTokens: null },
    { enablePostViewingQuestions: 1 },
  ])
    assert.equal((await a.request("save", { values })).status, 400);
  assert.equal((await a.request("save", {}, "GET")).status, 405);
  assert.equal((await a.request("state", {})).status, 405);
  assert.equal((await a.request("save", "{")).status, 400);
  assert.equal(
    (
      await a.request(
        "save",
        " ".repeat(4096) + '{"values":{"maxReadTokens":1}}',
      )
    ).status,
    400,
  );
  assert.equal(
    (await a.request("clear", {}, "POST", "text/plain")).status,
    400,
  );
  assert.equal((await a.request("clear", { profile: "b" })).status, 400);
  assert.equal((await a.status()).tokens.limit, 99);
  assert.equal((await a.state()).values.maxReadTokens, 99);
});

test("the client loads without slots or a settings section and registers when the section appears", () => {
  const pkg = JSON.parse(
    readFileSync(new URL("../package.json", import.meta.url)),
  );
  assert.deepEqual(pkg.dsh.client.inject, []);
  let client;
  runInNewContext(
    readFileSync(new URL("../lib/client.js", import.meta.url), "utf8"),
    {
      window: {
        __ModuleLoader__: {
          load(entry) {
            assert.equal(entry.id, pkg.name);
            client = entry.factory(() =>
              assert.fail("React requested without a mounted section"),
            );
          },
        },
      },
    },
  );
  assert.equal(client.inject.length, 0);
  client.apply({ get: () => undefined });
  client.apply({
    get() {
      throw new Error("No slots service");
    },
  });
  client.apply({ get: () => ({}) });
  let activate;
  const registrations = [];
  const slots = {
    inject(name, fn) {
      assert.equal(name, "settings.section");
      activate = fn;
    },
    register: (...args) => registrations.push(args),
  };
  client.apply({ get: (key) => (key === "slots" ? slots : undefined) });
  assert.equal(registrations.length, 0);
  activate();
  assert.equal(registrations.length, 1);
  assert.equal(registrations[0][0].name, "settings.section");
  assert.equal(typeof registrations[0][1], "function");
});
