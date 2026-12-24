import { readFileSync } from "node:fs";
import path from "node:path";
import { parseEnv } from "node:util";
import { withoutCredentials } from "../../tools/previewAi.mjs";

// The environment a test gives a server or feature it starts itself: the test database's connection (DB_*,
// TEST_DB_NAME), where this machine's toolbox is and how it runs sandboxes, and the process basics, from this process,
// and nothing else of it,
// whatever .env or a session's Development Env holds (AI keys, a paid service's, mail, sign-in apps', a bucket's, Turnstile's):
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
  // How this machine runs sandboxes (docs/deployment.md): gVisor's runsc where the host names it, the powerless user
  // they run as and gVisor's platform, so the toolbox check (toolbox.mjs, this process) and a test's server agree.
  "MERCBOT_RUNSC",
  "MERCBOT_SANDBOX_USER",
  "MERCBOT_GVISOR_PLATFORM",
  // JSKIT's test database guard: the databases this process may open (its own copies, from `jskit test --databases`),
  // which a server it starts keeps.
  "JSKIT_TEST_DATABASE_GUARD"
]);

// What the node suites take from .env: the test database's connection, where the copy runs and its own session secret.
const FROM_ENV_FILE = new Set(["TEST_DB_NAME", "APP_ENV", "NODE_ENV", "AUTH_LOCAL_SESSION_SECRET"]);
// An outside service's test-mode secret key (`sk_test_…`, `rk_test_…`), which a Test Preview keeps (D-116) and a node
// test never needs.
const TEST_MODE_KEY = /^(sk|rk)_test_/u;
// The development copy's own secrets, which aren't shaped like an outside service's credential (withoutCredentials keeps
// them, for a Preview that opens the person's own data): its files passphrase, which opens the files bucket's key, its
// Vault key, its session, push, link and dev sign-in secrets and its second factor's key. A test copy takes none: a Test
// Preview sets its own Vault key and session and push secrets (browserTestServers.mjs), and a node test its own. The
// database's password is the test database's connection, kept apart (DB_*). A secret's kind may come anywhere in its name,
// with a suffix after it (an AppRole's SECRET_ID and ROLE_ID, a webhook's SECRET_LIVE).
const OWN_SECRET = /(^|_)(SECRET|PASSPHRASE|PASSWORD|VAULT_KEY|SECOND_FACTOR_KEY|ROLE_ID)(_|$)/u;
const isOwnSecret = (name) => OWN_SECRET.test(name) && !name.startsWith("DB_");
// OpenBao, the Vault's key keeper when its five settings are given (D-285): none reaches a test copy, so its homes' keys
// are Mercbot's own keeper's. The real-OpenBao test's store, set aside as one JSON setting, reaches only that test's
// process (tests/support/devOpenBao.mjs), never a Test Preview's server.
const OPENBAO = /^MERCBOT_OPENBAO_/u;
const OPENBAO_STORE = "MERCBOT_TEST_OPENBAO_STORE";

/**
 * This process's database connection and machine basics, with `settings` on top. Its server logs warnings and errors
 * only (server/lib/loggerOptions.js reads LOG_LEVEL), so a passing run prints what a person reads, not every request,
 * unless the run asks for more (LOG_LEVEL in the shell, which `jskit test` otherwise sets to warn).
 * @param {Record<string, string | undefined>} [settings]
 * @returns {Record<string, string>}
 */
export function testServerEnv(settings = {}) {
  const kept = Object.entries(process.env).filter(([name, value]) => value !== undefined && keptFromProcess(name));
  // As every server has it (runtimeEnv.js): a change horizon that waits only on this database's transactions (D-210).
  return { LOG_LEVEL: String(process.env.LOG_LEVEL ?? "").trim() || "warn", DB_CHANGE_HORIZON: "database", ...Object.fromEntries(kept), ...settings };
}

/** Whether a server or feature a test starts takes this setting from the test's process (testServerEnv). */
const keptFromProcess = (name) => typeof name === "string" && (name.startsWith("DB_") || KEPT.has(name));

// What a test sets for the features it makes in its own process (setTestSettings): a test copy (D-87) unless it says
// otherwise, and the change horizon every server has (testServerEnv).
const testSettings = { APP_ENV: "test", DB_CHANGE_HORIZON: "database" };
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

