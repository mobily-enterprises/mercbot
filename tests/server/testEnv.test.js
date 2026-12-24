import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { shellAvailable } from "../../packages/files/src/server/gvisor.js";
import { buildLoggerOptions } from "../../server/lib/loggerOptions.js";
import { filesEnv } from "../support/filesServer.mjs";
import { tempFolder } from "../support/tempFolder.mjs";
import { testPreviewEnv, testServerEnv, withoutOutsideSettings } from "../support/testEnv.mjs";
import { toolboxSkip } from "../support/toolbox.mjs";

// A test's own server or feature takes only the test database's connection and the machine's basics from the test's
// process (tests/support/testEnv.mjs): .env and a session's Development Env hold real keys, and a server given them
// would reach AI providers, a paid service, mail or a sign-in provider with them.
const ROOT = path.resolve(import.meta.dirname, "../..");
const PARENT = {
  AI_PREMIUM_PROVIDER: "deepinfra",
  AI_PREMIUM_API_KEY: "parent-key",
  PAYMENTS_SECRET_KEY: "sk_test_parent",
  TURNSTILE_SECRET_KEY: "parent-turnstile",
  GOOGLE_CLIENT_SECRET: "parent-google",
  MAIL_URL: "smtps://user:pass@mail.example.test:465",
  MERCBOT_FILES_S3_SECRET_ACCESS_KEY: "parent-bucket",
  MERCBOT_HUB_URL: "https://hub.example.test"
};

test("a test's server env keeps the database's connection and the toolbox, and none of the test process's keys", (context) => {
  const before = Object.assign({}, process.env);
  context.after(() => {
    for (const name of Object.keys(process.env)) if (!(name in before)) delete process.env[name];
    Object.assign(process.env, before);
  });
  Object.assign(process.env, PARENT, { DB_HOST: "db.test", DB_NAME: "copy_1", TEST_DB_NAME: "copy_1", MERCBOT_TOOLS_DIR: "/opt/tools" });
  const env = testServerEnv({ APP_ENV: "test" });
  assert.deepEqual(Object.keys(PARENT).filter((name) => name in env), [], "no key of the test's process");
  assert.deepEqual(
    [env.DB_HOST, env.DB_NAME, env.TEST_DB_NAME, env.MERCBOT_TOOLS_DIR, env.APP_ENV],
    ["db.test", "copy_1", "copy_1", "/opt/tools", "test"]
  );
});

// A host may name gVisor's runsc only through MERCBOT_RUNSC (the hosting script does, from its store), run sandboxes as
// a powerless user (MERCBOT_SANDBOX_USER) and on KVM (MERCBOT_GVISOR_PLATFORM): how this machine runs sandboxes, none of
// them a credential, kept for a test's server as the toolbox's places are, so the toolbox check, which reads this
// process, and the shell of a server the test starts agree on whether there is one.
test("a test's server runs sandboxes as this machine does, so the toolbox check and its shell agree", async (context) => {
  const before = Object.assign({}, process.env);
  context.after(() => {
    for (const name of Object.keys(process.env)) if (!(name in before)) delete process.env[name];
    Object.assign(process.env, before);
  });
  const dir = await tempFolder(context, "mercbot-test-env-");
  const runsc = path.join(dir, "store", "runsc");
  const toolbox = path.join(dir, "toolbox");
  await mkdir(path.dirname(runsc), { recursive: true });
  await writeFile(runsc, "");
  await mkdir(path.join(toolbox, "etc"), { recursive: true });
  await writeFile(path.join(toolbox, "etc", "mercbot-toolbox"), "");
  Object.assign(process.env, {
    MERCBOT_TOOLS_DIR: path.join(dir, "tools"),
    MERCBOT_TOOLBOX_DIR: toolbox,
    MERCBOT_RUNSC: runsc,
    MERCBOT_SANDBOX_USER: "mercbot-sandbox",
    MERCBOT_GVISOR_PLATFORM: "kvm"
  });
  assert.equal(toolboxSkip(["gvisor"]), false, "the toolbox check finds gVisor");
  const sandboxes = (env) => [shellAvailable(env), env.MERCBOT_RUNSC, env.MERCBOT_SANDBOX_USER, env.MERCBOT_GVISOR_PLATFORM];
  const asHere = [true, runsc, "mercbot-sandbox", "kvm"];
  assert.deepEqual(sandboxes(testServerEnv()), asHere, "a test's server");
  const drive = { url: "http://drive.test", proxy: "http://proxy.test", caFile: path.join(dir, "ca.pem"), client: { id: "client", secret: "secret" } };
  assert.deepEqual(sandboxes(await filesEnv({ vault: "vault", drive, filesDir: dir })), asHere, "a files test server (filesServer.mjs)");
});

