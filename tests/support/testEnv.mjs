import { readFileSync } from "node:fs";
import { parseEnv } from "node:util";
import { withoutCredentials } from "../../tools/previewAi.mjs";

// The environment a test gives a server or feature it starts itself: the test database's connection (DB_*,
// TEST_DB_NAME), where this machine's toolbox is, and the process basics, from this process, and nothing else of it,
// whatever .env or a session's Development Env holds (AI keys, Stripe's, mail, sign-in apps', a bucket's, Turnstile's):
// the test sets every other setting itself, so a test's server reaches no outside service with a real credential.
// A test never spreads `process.env` into a server's env; it starts from testServerEnv().
const KEPT = new Set([
  "TEST_DB_NAME",
  "PATH",
  "HOME",
  "TMPDIR",
  "LANG",
  "LC_ALL",
  "TZ",
  "MERCBOT_TOOLS_DIR",
  "MERCBOT_TOOLBOX_DIR",
  "MERCBOT_TOOLBOX_STORE",
  "MERCBOT_TOOLBOX_MESA",
  "MERCBOT_TOOLBOX_LIBRARIES",
  "MERCBOT_TOOLBOX_CERTIFICATES",
  // JSKIT's test database guard: the databases this process may open (its own copies, from `jskit test --databases`),
  // which a server it starts keeps.
  "JSKIT_TEST_DATABASE_GUARD"
]);

// What the node suites take from .env: the test database's connection, where the copy runs and its own session secret.
const FROM_ENV_FILE = new Set(["TEST_DB_NAME", "APP_ENV", "NODE_ENV", "AUTH_LOCAL_SESSION_SECRET"]);
// A payment provider's test-mode key, which a Test Preview keeps (D-116) and a node test never needs.
const TEST_MODE_PAYMENT_KEY = /^(sk|rk)_test_/u;

/**
 * This process's database connection and machine basics, with `settings` on top. Its server logs warnings and errors
 * only (server/lib/loggerOptions.js reads LOG_LEVEL), so a passing run prints what a person reads, not every request,
 * unless the run asks for more (LOG_LEVEL in the shell, which `jskit test` otherwise sets to warn).
 * @param {Record<string, string | undefined>} [settings]
 * @returns {Record<string, string>}
 */
export function testServerEnv(settings = {}) {
  const kept = Object.entries(process.env).filter(([name, value]) => value !== undefined && keptFromProcess(name));
  return { LOG_LEVEL: String(process.env.LOG_LEVEL ?? "").trim() || "warn", ...Object.fromEntries(kept), ...settings };
}

/** Whether a server or feature a test starts takes this setting from the test's process (testServerEnv). */
const keptFromProcess = (name) => typeof name === "string" && (name.startsWith("DB_") || KEPT.has(name));

// What a test sets for the features it makes in its own process (setTestSettings): a test copy (D-87) unless it says
// otherwise.
const testSettings = { APP_ENV: "test" };
const testSetting = (name) => (Object.hasOwn(testSettings, name) ? testSettings[name] : keptFromProcess(name) ? process.env[name] : undefined);

/**
 * testServerEnv() as one live object, for the features a test makes in its own process and reads its settings from as
 * they are when read (the bots' doubles, tests/support/botDoubles.mjs, and the account beside the bots' records,
 * botRecords.mjs): this process's database connection and machine basics, and what the test sets with
 * setTestSettings, never anything else of this process's environment.
 * @type {Record<string, string | undefined>}
 */
export const testFeatureEnv = new Proxy(testSettings, {
  get: (_settings, name) => testSetting(name),
  // A test that changes a setting in the middle (`testFeatureEnv.NAME = value`) changes what it set.
  set: (settings, name, value) => {
    settings[name] = value;
    return true;
  },
  has: (_settings, name) => testSetting(name) !== undefined,
  ownKeys: () => [...new Set([...Object.keys(process.env).filter(keptFromProcess), ...Object.keys(testSettings)])],
  getOwnPropertyDescriptor: (_settings, name) => {
    const value = testSetting(name);
    return value === undefined ? undefined : { value, writable: true, enumerable: true, configurable: true };
  }
});

/**
 * Sets `settings` in testFeatureEnv until the function it returns puts back what each was (a test calls it when it
 * ends); a setting changed in between, with `testFeatureEnv.NAME = value`, is put back too.
 * @param {Record<string, string>} settings
 * @returns {() => void}
 */
export function setTestSettings(settings) {
  const saved = Object.keys(settings).map((name) => [name, Object.hasOwn(testSettings, name), testSettings[name]]);
  Object.assign(testSettings, settings);
  return () => {
    for (const [name, had, value] of saved) {
      if (had) testSettings[name] = value;
      else delete testSettings[name];
    }
  };
}

/**
 * A Test Preview's environment in the browser suite's own run (tests/e2e/globalSetup.mjs): testServerEnv() with its
 * own database and data folder, and the run's `settings` (its Vault key, its template's migrations), never the rest of
 * the run's process. The Test Preview reads .env itself and empties every credential in it but a payment provider's
 * test-mode key (tests/support/start-test-app.mjs, D-116), as Vibe64's managed run starts it.
 * @param {{ database: string, dataDir: string, settings?: Record<string, string> }} where
 */
export const testPreviewEnv = ({ database, dataDir, settings = {} }) => testServerEnv({
  ...settings,
  // Its own copy, whichever name start-test-app.mjs reads first.
  BROWSER_TEST_DB_NAME: database,
  TEST_DB_NAME: database,
  MERCBOT_TEST_DATA_DIR: dataDir,
  MERCBOT_TEST_APP_BUILT: "1",
  // A copy of the template prepareTestTemplate just checked against the migrations.
  MERCBOT_TEST_DB_MIGRATED: "1"
});

/**
 * Keeps every outside service's settings out of a node suite's test processes (nodeRun.mjs's global setup, whose
 * environment each file's process inherits), whatever `file` (.env, in a session the Development Env) or the shell
 * holds, so a feature a test makes with this process's environment, or a module reading it, reaches no outside service
 * with a real credential. From `file` only the test database's connection, APP_ENV, NODE_ENV and the session secret
 * load, where `env` lacks them; every other setting it names is set empty, so nothing loading .env later fills it (.env
 * never replaces a variable that is set, even to ""). Every setting shaped like a credential is emptied too
 * (withoutCredentials), a payment provider's test-mode key included. A test that needs one sets its own stand-in.
 * @param {Record<string, string | undefined>} env
 * @param {string} file
 */
export function withoutOutsideSettings(env, file) {
  let named = {};
  try {
    named = parseEnv(readFileSync(file, "utf8"));
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  for (const [name, value] of Object.entries(named)) {
    if (!name.startsWith("DB_") && !FROM_ENV_FILE.has(name)) env[name] = "";
    else if (env[name] === undefined) env[name] = value;
  }
  withoutCredentials(env);
  for (const name of Object.keys(env)) if (TEST_MODE_PAYMENT_KEY.test(String(env[name] ?? "").trim())) env[name] = "";
}
