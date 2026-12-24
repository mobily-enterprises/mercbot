import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { tempFolder } from "../support/tempFolder.mjs";
import { testPreviewEnv, withoutOutsideSettings } from "../support/testEnv.mjs";

// A test copy takes none of the development copy's own secrets, which aren't shaped like an outside service's credential
// (tools/previewAi.mjs keeps them for a Preview, which opens the person's own data): its files passphrase, which opens
// the files bucket's key; its Vault key; its session, push, link and dev sign-in secrets; its second factor's key. A Test
// Preview sets its own Vault key and session and push secrets over these (browserTestServers.mjs), and needs no other;
// a node suite's servers and features take their own from the test (testServerEnv, setTestSettings).
const OWN_SECRETS = {
  MERCBOT_FILES_PASSPHRASE: "development passphrase",
  MERCBOT_VAULT_KEY: "development-vault-key",
  MERCBOT_PUSH_SECRET: "development-push-secret",
  AUTH_LINK_SECRET: "development-link-secret",
  AUTH_DEV_BYPASS_SECRET: "development-bypass",
  AUTH_LOCAL_SECOND_FACTOR_KEY: "development-second-factor",
  // A secret named with a suffix after its kind (an AppRole's role and secret ids, a webhook secret per environment).
  OPENBAO_ROLE_ID: "development-role-id",
  OPENBAO_SECRET_ID: "development-secret-id",
  PAYMENTS_WEBHOOK_SECRET_LIVE: "development-webhook-secret"
};
const emptied = Object.fromEntries(Object.keys(OWN_SECRETS).map((name) => [name, ""]));

test("a Test Preview takes none of the development copy's own secrets, the files passphrase among them", () => {
  const from = { PATH: "/bin", DB_HOST: "db.test", DB_PASSWORD: "database-password", AUTH_LOCAL_SESSION_SECRET: "development-session", ...OWN_SECRETS };
  assert.deepEqual(testPreviewEnv({ database: "browser_1", dataDir: "/run/worker-1", from, envFile: null }), {
    AUTH_LOCAL_SESSION_SECRET: "",
    ...emptied,
    DB_HOST: "db.test",
    DB_PASSWORD: "database-password",
    DB_NAME: "browser_1",
    TEST_DB_NAME: "browser_1",
    BROWSER_TEST_DB_NAME: "browser_1",
    MERCBOT_DATA_DIR: "/run/worker-1",
    MERCBOT_FILES_DIR: "/run/worker-1/files",
    JSKIT_STORAGE_FS_BASE_PATH: "/run/worker-1/storage"
  });
});

test("a node suite's process takes none of them from the shell either, where .env doesn't name them", async (context) => {
  const dir = await tempFolder(context, "mercbot-test-copy-secrets-");
  const file = path.join(dir, ".env");
  await writeFile(file, "DB_NAME=from_file\nTEST_DB_NAME=from_file\n");
  const env = { PATH: "/bin", DB_PASSWORD: "database-password", AUTH_LOCAL_SESSION_SECRET: "shell-session", ...OWN_SECRETS };
  withoutOutsideSettings(env, file);
  // The session secret stays, as the node suites take it (testEnv.mjs FROM_ENV_FILE), and the database's password.
  assert.deepEqual(env, {
    PATH: "/bin",
    DB_PASSWORD: "database-password",
    AUTH_LOCAL_SESSION_SECRET: "shell-session",
    ...emptied,
    DB_NAME: "from_file",
    TEST_DB_NAME: "from_file"
  });
});