// A test's server logs only what a person reading a passing run needs, its warnings and errors, not every request
// (server/lib/loggerOptions.js takes its level from LOG_LEVEL); a run that asks for more (LOG_LEVEL=debug) gets it.
test("a test's server logs warnings and errors only, unless the run asks for more", (context) => {
  const level = process.env.LOG_LEVEL;
  context.after(() => {
    if (level === undefined) delete process.env.LOG_LEVEL;
    else process.env.LOG_LEVEL = level;
  });
  delete process.env.LOG_LEVEL;
  assert.equal(buildLoggerOptions(testServerEnv()).level, "warn");
  process.env.LOG_LEVEL = "debug";
  assert.equal(buildLoggerOptions(testServerEnv()).level, "debug");
});

// A Test Preview (the browser suite's prepare module, tests/support/browserTestServers.mjs, gives each worker's server
// this over the run's own environment): every credential the run's process or .env holds emptied, a payment provider's
// test-mode key aside (D-116), the test database's connection, its own copy of the database under each name a server
// or spec opens it by, and its own data folder.
test("a Test Preview's environment empties the run's credentials and names its own database and data folder", () => {
  const from = { ...PARENT, PATH: "/bin", DB_HOST: "db.test", DB_PORT: "5432", DB_NAME: "development", TEST_DB_NAME: "node_test", PAYMENTS_PUBLISHABLE_KEY: "pk_live_x", PAY_KEY: "sk_live_parent" };
  assert.deepEqual(testPreviewEnv({ database: "browser_1", dataDir: "/run/worker-1", from, envFile: null }), {
    AI_PREMIUM_API_KEY: "",
    TURNSTILE_SECRET_KEY: "",
    GOOGLE_CLIENT_SECRET: "",
    MERCBOT_FILES_S3_SECRET_ACCESS_KEY: "",
    PAY_KEY: "",
    DB_HOST: "db.test",
    DB_PORT: "5432",
    DB_NAME: "browser_1",
    TEST_DB_NAME: "browser_1",
    BROWSER_TEST_DB_NAME: "browser_1",
    MERCBOT_DATA_DIR: "/run/worker-1",
    MERCBOT_FILES_DIR: "/run/worker-1/files",
    JSKIT_STORAGE_FS_BASE_PATH: "/run/worker-1/storage"
  });
});

// As the node suites' processes do (withoutOutsideSettings), a Test Preview takes no setting .env names but the test
// database's connection, the machine's basics, where the copy runs and a payment provider's test-mode key: an outside
// service's address or provider choice, not shaped like a credential, is emptied too, whether the run's process holds
// it or only .env does, which the Test Preview's server loads as it starts (start-test-app.mjs).
test("a Test Preview's environment empties every outside setting .env names, credential-shaped or not", async (context) => {
  const dir = await tempFolder(context, "mercbot-test-env-");
  const envFile = path.join(dir, ".env");
  await writeFile(envFile, [
    "DB_HOST=db.from-file", "TEST_DB_NAME=node_test", "BROWSER_TEST_DB_NAME=browser", "APP_ENV=development", "NODE_ENV=development",
    "MERCBOT_TOOLS_DIR=/opt/tools", "SOME_SERVICE_URL=https://service.example", "AI_PREMIUM_PROVIDER=deepinfra",
    "SOME_SERVICE_REGION=eu-west", "PAYMENTS_SECRET_KEY=sk_test_file", ""
  ].join("\n"));
  const from = { PATH: "/bin", DB_HOST: "db.test", APP_ENV: "development", NODE_ENV: "development", MERCBOT_TOOLS_DIR: "/opt/tools", SOME_SERVICE_URL: "https://service.example", PAYMENTS_SECRET_KEY: "sk_test_file" };
  assert.deepEqual(testPreviewEnv({ database: "browser_1", dataDir: "/run/worker-1", from, envFile }), {
    SOME_SERVICE_URL: "",
    AI_PREMIUM_PROVIDER: "",
    SOME_SERVICE_REGION: "",
    DB_HOST: "db.test",
    DB_NAME: "browser_1",
    TEST_DB_NAME: "browser_1",
    BROWSER_TEST_DB_NAME: "browser_1",
    MERCBOT_DATA_DIR: "/run/worker-1",
    MERCBOT_FILES_DIR: "/run/worker-1/files",
    JSKIT_STORAGE_FS_BASE_PATH: "/run/worker-1/storage"
  });
});

