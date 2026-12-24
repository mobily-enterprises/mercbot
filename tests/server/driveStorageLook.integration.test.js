import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test from "node:test";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { startFakeDrive } from "../support/fakeDrive.mjs";
import { ownedHandles } from "../support/ownedHandles.mjs";
import { requestContextOptions } from "../support/requestContextOptions.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";
import { seal } from "../../packages/account/src/server/vaultCrypto.js";
import { createDriveStorage } from "../../packages/files/src/server/driveStorage.js";
import { FILES_OWNS } from "../../packages/files/src/server/FilesFeature.js";
import { createStorageSettings } from "../../packages/files/src/server/storageSettings.js";
import { sealedValuesFor } from "../support/sealedValues.mjs";

// What Mercbot sees of a home's Google Drive (driveStorage.js look, D-80) and keeps for the Files page: Mercbot's
// folder deleted for good is "missing", and a Drive that doesn't answer is no look at all, so what was last seen stays.
// On the disposable test database and the stand-in Drive (tests/support/fakeDrive.mjs); the integrations feature, which
// hands out the account's keys, is a stand-in answering as connections.accessToken does with the stand-in Drive's keys.
const VAULT = randomBytes(32).toString("base64");
const VAULT_KEY = Buffer.from(VAULT, "base64");
const ACCOUNT = "41";
const FOLDER_NAME = "Mercbot – Drive look";

async function setup(context, { now } = {}) {
  const cleanup = cleanupStack(context);
  const knex = await connectTestDatabase();
  cleanup.after(() => knex.destroy());
  const drive = await startFakeDrive({ proxy: false });
  cleanup.after(() => drive.close());
  const [pat] = (await knex("users").orderBy("id").limit(1)).map((user) => String(user.id));
  const [home] = await knex("workspaces").insert({ slug: `drive-look-${Date.now().toString(36)}-${randomBytes(3).toString("hex")}`, name: "Drive look", owner_user_id: pat, is_personal: false }).returning("id");
  const homeId = String(home.id);
  cleanup.after(() => knex("workspaces").where({ id: homeId }).del());
  await knex("workspace_memberships").insert({ workspace_id: homeId, user_id: pat, role_sid: "owner", status: "active" });
  cleanup.after(() => knex("file_storage").where({ workspace_id: homeId }).del());
  const { features } = await ownedHandles(knex, context, { "mercbot.files": FILES_OWNS });
  const { resources, systemContext } = features["mercbot.files"];
  const env = { APP_ENV: "test", MERCBOT_VAULT_KEY: VAULT, MERCBOT_TEST_GOOGLE_DRIVE_URL: drive.url };

  const account = { id: ACCOUNT, pluginId: "google-drive", status: "connected", userId: pat, label: "pat@example.com", name: "pat@example.com" };
  const integrations = {
    reachableAccounts: async () => [account],
    reachableAccount: async (id) => {
      if (String(id) !== ACCOUNT) throw Object.assign(new Error("No such account."), { code: "integrations_account_not_found" });
      return account;
    },
    connections: { accessToken: async () => ({ accessToken: drive.issue().access, expiresAt: null, fetch: globalThis.fetch }) }
  };
  const driveStorage = createDriveStorage({ integrations, systemContext, env });
  const mounts = { folder: async () => "/mounted", stop: async () => {}, refusal: async () => {}, check: async () => {} };
  // Choosing the Drive switches at once here, as a move that found no files does (fileMoves.js is proven elsewhere).
  const moves = {
    start: async (id, { kind, ...settings }) => {
      await knex("file_storage").insert({ workspace_id: id, kind, settings: seal(settings, VAULT_KEY) }).onConflict("workspace_id").merge();
    }
  };
  const storage = createStorageSettings({ fileStorage: resources.fileStorage, systemContext, env, mounts, drive: driveStorage, moves, sealed: sealedValuesFor(env), now });
  const as = (permissions = ["workspace.settings.update"]) =>
    requestContextOptions({ user: { id: pat }, workspace: { id: homeId, name: "Drive look" }, permissions });
  const kept = async () => (await knex("file_storage").where({ workspace_id: homeId }).first("drive_look")).drive_look;
  await storage.choose(homeId, { kind: "drive", accountId: ACCOUNT }, as());
  const folder = drive.named(FOLDER_NAME);
  const settings = { kind: "drive", accountId: ACCOUNT, userId: pat, label: "pat@example.com", folderId: folder.id, folderName: FOLDER_NAME };
  return { drive, homeId, storage, driveStorage, as, kept, folder, settings };
}

test("Mercbot's folder deleted from the Drive for good is seen as missing, and the Files page tells it", async (context) => {
  const { drive, homeId, storage, driveStorage, as, kept, folder, settings } = await setup(context);
  assert.equal((await storage.describe(as(), { fresh: true })).folderState, "here");
  drive.files.delete(folder.id);
  assert.deepEqual(await driveStorage.look(homeId, settings), { folder: "missing", used: 0, limit: 15 * 1024 ** 3 });
  assert.equal((await storage.describe(as(), { fresh: true })).folderState, "missing");
  assert.equal((await storage.describe(as([]))).folderState, "missing", "the Files page tells what Settings saw");
  const { at: _at, ...look } = await kept();
  assert.deepEqual(look, { folderId: folder.id, folder: "missing", used: 0, limit: 15 * 1024 ** 3 });
});

test("a Drive that doesn't answer is no look, and what was last seen of it is kept as it was", async (context) => {
  const { drive, homeId, storage, driveStorage, as, kept, folder, settings } = await setup(context);
  folder.trashed = true;
  assert.equal((await storage.describe(as(), { fresh: true })).folderState, "bin");
  const before = await kept();
  drive.state.unavailable = true;
  assert.equal(await driveStorage.look(homeId, settings), null);
  folder.trashed = false;
  assert.equal((await storage.describe(as(), { fresh: true })).folderState, "bin", "what was last seen");
  assert.deepEqual(await kept(), before, "no new look was kept");
});

test("Settings → Files asked fresh over and over looks at Google Drive at most 10 times a minute, then tells what it last saw", async (context) => {
  const clock = { at: Date.now() };
  const { drive, storage, as, folder } = await setup(context, { now: () => clock.at });
  const looks = () => drive.requests.filter((request) => request.startsWith("GET /drive/v3/about")).length;
  // Choosing the Drive looked once; nine more fresh asks look, and the rest of the minute's are answered from that.
  for (let ask = 0; ask < 9; ask += 1) await storage.describe(as(), { fresh: true });
  assert.equal(looks(), 10);
  folder.trashed = true;
  const answers = await Promise.all(Array.from({ length: 20 }, () => storage.describe(as(), { fresh: true })));
  assert.equal(looks(), 10, "no more looks within the minute");
  assert.deepEqual([...new Set(answers.map((answer) => answer.folderState))], ["here"], "what was last seen");
  clock.at += 60_000;
  assert.equal((await storage.describe(as(), { fresh: true })).folderState, "bin");
  assert.equal(looks(), 11, "a new minute looks again");
});