/** The settings `file` names (a .env file), none when there is no such file or no file is given. */
function settingsIn(file) {
  if (!file) return {};
  try {
    return parseEnv(readFileSync(file, "utf8"));
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    return {};
  }
}

/**
 * What a Test Preview's environment sets over the browser run's (tests/support/browserTestServers.mjs, which JSKIT's
 * launcher gives a worker's server on top of its own environment): every credential `from` holds, the run's process
 * with .env loaded, emptied, but an outside service's test-mode key (withoutCredentials, D-116), and every secret of the
 * development copy's own (OWN_SECRET); and, as the node suites' withoutOutsideSettings does, every other setting
 * `envFile` (.env, in a session the Development Env) names, an outside service's address or provider choice that isn't
 * shaped like a credential too, but the test database's connection, the machine basics testServerEnv keeps, APP_ENV and
 * NODE_ENV. So none reaches the server, nor a later load of .env there (.env never replaces a variable that is set,
 * even to ""); the stand-ins and settings the prepare module sets over these are the server's only ones. Then the test
 * database's connection, and its own copy of it, as DB_NAME and as each test database's name, which its server and the
 * worker's specs open; and its own data folder, with its files and uploads in it.
 * @param {{ database: string, dataDir: string, from?: Record<string, string | undefined>, envFile?: string | null }} where
 * @returns {Record<string, string>}
 */
export function testPreviewEnv({ database, dataDir, from = process.env, envFile = ".env" }) {
  const emptied = { ...from };
  withoutCredentials(emptied);
  const named = settingsIn(envFile);
  // An outside service's test-mode key stays (D-116): it reaches only that service's test mode, whatever its name says.
  const kept = (name) => TEST_MODE_KEY.test(String(from[name] ?? named[name] ?? "").trim());
  const outside = (name) => !keptFromProcess(name) && name !== "APP_ENV" && name !== "NODE_ENV" && !kept(name);
  const credentials = [...new Set([...Object.keys(from), ...Object.keys(named)])]
    .filter((name) => emptied[name] !== from[name] || (isOwnSecret(name) && !kept(name)) || OPENBAO.test(name) || name === OPENBAO_STORE ||
      (Object.hasOwn(named, name) && outside(name)))
    .map((name) => [name, ""]);
  const connection = Object.entries(from).filter(([name, value]) => name.startsWith("DB_") && value !== undefined);
  return {
    ...Object.fromEntries(credentials),
    ...Object.fromEntries(connection),
    DB_NAME: database,
    TEST_DB_NAME: database,
    BROWSER_TEST_DB_NAME: database,
    MERCBOT_DATA_DIR: dataDir,
    MERCBOT_FILES_DIR: path.join(dataDir, "files"),
    // Uploads such as avatars (JSKIT storage), apart from the development server's.
    JSKIT_STORAGE_FS_BASE_PATH: path.join(dataDir, "storage")
  };
}

/**
 * Keeps every outside service's settings out of a node suite's test processes (nodeRun.mjs's global setup, whose
 * environment each file's process inherits), whatever `file` (.env, in a session the Development Env) or the shell
 * holds, so a feature a test makes with this process's environment, or a module reading it, reaches no outside service
 * with a real credential. From `file` only the test database's connection, APP_ENV, NODE_ENV and the session secret
 * load, where `env` lacks them; every other setting it names is set empty, so nothing loading .env later fills it (.env
 * never replaces a variable that is set, even to ""). Every setting shaped like a credential is emptied too
 * (withoutCredentials), an outside service's test-mode key included, and every secret of the development copy's own
 * (OWN_SECRET) but the session secret above, and OpenBao's settings (OPENBAO). A test that needs one sets its own stand-in.
 * @param {Record<string, string | undefined>} env
 * @param {string} file
 */
export function withoutOutsideSettings(env, file) {
  for (const [name, value] of Object.entries(settingsIn(file))) {
    if (!name.startsWith("DB_") && !FROM_ENV_FILE.has(name)) env[name] = "";
    else if (env[name] === undefined) env[name] = value;
  }
  withoutCredentials(env);
  for (const name of Object.keys(env)) {
    if (TEST_MODE_KEY.test(String(env[name] ?? "").trim()) || (isOwnSecret(name) && !FROM_ENV_FILE.has(name)) || OPENBAO.test(name)) env[name] = "";
  }
}