// A node suite's test processes (its global setup, nodeRun.mjs) take from .env only the test database's connection, where
// the copy runs and its session secret; every other setting .env names is empty, so a later load of .env fills none,
// and so is every credential the shell gives, a payment provider's test-mode key included.
test("a test process takes no outside service's setting from .env or the shell", async (context) => {
  const dir = await tempFolder(context, "mercbot-test-env-");
  const file = path.join(dir, ".env");
  await writeFile(file, [
    "DB_HOST=db.from-file", "DB_NAME=from_file", "TEST_DB_NAME=from_file", "APP_ENV=development",
    "AUTH_LOCAL_SESSION_SECRET=file-secret", "AI_PREMIUM_PROVIDER=deepinfra", "AI_PREMIUM_API_KEY=file-key",
    "MAIL_URL=smtps://user:pass@mail.example.test:465", "MERCBOT_HUB_URL=https://hub.example.test", ""
  ].join("\n"));
  const env = { PATH: "/bin", DB_HOST: "db.shell", PAYMENTS_SECRET_KEY: "sk_test_shell", MERCBOT_PAY_KEY: "rk_test_shell", GOOGLE_CLIENT_SECRET: "shell-google" };
  withoutOutsideSettings(env, file);
  assert.deepEqual(env, {
    PATH: "/bin",
    DB_HOST: "db.shell",
    DB_NAME: "from_file",
    TEST_DB_NAME: "from_file",
    APP_ENV: "development",
    AUTH_LOCAL_SESSION_SECRET: "file-secret",
    AI_PREMIUM_PROVIDER: "",
    AI_PREMIUM_API_KEY: "",
    MAIL_URL: "",
    MERCBOT_HUB_URL: "",
    PAYMENTS_SECRET_KEY: "",
    MERCBOT_PAY_KEY: "",
    GOOGLE_CLIENT_SECRET: ""
  });
  // A missing .env is no setting at all.
  const bare = { PATH: "/bin", AI_IMAGES_API_KEY: "shell-key" };
  withoutOutsideSettings(bare, path.join(dir, "missing.env"));
  assert.deepEqual(bare, { PATH: "/bin", AI_IMAGES_API_KEY: "" });
});

// OpenBao's five settings (D-285) from the shell would make a test's features lock homes' keys in that OpenBao, and the
// three not shaped like a secret alone would stop a Test Preview's server ("set all five OpenBao settings, or none").
const SHELL_OPENBAO = Object.freeze({
  MERCBOT_OPENBAO_URL: "https://bao.example.test",
  MERCBOT_OPENBAO_ROLE_ID: "shell-role",
  MERCBOT_OPENBAO_SECRET_ID: "shell-secret",
  MERCBOT_OPENBAO_TRANSIT_MOUNT: "transit",
  MERCBOT_OPENBAO_TRANSIT_KEY: "homes"
});
const NO_OPENBAO = Object.fromEntries(Object.keys(SHELL_OPENBAO).map((name) => [name, ""]));

