// The browser suite's `prepare` module (playwright.config.mjs, JSKIT's browserTestConfig()): run once by JSKIT's
// launcher, a local run's (`npm run test:e2e`) and a host's (`jskit browser-test-server`, the Stack's `test-app`), while
// the production frontend builds, before any app server starts. It answers each worker's environment, which JSKIT gives
// that worker's server (tests/support/start-test-app.mjs) and that worker's own process, where its specs read it:
// - its own database: BROWSER_TEST_DB_NAME or a copy of it (`<name>`, `<name>_1`, ...). Only the first worker's is
//   restored from JSKIT's snapshot of the migrations and the three test users (knexfile.js's testDatabaseSchema); the
//   fixtures (fixtures.mjs) are made once, there, and every other worker's is then made from it, all at once. Each
//   copy (a DROP and a CREATE DATABASE ... TEMPLATE on PostgreSQL) waits for the database server's checkpoints, which
//   on a shared, busy server take seconds each, and copies made together share them: eight workers' fifteen copies,
//   one at a time (all eight from the snapshot first), took over four minutes there (8 Dec 2026), more than the host
//   gives a Test Preview to start;
// - its own data folder, in a temporary folder outside the source tree, holding the Test Preview's key
//   (.data-test/mercbot.key, the one the Stack's Preview identity opens with: `tools/preview-identity .data-test`), so
//   every worker's server opens with the same key, and the signIn module (browserTestSignIn.mjs) and the host's Preview
//   identity alike sign in on any of them;
// - its own stand-ins, served from the launcher's process for as long as the run lasts: every kind of AI is Mercbot's
//   stand-in model (tools/previewAi.mjs, D-83), Google Drive and Sedna are fakeDrive.mjs's and fakeSedna.mjs's, a chat's
//   computers only pretend (standInDesktops.js), and a copy built on Mercbot adds its own (testPreviewExtensions.mjs);
// - every credential the run's process or .env holds emptied (testPreviewEnv), the real hub's address too, this run's
//   own Vault key, and the Test Preview's own session and push secrets.
// JSKIT's launcher gives every server APP_ENV=test and its test network guard, and stops them when the run ends; this
// module's folder goes when the launcher exits. The databases stay on the server, as JSKIT's do, for the next run's
// restore.
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { copyFileSync, createWriteStream, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { prepareTestDatabases, requireDisposableDatabase, restoreTestDatabase, testDatabaseNames } from "@jskit-ai/database-runtime/server/testDatabases";
// Loads .env into this process, as every Mercbot entry point does.
import knexConfig, { testDatabaseSchema } from "../../knexfile.js";
import { behaviourFingerprint } from "../../packages/bots/src/server/templateResults.js";
import { GALLERY } from "../../packages/bots/src/server/templates.js";
import { keyFile, loadKey } from "../../packages/single-user/src/server/key.js";
import { startPreviewAi } from "../../tools/previewAi.mjs";
import { startFakeDrive } from "./fakeDrive.mjs";
import { startFakeSedna } from "./fakeSedna.mjs";
import { testPreviewEnv, testServerEnv, withoutOutsideSettings } from "./testEnv.mjs";
import { testPreviewExtensions } from "./testPreviewExtensions.mjs";

// The Test Preview's own data folder, whose key every worker's server opens with (the Stack's Preview identity).
const TEST_PREVIEW_DATA = ".data-test";
// Coarse: the fixtures take a few seconds; a minute is clearly broken.
const FIXTURES_BOUND_MS = 60_000;
// This run's own fixtures log, kept after the run for a failure's reader: two runs from this checkout at once (a local
// `npm run test:e2e` beside a host's `jskit browser-test-server`) never write or quote each other's.
const FIXTURES_LOG = path.join("test-results", "browser-test-servers", `fixtures-${process.pid}.log`);

const seconds = (since) => `${((performance.now() - since) / 1000).toFixed(1)}s`;

/**
 * The template gallery's badges (D-79) read the Test Preview's own results: Pantry passing its end-to-end check today
 * and Fernhill failing it, both for how bots behave now, so the browser suite sees "Tested <date>", "Not tested yet"
 * and a failed check's reasons. They say nothing about the real checks (bot-templates/checks/results.json).
 */
function writeTemplateResults(file) {
  const fingerprintOf = (slug) => GALLERY.find((template) => template.slug === slug).fingerprint;
  const run = { date: new Date().toISOString().slice(0, 10), commit: "test-copy", behaviour: behaviourFingerprint(), models: { premium: "stand-in", economy: "stand-in" } };
  const reasons = [
    "It didn't ask: Ask with a question card whether the plants are indoors, outdoors, or both. The judge: The bot never asked it and went on to its next question.",
    "Its routine \"Weekly plant care\" is running, but the person never said to start it."
  ];
  writeFileSync(file, `${JSON.stringify({
    results: {
      "weekly-meal-planner": { ...run, template: fingerprintOf("weekly-meal-planner"), passed: true, reasons: [] },
      "plant-care": { ...run, template: fingerprintOf("plant-care"), passed: false, reasons }
    }
  }, null, 2)}\n`);
}

/** A data folder holding the Test Preview's key, with its files folder ready, as a mounted volume's says it is. */
function dataFolder(folder, key) {
  mkdirSync(path.join(folder, "files"), { recursive: true, mode: 0o700 });
  copyFileSync(key, path.join(folder, "mercbot.key"));
  writeFileSync(path.join(folder, "files", ".mercbot-files"), "");
  return folder;
}

/** A worker's stand-ins, served from this process until it exits; answers what its server is told about them. */
async function standIns(stopping) {
  const [ai, drive, sedna] = await Promise.all([startPreviewAi(), startFakeDrive(), startFakeSedna()]);
  stopping.push(path.dirname(drive.caFile));
  return {
    ...ai.env,
    // A home's files kept in Google Drive (D-80), and signing in to a Google Drive account in Connect apps, go to the
    // stand-in: Mercbot calls it directly, rclone through its proxy, trusting its test authority. It is signed in to
    // with the Google app it knows, whichever pair this copy would pick (credentials in oauth.js).
    GOOGLE_CLIENT_ID: drive.client.id,
    GOOGLE_CLIENT_SECRET: drive.client.secret,
    GOOGLE_TEST_CLIENT_ID: drive.client.id,
    GOOGLE_TEST_CLIENT_SECRET: drive.client.secret,
    MERCBOT_TEST_GOOGLE_DRIVE_URL: drive.url,
    MERCBOT_TEST_GOOGLE_DRIVE_PROXY: drive.proxy,
    MERCBOT_TEST_GOOGLE_DRIVE_CA: drive.caFile,
    // Sedna connected with a home's API credentials (D-93), for every tenant.
    MERCBOT_TEST_SEDNA_URL: sedna.url
  };
}

/** The test network guard's variables, as JSKIT's launcher gives its servers, for the fixtures' process. */
async function networkGuard(env) {
  const guard = await import(new URL("./testing/network-guard.mjs", import.meta.resolve("@jskit-ai/jskit-catalog/browser-tests")).href);
  return guard.networkGuardEnvironment(env, "jskit browser tests");
}

/**
 * The fixtures' process's environment: the machine's basics and the test database's connection (testServerEnv), never
 * the rest of this process's, where .env and a session's Development Env leave outside services' settings (an AI
 * provider, a mail host), credential-shaped or not; every setting `envFile` names emptied but the test database's
 * connection (withoutOutsideSettings), so the server the fixtures start, which loads .env, fills none of them; and the
 * first worker's environment over them, with the fixtures' own data folder, as a test copy.
 * @param {Record<string, string>} worker the first worker's environment
 * @param {{ MERCBOT_DATA_DIR: string, MERCBOT_FILES_DIR: string, JSKIT_STORAGE_FS_BASE_PATH: string }} folders
 * @param {string} [envFile]
 * @returns {Record<string, string>}
 */
export function fixturesEnv(worker, { MERCBOT_DATA_DIR, MERCBOT_FILES_DIR, JSKIT_STORAGE_FS_BASE_PATH }, envFile = ".env") {
  // Node's own options for this run (a memory bound, say), which the network guard adds its preload to.
  const env = testServerEnv({ NODE_OPTIONS: process.env.NODE_OPTIONS });
  withoutOutsideSettings(env, envFile);
  return { ...env, ...worker, MERCBOT_DATA_DIR, MERCBOT_FILES_DIR, JSKIT_STORAGE_FS_BASE_PATH, APP_ENV: "test" };
}

/**
 * Makes the fixtures (fixtures.mjs) in the database `env` names, in a process of their own, as a server of the run
 * would make them; throws with the end of their log when they fail or take too long.
 */
async function makeFixtures(env) {
  mkdirSync(path.dirname(FIXTURES_LOG), { recursive: true });
  const log = createWriteStream(FIXTURES_LOG);
  await new Promise((resolve) => log.once("open", resolve));
  const fixtures = spawn(process.execPath, ["tests/support/fixtures.mjs"], { env: { ...env, ...(await networkGuard(env)) }, stdio: ["ignore", log, log] });
  const ended = await new Promise((resolve) => {
    const timer = setTimeout(() => fixtures.kill("SIGKILL"), FIXTURES_BOUND_MS);
    fixtures.once("exit", (code, signal) => {
      clearTimeout(timer);
      resolve(code ?? signal);
    });
  });
  if (ended === 0) return;
  const end = readFileSync(FIXTURES_LOG, "utf8").trimEnd().split("\n").slice(-15).join("\n");
  throw new Error(`The browser suite's fixtures failed (${ended}); log: ${FIXTURES_LOG}. Its end:\n${end}`);
}

/**
 * @param {{ workers: number, baseUrls: string[] }} run
 * @returns {Promise<Record<string, string>[]>} each worker's environment
 */
export default async function prepareTestPreviews({ workers, baseUrls }) {
  const started = performance.now();
  const runDir = mkdtempSync(path.join(os.tmpdir(), "mercbot-browser-tests-"));
  const removed = [runDir];
  process.once("exit", () => {
    for (const folder of removed) rmSync(folder, { recursive: true, force: true });
  });
  loadKey({ MERCBOT_DATA_DIR: TEST_PREVIEW_DATA });
  const key = keyFile({ MERCBOT_DATA_DIR: TEST_PREVIEW_DATA });
  const templateResults = path.join(runDir, "template-results.json");
  writeTemplateResults(templateResults);
  // What sealed data (an app's secret headers, a connected account) uses: this run's own key, never one .env holds.
  // The specs that open it read the same, from their worker's environment.
  const vaultKey = randomBytes(32).toString("base64");

  // Every worker's database, checked disposable as JSKIT checks its own copies; only the first is restored here.
  const databases = testDatabaseNames(requireDisposableDatabase(process.env, "BROWSER_TEST_DB_NAME", workers, { connected: knexConfig.connection.database }), workers);
  const [{ snapshot, summary }, prepared] = await Promise.all([
    prepareTestDatabases({ knexConfig, environment: process.env, variable: "BROWSER_TEST_DB_NAME", count: 1, schema: testDatabaseSchema }),
    Promise.all(baseUrls.map(async (baseUrl, index) => ({ baseUrl, index, standIns: await standIns(removed) })))
  ]);
  const environments = await Promise.all(prepared.map(async ({ baseUrl, index, standIns: services }) => {
    const env = {
      ...testPreviewEnv({ database: databases[index], dataDir: dataFolder(path.join(runDir, `worker-${index}`), key) }),
      ...services,
      // Links and providers' return address point at the worker's own server, a browser's address for it.
      APP_PUBLIC_URL: baseUrl.replace("//0.0.0.0:", "//127.0.0.1:"),
      MERCBOT_VAULT_KEY: vaultKey,
      MERCBOT_TEST_TEMPLATE_RESULTS: templateResults,
      MERCBOT_TEST_DESKTOPS: "stand-in",
      // Connections never reach the real hub.
      MERCBOT_HUB_URL: "",
      // Notifications are on (D-133), with the Test Preview's own key; a test copy only logs them.
      MERCBOT_PUSH_SECRET: "test-preview-push-secret",
      // Its own session secret, never the development copy's: a page's frame is signed with it (pages.js), and
      // without one every page answers 503.
      AUTH_LOCAL_SESSION_SECRET: "test-preview-session-secret"
    };
    // What a copy built on Mercbot adds: its settings and stand-ins for the services it reaches, started here, in
    // this process, for the run. Mercbot adds nothing.
    return { ...env, ...(await testPreviewExtensions({ worker: index, baseUrl, env })) };
  }));

  // The fixtures are made once, on the first worker's database, with a data folder of their own, and every other
  // worker's database is made from it (JSKIT's restore, from that database in place of the snapshot), all at once.
  const fixturesStarted = performance.now();
  await makeFixtures(fixturesEnv(environments[0], testPreviewEnv({ database: databases[0], dataDir: dataFolder(path.join(runDir, "fixtures"), key) })));
  const fixturesTook = seconds(fixturesStarted);
  const copiesStarted = performance.now();
  const copies = databases.slice(1);
  const copied = await Promise.allSettled(copies.map((database) =>
    restoreTestDatabase(knexConfig, database, { ...snapshot, database: databases[0] }, copies.length)));
  const failedAt = copied.findIndex((result) => result.status === "rejected");
  if (failedAt >= 0) {
    throw new Error(`The browser suite needs ${workers} databases, one for each worker's Test Preview, and copying the first ` +
      `worker's database to ${copies[failedAt]} failed: ${copied[failedAt].reason.message}`);
  }
  console.log(`[browser-tests] ${summary}; fixtures ${fixturesTook} (log: ${FIXTURES_LOG}), ${databases.length - 1} copied in ${seconds(copiesStarted)}; ` +
    `${workers} Test Preview(s) prepared in ${seconds(started)}.`);
  return environments;
}
