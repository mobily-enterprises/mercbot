import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import Fastify from "fastify";
import { ACCOUNT_OWNS } from "../../packages/account/src/server/AccountFeature.js";
import { createAccountService } from "../../packages/account/src/server/accountService.js";
import { createLocalKeeper } from "../../packages/account/src/server/localKeeper.js";
import { createVaultKeys } from "../../packages/account/src/server/vaultKeys.js";
import { createDriveStorage } from "../../packages/files/src/server/driveStorage.js";
import { registerDriveTokenRoute } from "../../packages/files/src/server/driveTokenRoute.js";
import { createFileMoves } from "../../packages/files/src/server/fileMoves.js";
import { FILES_OWNS } from "../../packages/files/src/server/FilesFeature.js";
import { createFileStore } from "../../packages/files/src/server/fileStore.js";
import { toolsDir } from "../../packages/files/src/server/gvisor.js";
import { createRemoteMounts } from "../../packages/files/src/server/remoteMounts.js";
import { createShellRuns } from "../../packages/files/src/server/shellRuns.js";
import { createStorageSettings } from "../../packages/files/src/server/storageSettings.js";
import { createAccounts } from "../../packages/integrations/src/server/accounts.js";
import { connectionsWith, sealedValuesFor } from "./sealedValues.mjs";
import { INTEGRATIONS_OWNS, standInGoogle } from "../../packages/integrations/src/server/IntegrationsFeature.js";
import { createIntegrationsService } from "../../packages/integrations/src/server/integrationsService.js";
import { ownedHandles } from "./ownedHandles.mjs";
import { testServerEnv } from "./testEnv.mjs";

// A Mercbot server's files modules for the tests of moving a home's files between storages (D-80, fileMoves.js), on the
// test database and the stand-in Drive (fakeDrive.mjs), which is Google's sign-in too. Several can run at once, in this
// process or another (moveServer.mjs), as servers do. Needs the toolbox's rclone (npm run tools:install, or the toolbox
// MERCBOT_TOOLS_DIR names).

const CATALOGUE = Object.freeze([{ id: "google-drive", name: "Google Drive", oauth: { provider: "google", scopes: ["https://www.googleapis.com/auth/drive"] }, limits: { requests: 3000, seconds: 60 } }]);

/**
 * The environment of a test server (APP_ENV=test, D-87, which the stand-in Drive needs) whose homes keep files on
 * `filesDir` (made Mercbot's shared volume here) or in the stand-in Drive, which its rclone reaches through the
 * stand-in's proxy: testServerEnv() (the machine's basics and how it runs sandboxes) with the stand-ins' settings.
 * @param {{ vault: string, drive: { url: string, proxy: string, caFile: string }, filesDir: string }} options
 */
export async function filesEnv({ vault, drive, filesDir }) {
  await fs.writeFile(path.join(filesDir, ".mercbot-files"), "");
  return {
    ...testServerEnv(),
    APP_ENV: "test",
    APP_PUBLIC_URL: "http://localhost:4000",
    MERCBOT_VAULT_KEY: vault,
    MERCBOT_FILES_DIR: filesDir,
    // The toolbox the run found (MERCBOT_TOOLS_DIR, else .tools; toolbox.mjs), whose rclone the moves run.
    MERCBOT_TOOLS_DIR: toolsDir(process.env),
    GOOGLE_CLIENT_ID: drive.client.id,
    GOOGLE_CLIENT_SECRET: drive.client.secret,
    MERCBOT_TEST_GOOGLE_DRIVE_URL: drive.url,
    MERCBOT_TEST_GOOGLE_DRIVE_PROXY: drive.proxy,
    MERCBOT_TEST_GOOGLE_DRIVE_CA: drive.caFile
  };
}

/** The handles the integrations, account and files features get, on the test's Knex. */
export function filesHandles(knex, context) {
  return ownedHandles(knex, context, {
    "mercbot.integrations": INTEGRATIONS_OWNS,
    "mercbot.account": ACCOUNT_OWNS,
    "mercbot.files": FILES_OWNS
  });
}

/**
 * One server: its files modules wired as filesRuntime.js wires them, and its own route for its rclone's Drive keys.
 * @param {{ handles: Awaited<ReturnType<typeof filesHandles>>, env: Record<string, string> }} options
 */
export async function startFilesServer({ handles, env }) {
  const { profiles, features } = handles;
  const integrationsFeature = features["mercbot.integrations"];
  const { resources, systemContext } = features["mercbot.files"];
  const accounts = createAccounts({ pluginAccounts: integrationsFeature.resources.pluginAccounts, systemContext: integrationsFeature.systemContext });
  const connections = connectionsWith({
    resources: integrationsFeature.resources,
    accounts,
    // No home's calendars or address books here to forget when an account goes (D-315).
    forgetSynced: async () => {},
    systemContext: integrationsFeature.systemContext,
    catalogue: CATALOGUE,
    env,
    // Google's sign-in and its who-signed-in lookup at the stand-in Drive, as the integrations feature wires them for a
    // test copy (D-87): filesEnv sets APP_ENV=test and MERCBOT_TEST_GOOGLE_DRIVE_URL.
    ...standInGoogle(env),
    isMember: async () => true,
    recordActivity: async () => {},
    // This copy lends no sign-ins.
    bridgedSignIns: null
  });
  const account = createAccountService({
    ...features["mercbot.account"], directory: { botOwner: async () => null }, profiles, env,
    vaultKeys: createVaultKeys({ ...features["mercbot.account"], keeper: null, localKeeper: createLocalKeeper(env), env })
  });
  const integrations = createIntegrationsService({
    resources: integrationsFeature.resources, accounts, catalogue: CATALOGUE, connections, account, profiles, systemContext: integrationsFeature.systemContext
  });
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), "mercbot-files-server-"));
  const drive = createDriveStorage({ integrations, systemContext, env });
  const mounts = createRemoteMounts({ env, dataDir, driveKey: (homeId, settings, why) => storage.driveKey(homeId, settings, why) });
  const runs = createShellRuns({ shellRuns: resources.shellRuns, systemContext });
  const store = createFileStore({
    root: env.MERCBOT_FILES_DIR,
    ownStorage: (homeId, how) => storage.folder(homeId, how),
    settle: mounts.settle,
    explain: (homeId) => storage.explain(homeId)
  });
  const moves = createFileMoves({ fileStorage: resources.fileStorage, systemContext, env, store, mounts, drive, runs, sealed: sealedValuesFor(env) });
  const storage = createStorageSettings({ fileStorage: resources.fileStorage, systemContext, env, mounts, drive, moves, sealed: sealedValuesFor(env) });
  const server = Fastify();
  await registerDriveTokenRoute(server, mounts);
  await server.listen({ host: "127.0.0.1", port: 0 });
  mounts.listening(server.server.address());
  return {
    storage,
    moves,
    store,
    runs,
    async close() {
      await moves.stopAll();
      await mounts.closeAll();
      await server.close();
      await fs.rm(dataDir, { recursive: true, force: true });
    }
  };
}