test("a test process takes no OpenBao setting from the shell, and keeps the store set aside for the real-OpenBao test", async (context) => {
  const dir = await tempFolder(context, "mercbot-test-env-");
  const store = JSON.stringify(SHELL_OPENBAO);
  const env = { PATH: "/bin", ...SHELL_OPENBAO, MERCBOT_TEST_OPENBAO_STORE: store };
  withoutOutsideSettings(env, path.join(dir, "missing.env"));
  assert.deepEqual(env, { PATH: "/bin", ...NO_OPENBAO, MERCBOT_TEST_OPENBAO_STORE: store });
});

test("a Test Preview's server gets no OpenBao setting from the run, nor the real-OpenBao test's store", () => {
  const preview = testPreviewEnv({ database: "preview_db", dataDir: "/tmp/preview", from: { PATH: "/bin", ...SHELL_OPENBAO, MERCBOT_TEST_OPENBAO_STORE: "{}" }, envFile: null });
  assert.deepEqual(
    Object.fromEntries(Object.entries(preview).filter(([name]) => name.includes("OPENBAO"))),
    { ...NO_OPENBAO, MERCBOT_TEST_OPENBAO_STORE: "" }
  );
});

// And so this process holds none, whatever the shell that started the run gave it.
test("this test process holds no credential", () => {
  const credential = /(^|_)(API_KEY|CLIENT_ID|CLIENT_SECRET|SECRET_KEY|SITE_KEY|ACCESS_KEY|ACCESS_KEY_ID|SECRET_ACCESS_KEY|TOKEN|PRIVATE_KEY)$/u;
  const held = Object.keys(process.env).filter((name) => {
    const value = String(process.env[name] ?? "").trim();
    return value && (credential.test(name) || /^(sk|rk)_(test|live)_/u.test(value));
  });
  assert.deepEqual(held, []);
});

// Child processes running the project's own scripts and tools get the test process's environment with their own
// settings on top (each blanks what it must); a server or feature a test starts, in its own process or another, and the
// browser suite's Test Previews, never do.
const SCRIPT_RUNS = new Set([
  "tests/agent-evals/hard/notes-api/judge.mjs",
  "tests/server/hostingScript.test.js",
  "tests/server/sessionLog.test.js",
  "tests/server/storeToolbox.test.js",
  "tests/server/templateChecks.test.js",
  "tests/server/toolboxRun.test.js",
  "tests/server/toolsStore.test.js",
  "tests/server/xtermWindow.test.js"
]);

function testFiles(folder) {
  return readdirSync(path.join(ROOT, folder), { withFileTypes: true }).flatMap((entry) => {
    const relative = path.join(folder, entry.name);
    if (entry.isDirectory()) return entry.name === "node_modules" ? [] : testFiles(relative);
    return /\.(?:m?js|ts)$/u.test(entry.name) ? [relative] : [];
  });
}

// testEnv.mjs reads this process's environment to keep what it may; publicUrl.test.js tests resolveRuntimeEnv itself;
// browserTestServers.mjs, in JSKIT's launcher, hands the fixtures its process's environment with every credential in it
// emptied (testPreviewEnv), as JSKIT hands a worker's server; programEnv.mjs (desktopProgramEnv.test.js,
// filesProgramEnv.test.js) fills this process's environment with made-up secrets, as the server's own holds real ones, to
// see none reach the programs the server starts, and puts the real one back after.
const READS_THE_WHOLE = new Set(["tests/support/testEnv.mjs", "tests/server/publicUrl.test.js", "tests/support/browserTestServers.mjs", "tests/support/programEnv.mjs"]);

test("no test starts a server or feature on the test process's whole environment", () => {
  // Spread, read whole, or handed over as a feature's own environment (the process's whole env as `env` or `runtimeEnv`).
  const whole = [["...", "process.env"], ["Object.entries(", "process.env)"], ["resolveRuntimeEnv", "()"], ["env: ", "process.env"], ["Env: ", "process.env"]]
    .map((parts) => parts.join(""));
  const copying = testFiles("tests").filter((file) => {
    if (SCRIPT_RUNS.has(file) || READS_THE_WHOLE.has(file)) return false;
    const text = readFileSync(path.join(ROOT, file), "utf8");
    return whole.some((pattern) => text.includes(pattern));
  });
  assert.deepEqual(copying, [], "start from testServerEnv() (tests/support/testEnv.mjs)");
});
