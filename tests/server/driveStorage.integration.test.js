import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test, { after } from "node:test";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { startFakeDrive } from "../support/fakeDrive.mjs";
import { ownedHandles } from "../support/ownedHandles.mjs";
import { requestContextOptions } from "../support/requestContextOptions.mjs";
import { queriesAndAnswer } from "../support/queryCount.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";
import { withinOrFail } from "../support/within.mjs";
import { ACCOUNT_OWNS } from "../../packages/account/src/server/AccountFeature.js";
import { createAccountService } from "../../packages/account/src/server/accountService.js";
import { createLocalKeeper } from "../../packages/account/src/server/localKeeper.js";
import { createVaultKeys } from "../../packages/account/src/server/vaultKeys.js";
import { seal } from "../../packages/account/src/server/vaultCrypto.js";
import { createDriveStorage } from "../../packages/files/src/server/driveStorage.js";
import { FILES_OWNS } from "../../packages/files/src/server/FilesFeature.js";
import { createStorageSettings } from "../../packages/files/src/server/storageSettings.js";
import { createAccounts } from "../../packages/integrations/src/server/accounts.js";
import { connectionsWith, sealedValuesFor } from "../support/sealedValues.mjs";
import { INTEGRATIONS_OWNS } from "../../packages/integrations/src/server/IntegrationsFeature.js";
import { createIntegrationsService } from "../../packages/integrations/src/server/integrationsService.js";
import { PROVIDERS, createOAuth } from "../../packages/integrations/src/server/oauth.js";

// A home's files kept in Google Drive (D-80), against the disposable test database and the stand-in Drive
// (tests/support/fakeDrive.mjs), which is Google's token endpoint too: an owner or admin chooses one of the home's Google
// Drive accounts, whoever added it (D-111), Mercbot makes its one folder there (and reuses it), a key that ran out is renewed once
// across two servers under the account's row lock, and a refused renewal asks to sign in again while the home's choice
// and its files stay. The mount itself is proven in driveMount.toolbox.js.
const VAULT = randomBytes(32).toString("base64");
const VAULT_KEY = Buffer.from(VAULT, "base64");
/** A connected account's keys as stored, opened on its row (sealedValues.js). */
const tokensOf = (found) => sealedValuesFor({ MERCBOT_VAULT_KEY: VAULT }).open(found.tokens, "plugin_accounts:tokens", String(found.id));
const SETTINGS_UPDATE = "workspace.settings.update";
const catalogue = [{ id: "google-drive", name: "Google Drive", oauth: { provider: "google", scopes: ["https://www.googleapis.com/auth/drive"] }, limits: { requests: 3000, seconds: 60 } }];

// One connection and one set of the three features' handles for the file, stopped after every test's own cleanup has
// run: each test has its own home, accounts, stand-in Drive and clock on them.
const fileCleanup = cleanupStack({ after });
const knex = await connectTestDatabase();
fileCleanup.after(() => knex.destroy());
const { profiles, features } = await ownedHandles(knex, fileCleanup, {
  "mercbot.integrations": INTEGRATIONS_OWNS,
  "mercbot.account": ACCOUNT_OWNS,
  "mercbot.files": FILES_OWNS
});

async function setup(context) {
  const drive = await startFakeDrive({ proxy: false });
  const [pat, kim] = (await knex("users").orderBy("id").limit(2)).map((user) => String(user.id));
  const [home] = await knex("workspaces").insert({ slug: `drive-${Date.now().toString(36)}-${randomBytes(3).toString("hex")}`, name: "Drive test", owner_user_id: pat, is_personal: false }).returning("id");
  const homeId = String(home.id);
  await knex("workspace_memberships").insert([
    { workspace_id: homeId, user_id: pat, role_sid: "owner", status: "active" },
    { workspace_id: homeId, user_id: kim, role_sid: "member", status: "active" }
  ]);
  const added = [];
  context.after(async () => {
    await knex("file_storage").where({ workspace_id: homeId }).del();
    await knex("plugin_accounts").whereIn("id", added).del();
    await knex("workspaces").where({ id: homeId }).del();
    await drive.close();
  });
  const env = { APP_ENV: "test", APP_PUBLIC_URL: "http://localhost:4000", MERCBOT_VAULT_KEY: VAULT, GOOGLE_CLIENT_ID: drive.client.id, GOOGLE_CLIENT_SECRET: drive.client.secret, MERCBOT_TEST_GOOGLE_DRIVE_URL: drive.url };
  const providers = { ...PROVIDERS, google: { ...PROVIDERS.google, server: { issuer: drive.url, authorization_endpoint: `${drive.url}/authorize`, token_endpoint: `${drive.url}/token` } } };
  const accountService = createAccountService({
    ...features["mercbot.account"], directory: { botOwner: async () => null }, profiles, env, copyRunners: null,
    vaultKeys: createVaultKeys({ ...features["mercbot.account"], keeper: null, localKeeper: createLocalKeeper(env), env })
  });
  const integrationsFeature = features["mercbot.integrations"];
  const filesFeature = features["mercbot.files"];

  // What a test hears of the servers' own writes: `locked()` as a server asks for an account's row lock, `kept(changes)`
  // once a write to the home's storage row has finished. The resources are frozen, so each server is given ones that tell.
  const hooks = { locked: () => {}, kept: () => {} };
  const { pluginAccounts: accountsTable } = integrationsFeature.resources;
  const pluginAccounts = Object.create(accountsTable, {
    lock: { value: (...args) => {
      hooks.locked();
      return accountsTable.lock(...args);
    } }
  });
  const { fileStorage: storageTable } = filesFeature.resources;
  const fileStorage = Object.create(storageTable, {
    patchWhere: { value: async (...args) => {
      const answer = await storageTable.patchWhere(...args);
      hooks.kept(args[1]);
      return answer;
    } }
  });

  // The servers' clock, which the tests move: what a home's storage settings take as now.
  const clock = { at: Date.now() };

  /** One server's modules, as IntegrationsFeature and the files runtime build them; its mounts only record. */
  const serve = () => {
    const accounts = createAccounts({ pluginAccounts, systemContext: integrationsFeature.systemContext });
    const connections = connectionsWith({
      resources: { ...integrationsFeature.resources, pluginAccounts },
      accounts,
      systemContext: integrationsFeature.systemContext,
      catalogue,
      env,
      providers,
      oauthClient: createOAuth({ env, insecure: true }),
      isMember: async () => true,
      recordActivity: async () => {},
      // This copy lends no sign-ins.
      bridgedSignIns: null
    });
    const integrations = createIntegrationsService({
      resources: integrationsFeature.resources, accounts, catalogue, connections, account: accountService, profiles, systemContext: integrationsFeature.systemContext
    });
    const driveStorage = createDriveStorage({ integrations, systemContext: filesFeature.systemContext, env });
    const mounted = [];
    const mounts = {
      folder: async (id, settings) => {
        mounted.push([String(id), settings.folderId]);
        return "/mounted";
      },
      stop: async () => {},
      refusal: async () => {}
    };
    // Choosing other storage moves the home's files there first (fileMoves.js, proven in fileMoves.toolbox.js); here
    // the home switches at once, as a move that found no files does.
    const moves = {
      start: async (id, { kind, ...settings }) => {
        await knex("file_storage").insert({ workspace_id: id, kind, settings: seal(settings, VAULT_KEY) }).onConflict("workspace_id").merge();
      }
    };
    const storage = createStorageSettings({
      fileStorage, systemContext: filesFeature.systemContext, env, mounts, drive: driveStorage, moves, sealed: sealedValuesFor(env), now: () => clock.at
    });
    return { drive: driveStorage, storage, mounted };
  };

  /** A Google Drive account `userId` added in the home, signed in with the stand-in's keys; `fields` may change its key. */
  async function account(userId, label, { tokens, ...fields } = {}) {
    const { access, refresh, expiresAt } = drive.issue();
    const [row] = await knex("plugin_accounts").insert({
      user_id: userId,
      workspace_id: homeId,
      plugin_id: "google-drive",
      name: `drive-${randomBytes(4).toString("hex")}`,
      label,
      status: "connected",
      connected_at: new Date(),
      tokens: seal(tokens || { access, refresh, expiresAt, scope: "https://www.googleapis.com/auth/drive" }, VAULT_KEY),
      ...fields
    }).returning("*");
    added.push(row.id);
    return { id: String(row.id), access, refresh };
  }
  /** The request of someone in the home, as Settings → Files sends it; owners and admins may change its settings. */
  const as = (userId, permissions = [SETTINGS_UPDATE]) =>
    requestContextOptions({ user: { id: userId }, workspace: { id: homeId, name: "Drive test" }, permissions });
  const row = (id) => knex("plugin_accounts").where({ id }).first();
  const stored = async () => {
    const found = await knex("file_storage").where({ workspace_id: homeId }).first();
    const settings = found && await sealedValuesFor({ MERCBOT_VAULT_KEY: VAULT }).open(found.settings, "file_storage:settings", String(homeId));
    return found ? { kind: found.kind, raw: JSON.stringify(found.settings), settings } : null;
  };
  return { knex, drive, pat, kim, homeId, serve, account, as, row, stored, hooks, clock };
}

/**
 * Holds Google's renewals (the stand-in's token endpoint) until two servers have come to the account's row lock, so
 * both ask while the other's renewal is on its way.
 */
function renewalsHeldForTwo(context, drive, hooks) {
  const realFetch = globalThis.fetch;
  let release;
  const held = withinOrFail(new Promise((resolve) => { release = resolve; }), "two servers coming to the account's lock");
  let locks = 0;
  hooks.locked = () => {
    locks += 1;
    if (locks === 2) release();
  };
  context.mock.method(globalThis, "fetch", async (url, init) => {
    if (String(url) === `${drive.url}/token` && init?.body instanceof URLSearchParams && init.body.get("grant_type") === "refresh_token") await held;
    return realFetch(url, init);
  });
}

const FOLDER_NAME = "Mercbot – Drive test";

/** The home with three Google Drive accounts: Pat's, Kim's, and one Kim added for the family; one server's modules. */
async function threeDrives(context) {
  const fixture = await setup(context);
  const { pat, kim, serve, account } = fixture;
  const patDrive = await account(pat, "pat@example.com");
  const kimDrive = await account(kim, "kim@example.com");
  const homeDrive = await account(kim, "family@example.com");
  const { storage, mounted } = serve();
  return { ...fixture, patDrive, kimDrive, homeDrive, storage, mounted };
}

/** Mercbot's folders in the stand-in Drive, by id. */
const foldersIn = (drive) => [...drive.files.values()].filter((file) => file.name === FOLDER_NAME);

test("an owner or admin may choose any Google Drive of the home, and nothing else", async (context) => {
  const { pat, homeId, patDrive, kimDrive, homeDrive, storage, as, stored } = await threeDrives(context);
  const before = await storage.describe(as(pat));
  assert.equal(before.kind, "mercbot");
  assert.deepEqual(before.driveAccounts.map((found) => [found.id, found.label]).sort(), [[patDrive.id, "pat@example.com"], [kimDrive.id, "kim@example.com"], [homeDrive.id, "family@example.com"]].sort());
  assert.ok(before.driveAccounts.every((found) => !("home" in found)), "no Drive is anyone's own");
  const unknown = { statusCode: 400, code: "files_storage_drive_account_unknown", message: "Choose one of your connected Google Drive accounts." };
  await assert.rejects(storage.choose(homeId, { kind: "drive", accountId: "999999999999" }, as(pat)), unknown, "an account that isn't the home's");
  await assert.rejects(storage.choose(homeId, { kind: "drive", accountId: "" }, as(pat)), unknown, "no account");
  assert.equal(await stored(), null, "nothing was saved");
});

// A Google Drive account is its home's: an owner of two homes choosing, for one, an account added in the other is told
// to choose one of this home's, and nothing is saved, so one home's files never go into another's Drive.
test("an owner can't choose a Google Drive account another home holds, even one of their own homes", async (context) => {
  const { pat, homeId, storage, as, stored } = await threeDrives(context);
  const other = await setup(context);
  const theirs = await other.account(pat, "pat-elsewhere@example.com");
  await assert.rejects(storage.choose(homeId, { kind: "drive", accountId: theirs.id }, as(pat)), {
    statusCode: 400, code: "files_storage_drive_account_unknown", message: "Choose one of your connected Google Drive accounts."
  });
  assert.equal(await stored(), null, "nothing was saved");
});

test("choosing a Google Drive makes Mercbot's folder there, named after the home, and opens the home's files in it", async (context) => {
  const { drive, pat, homeId, patDrive, storage, mounted, as, stored } = await threeDrives(context);
  const chosen = await storage.choose(homeId, { kind: "drive", accountId: patDrive.id }, as(pat));
  const folder = drive.named(FOLDER_NAME);
  assert.equal(folder.mimeType, "application/vnd.google-apps.folder");
  assert.deepEqual({ ...chosen, driveAccounts: undefined }, {
    kind: "drive", accountId: patDrive.id, account: "pat@example.com", folder: FOLDER_NAME, signedIn: true, gone: false, canSignIn: true, driveAccounts: undefined,
    folderState: "here", space: { used: 0, limit: 15 * 1024 ** 3, free: 15 * 1024 ** 3, nearlyFull: false, at: chosen.space?.at }, move: null, webdav: true
  });
  const saved = await stored();
  assert.deepEqual([saved.kind, saved.settings], ["drive", {
    accountId: patDrive.id, userId: pat, label: "pat@example.com", folderId: folder.id, folderName: FOLDER_NAME, driveFolders: { [patDrive.id]: folder.id }
  }]);
  assert.ok(!saved.raw.includes(folder.id) && !saved.raw.includes(patDrive.access), "the settings are sealed and hold no key");
  assert.equal(await storage.folder(homeId), "/mounted");
  assert.deepEqual(mounted, [[homeId, folder.id]]);
});

test("choosing the same Google Drive again keeps its folder, not a second one", async (context) => {
  const { drive, pat, homeId, patDrive, storage, as, stored } = await threeDrives(context);
  await storage.choose(homeId, { kind: "drive", accountId: patDrive.id }, as(pat));
  await storage.choose(homeId, { kind: "drive", accountId: patDrive.id }, as(pat));
  const [folder, ...more] = foldersIn(drive);
  assert.equal(more.length, 0);
  assert.equal((await stored()).settings.folderId, folder.id);
});

test("a member sees whose Google Drive keeps the home's files, and can't sign it in for them", async (context) => {
  const { pat, kim, homeId, patDrive, storage, as } = await threeDrives(context);
  await storage.choose(homeId, { kind: "drive", accountId: patDrive.id }, as(pat));
  const seenByKim = await storage.describe(as(kim, []));
  assert.deepEqual([seenByKim.kind, seenByKim.account, seenByKim.signedIn, seenByKim.canSignIn], ["drive", "pat@example.com", true, false]);
});

// D-111: a home's account is reached as the person who added it; they, and the home's owners and admins, may sign it in.
test("a Google Drive a member added is reached as them, and they and the home's owners may sign it in again", async (context) => {
  const { pat, kim, homeId, homeDrive, storage, as, stored } = await threeDrives(context);
  const homeChoice = await storage.choose(homeId, { kind: "drive", accountId: homeDrive.id }, as(pat));
  assert.deepEqual([homeChoice.account, homeChoice.canSignIn], ["family@example.com", true], "the owner may");
  assert.equal((await stored()).settings.userId, kim, "a home's account is reached as the person who added it");
  assert.equal((await storage.describe(as(kim, []))).canSignIn, true, "Kim added it");
});

test("a home's files that can be read where they are always move with it", async (context) => {
  const { pat, homeId, homeDrive, storage, as } = await threeDrives(context);
  await storage.choose(homeId, { kind: "drive", accountId: homeDrive.id }, as(pat));
  await assert.rejects(storage.choose(homeId, { kind: "mercbot", withoutFiles: true }, as(pat)), {
    statusCode: 409,
    code: "files_storage_move_needed",
    message: "This home's files can be read where they are, so they move with it."
  });
});

test("a home back on Mercbot's storage, then on the same Google Drive again, uses its folder there again", async (context) => {
  const { drive, pat, homeId, patDrive, storage, as, stored } = await threeDrives(context);
  await storage.choose(homeId, { kind: "drive", accountId: patDrive.id }, as(pat));
  const folder = drive.named(FOLDER_NAME);
  assert.equal((await storage.choose(homeId, { kind: "mercbot" }, as(pat))).kind, "mercbot");
  assert.equal(await storage.folder(homeId), null, "the bots' files are on Mercbot meanwhile");
  assert.equal((await storage.choose(homeId, { kind: "drive", accountId: patDrive.id }, as(pat))).folder, FOLDER_NAME);
  assert.equal((await stored()).settings.folderId, folder.id);
  assert.deepEqual(foldersIn(drive).map((found) => found.id), [folder.id], "not a second one");
});

test("each Google Drive account of the home keeps its own folder", async (context) => {
  const { drive, pat, homeId, patDrive, homeDrive, storage, as, stored } = await threeDrives(context);
  await storage.choose(homeId, { kind: "drive", accountId: patDrive.id }, as(pat));
  const patFolder = drive.named(FOLDER_NAME).id;
  await storage.choose(homeId, { kind: "drive", accountId: homeDrive.id }, as(pat));
  const [homeFolder, ...more] = foldersIn(drive).filter((found) => found.id !== patFolder);
  assert.equal(more.length, 0);
  assert.equal((await stored()).settings.folderId, homeFolder.id, "another Drive, another folder");
  await storage.choose(homeId, { kind: "drive", accountId: patDrive.id }, as(pat));
  assert.equal((await stored()).settings.folderId, patFolder);
  await storage.choose(homeId, { kind: "drive", accountId: homeDrive.id }, as(pat));
  assert.equal((await stored()).settings.folderId, homeFolder.id);
  assert.equal(foldersIn(drive).length, 2);
});

// An outside service that didn't answer is a 502, never the person's bad input; and it doesn't make another folder.
test("Google not answering when Mercbot's folder is looked for refuses the choice as a 502, keeping the home's", async (context) => {
  const { drive, pat, homeId, patDrive, homeDrive, storage, as, stored } = await threeDrives(context);
  await storage.choose(homeId, { kind: "drive", accountId: patDrive.id }, as(pat));
  await storage.choose(homeId, { kind: "drive", accountId: homeDrive.id }, as(pat));
  const before = await stored();
  drive.state.unavailable = true;
  await assert.rejects(storage.choose(homeId, { kind: "drive", accountId: patDrive.id }, as(pat)), {
    statusCode: 502,
    code: "files_storage_drive_unreachable",
    message: "Google Drive didn't answer Mercbot. Try again in a few minutes."
  });
  drive.state.unavailable = false;
  assert.deepEqual((await stored()).settings, before.settings, "the choice didn't change");
  assert.equal(foldersIn(drive).length, 2, "no other folder was made");
});

test("Mercbot's folder put in the bin is replaced by a new one when the Drive is chosen again", async (context) => {
  const { drive, pat, homeId, patDrive, storage, as, stored } = await threeDrives(context);
  await storage.choose(homeId, { kind: "drive", accountId: patDrive.id }, as(pat));
  const binned = drive.named(FOLDER_NAME);
  await storage.choose(homeId, { kind: "mercbot" }, as(pat));
  binned.trashed = true;
  await storage.choose(homeId, { kind: "drive", accountId: patDrive.id }, as(pat));
  const [fresh, ...more] = foldersIn(drive).filter((found) => !found.trashed);
  assert.equal(more.length, 0);
  assert.notEqual(fresh.id, binned.id);
  assert.equal((await stored()).settings.folderId, fresh.id);
});

test("a mount gets Drive keys only while that Drive is the home's choice", async (context) => {
  const { pat, homeId, serve, account, as, stored } = await setup(context);
  const patDrive = await account(pat, "pat@example.com");
  const homeDrive = await account(pat, "family@example.com");
  const { storage } = serve();
  await storage.choose(homeId, { kind: "drive", accountId: patDrive.id }, as(pat));
  const mounted = (await stored()).settings;
  assert.equal((await storage.driveKey(homeId, mounted)).accessToken, patDrive.access);

  // Another server's mount, kept after the home moved to another Drive or back to Mercbot's storage, gets none.
  await storage.choose(homeId, { kind: "drive", accountId: homeDrive.id }, as(pat));
  await assert.rejects(storage.driveKey(homeId, mounted), { code: "files_storage_drive_not_chosen" });
  await storage.choose(homeId, { kind: "mercbot" }, as(pat));
  await assert.rejects(storage.driveKey(homeId, mounted), { code: "files_storage_drive_not_chosen" });
  // Chosen again: the same folder, so the same mount's settings get keys again.
  await storage.choose(homeId, { kind: "drive", accountId: patDrive.id }, as(pat));
  assert.equal((await storage.driveKey(homeId, mounted)).accessToken, patDrive.access);
});

test("a key that ran out is renewed once across two servers, under the account's row lock", async (context) => {
  const { drive, pat, homeId, serve, account, row, hooks } = await setup(context);
  const old = drive.issue();
  drive.expire(old.access);
  const { id } = await account(pat, "pat@example.com", { tokens: { access: old.access, refresh: old.refresh, expiresAt: Date.now() - 1000 } });
  const settings = { kind: "drive", accountId: id, userId: pat, label: "pat@example.com", folderId: "f", folderName: "Mercbot" };

  // Two servers' mounts ask at once, on a clock standing still; Google's renewal waits until both have come to the
  // account's lock, so both find the key run out.
  renewalsHeldForTwo(context, drive, hooks);
  const now = Date.now();
  context.mock.timers.enable({ apis: ["Date"], now });
  const [one, two] = [serve(), serve()];
  const [first, second] = await Promise.all([one.drive.key(homeId, settings), two.drive.key(homeId, settings)]);
  assert.equal(drive.state.refreshes, 1, "Google was asked once");
  assert.equal(first.accessToken, second.accessToken);
  // The stand-in's keys are random: the new one is another, and Google's 3599 seconds from now.
  assert.notEqual(first.accessToken, old.access);
  assert.equal(first.expiresAt, now + 3599 * 1000);
  const kept = await tokensOf(await row(id));
  assert.deepEqual([kept.access, kept.refresh], [first.accessToken, old.refresh], "the new key is saved, the permission kept");

  // The key works, and the next ask uses it without renewing.
  const about = await fetch(`${drive.url}/drive/v3/about?fields=storageQuota`, { headers: { authorization: `Bearer ${first.accessToken}` } });
  assert.equal(about.status, 200);
  assert.equal((await one.drive.key(homeId, settings)).accessToken, first.accessToken);
  assert.equal(drive.state.refreshes, 1);
});

test("a key Drive turned down is renewed at once, once across two servers; a refused renewal signs it out at once", async (context) => {
  const { drive, pat, homeId, serve, account, as, row, stored, hooks } = await setup(context);
  const patDrive = await account(pat, "pat@example.com");
  const [one, two] = [serve(), serve()];
  await one.storage.choose(homeId, { kind: "drive", accountId: patDrive.id }, as(pat));
  const { settings } = await stored();
  assert.equal((await one.storage.driveKey(homeId, settings)).accessToken, patDrive.access, "an hour's key, not run out");

  // Drive turns that key down (as when the person removes Mercbot's access) though it hasn't run out: both servers'
  // mounts ask at once, and Google is asked once.
  drive.expire(patDrive.access);
  renewalsHeldForTwo(context, drive, hooks);
  const now = Date.now();
  context.mock.timers.enable({ apis: ["Date"], now });
  const [first, second] = await Promise.all([
    one.storage.driveKey(homeId, settings, { refused: patDrive.access }),
    two.storage.driveKey(homeId, settings, { refused: patDrive.access })
  ]);
  assert.equal(drive.state.refreshes, 1, "Google was asked once");
  assert.equal(first.accessToken, second.accessToken);
  assert.notEqual(first.accessToken, patDrive.access);
  assert.equal(first.expiresAt, now + 3599 * 1000);
  assert.equal((await tokensOf(await row(patDrive.id))).access, first.accessToken, "the new key is saved");
  // A mount that still had the old key, asking later, takes the new one without asking Google.
  assert.equal((await one.storage.driveKey(homeId, settings, { refused: patDrive.access })).accessToken, first.accessToken);
  assert.equal(drive.state.refreshes, 1);

  // Access removed in Google: the new key is turned down too, and so is its renewal. The account is signed out at once,
  // so the home says "Sign in again", and another server's mount asking about the same key doesn't reach Google.
  drive.refuse();
  const tokenCalls = () => drive.requests.filter((request) => request === "POST /token").length;
  await assert.rejects(one.storage.driveKey(homeId, settings, { refused: first.accessToken }), { code: "files_storage_sign_in_again" });
  assert.equal((await row(patDrive.id)).status, "needs-auth");
  const asked = tokenCalls();
  await assert.rejects(two.storage.driveKey(homeId, settings, { refused: first.accessToken }), { code: "files_storage_sign_in_again" });
  assert.equal(tokenCalls(), asked, "Google wasn't asked again");
  assert.equal((await one.storage.describe(as(pat))).signedIn, false);
  await assert.rejects(one.storage.explain(homeId), { code: "files_storage_sign_in_again" }, "a Files page that found the storage not answering says why");
});

test("a mount the home left gets no renewal, even of a key Drive turned down", async (context) => {
  const { drive, pat, homeId, serve, account, as, stored } = await setup(context);
  const patDrive = await account(pat, "pat@example.com");
  const { storage } = serve();
  await storage.choose(homeId, { kind: "drive", accountId: patDrive.id }, as(pat));
  const mounted = (await stored()).settings;
  await storage.choose(homeId, { kind: "mercbot" }, as(pat));
  drive.expire(patDrive.access);
  await assert.rejects(storage.driveKey(homeId, mounted, { refused: patDrive.access }), { code: "files_storage_drive_not_chosen" });
  assert.equal(drive.state.refreshes, 0, "Google wasn't asked");
  assert.equal(await storage.explain(homeId), undefined, "nothing of the Drive it left explains the home's storage");
});

test("Settings → Files sees Mercbot's folder in the bin and the Drive's space; the Files page tells what was last seen", async (context) => {
  const { knex, drive, pat, kim, homeId, serve, account, as, stored, hooks } = await setup(context);
  const patDrive = await account(pat, "pat@example.com");
  const { storage } = serve();
  drive.state.quota = 15 * 1024 ** 3;
  const chosen = await storage.choose(homeId, { kind: "drive", accountId: patDrive.id }, as(pat));
  assert.equal(chosen.folderState, "here");
  assert.deepEqual({ ...chosen.space, at: undefined }, { used: 0, limit: 15 * 1024 ** 3, free: 15 * 1024 ** 3, nearlyFull: false, at: undefined });
  const looks = () => drive.requests.filter((request) => request.startsWith("GET /drive/v3/about")).length;

  // Nearly full under 1 GB free; the Files page (not fresh) asks Drive nothing and tells what Settings saw.
  drive.state.quota = 512 * 1024 ** 2;
  const seen = await storage.describe(as(pat), { fresh: true });
  assert.deepEqual([seen.space.free, seen.space.nearlyFull], [512 * 1024 ** 2, true]);
  const before = looks();
  const filesPage = await storage.describe(as(kim, []));
  assert.equal(looks(), before, "the Files page doesn't look at Drive");
  assert.deepEqual([filesPage.space.nearlyFull, filesPage.folderState], [true, "here"]);

  // The person put Mercbot's folder in the bin.
  const { settings } = await stored();
  drive.files.get(settings.folderId).trashed = true;
  assert.equal((await storage.describe(as(pat), { fresh: true })).folderState, "bin");
  assert.equal((await storage.describe(as(kim, []))).folderState, "bin");

  // The key's renewal looks too: once the Drive has room and the folder is back, the next renewal says so.
  drive.state.quota = 15 * 1024 ** 3;
  drive.files.get(settings.folderId).trashed = false;
  await knex("plugin_accounts").where({ id: patDrive.id }).update({
    tokens: seal({ access: patDrive.access, refresh: patDrive.refresh, expiresAt: Date.now() - 1000 }, VAULT_KEY)
  });
  // The look goes on after the key is given: the test waits for it to be kept.
  const looked = withinOrFail(new Promise((resolve) => {
    hooks.kept = (changes) => changes?.driveLook && resolve();
  }), "the renewal's look being kept");
  assert.equal((await storage.driveKey(homeId, settings)).renewed, true);
  await looked;
  const afterRenewal = await storage.describe(as(kim, []));
  assert.deepEqual([afterRenewal.folderState, afterRenewal.space.nearlyFull], ["here", false]);

  // A key Drive turns down while Settings looks is renewed once, and the look goes on.
  const { accessToken } = await storage.driveKey(homeId, settings);
  drive.expire(accessToken);
  const refreshes = drive.state.refreshes;
  assert.equal((await storage.describe(as(pat), { fresh: true })).folderState, "here");
  assert.equal(drive.state.refreshes, refreshes + 1);

  // What was seen of another folder (a look that landed after the home chose again) is never told of this one.
  await knex("file_storage").where({ workspace_id: homeId }).update({ drive_look: JSON.stringify({ folderId: "another", folder: "bin", used: 1, limit: 1, at: new Date().toISOString() }) });
  const other = await storage.describe(as(kim, []));
  assert.deepEqual([other.folderState, other.space], [null, null]);
});

test("a refused renewal asks to sign in again; the home's choice and its files stay", async (context) => {
  const { knex, drive, pat, kim, homeId, serve, account, as, row, stored } = await setup(context);
  const patDrive = await account(pat, "pat@example.com");
  const { drive: driveStorage, storage, mounted } = serve();
  await storage.choose(homeId, { kind: "drive", accountId: patDrive.id }, as(pat));
  const { settings } = await stored();

  // The person took Mercbot's access back in their Google account, and the key ran out.
  drive.refuse();
  drive.expire(patDrive.access);
  await knex("plugin_accounts").where({ id: patDrive.id }).update({
    tokens: seal({ access: patDrive.access, refresh: patDrive.refresh, expiresAt: Date.now() - 1000 }, VAULT_KEY)
  });
  await assert.rejects(driveStorage.key(homeId, settings), { code: "files_storage_sign_in_again", statusCode: 409, params: { account: "pat@example.com" } });
  const signedOut = await row(patDrive.id);
  assert.deepEqual([signedOut.status, signedOut.tokens], ["needs-auth", null], "the account says to sign in again in Connect accounts too");

  // The bots' files say why, and nothing is opened anywhere else.
  await assert.rejects(storage.folder(homeId), { code: "files_storage_sign_in_again" });
  assert.deepEqual(mounted, []);
  const described = await storage.describe(as(pat));
  assert.deepEqual([described.kind, described.folder, described.signedIn, described.gone, described.canSignIn], ["drive", "Mercbot – Drive test", false, false, true]);
  assert.equal((await storage.describe(as(kim, []))).canSignIn, false, "a member who didn't add it can't sign it in again");
  assert.deepEqual((await stored()).settings, settings, "the home's choice is kept");
  assert.ok(drive.named("Mercbot – Drive test"), "the folder and its files are untouched");
  await assert.rejects(storage.choose(homeId, { kind: "drive", accountId: patDrive.id }, as(pat)), { code: "files_storage_sign_in_again" });

  // Removed from Connect accounts: the files say so, and an owner or admin chooses again.
  await knex("plugin_accounts").where({ id: patDrive.id }).del();
  await assert.rejects(storage.folder(homeId), { code: "files_storage_drive_gone" });
  const gone = await storage.describe(as(pat));
  assert.deepEqual([gone.gone, gone.signedIn, gone.canSignIn], [true, false, false]);
  // The files can't be read there, so they can't move: the home switches only without them, and they stay in the Drive.
  await assert.rejects(storage.choose(homeId, { kind: "mercbot" }, as(pat)), { code: "files_storage_source_unreadable", statusCode: 409 });
  await storage.choose(homeId, { kind: "mercbot", withoutFiles: true }, as(pat));
  const kept = await stored();
  assert.deepEqual([kept.kind, kept.settings], ["mercbot", { driveFolders: { [patDrive.id]: settings.folderId } }], "only which folder Mercbot made is kept");
  assert.equal(await storage.folder(homeId), null);
});

// D-317: the working copy each server keeps of a home's own storage (remoteMounts.js) stays only while that storage is
// still the home's, its Google Drive account still there and signed in, or signed out for less than a day: the servers'
// sweeps ask `storage.kept` every 4 minutes.

/** What a server's mount of the home's chosen Drive was made with (storage.folder): the home and its settings. */
const mountOf = async (homeId, stored) => ({ homeId, settings: { kind: "drive", ...(await stored()).settings } });

test("a home's Google Drive still its choice, its account there, keeps its working copies", async (context) => {
  const { pat, homeId, patDrive, storage, as, stored } = await threeDrives(context);
  await storage.choose(homeId, { kind: "drive", accountId: patDrive.id }, as(pat));
  assert.deepEqual([...await storage.kept([await mountOf(homeId, stored)])], [homeId]);
});

test("a home whose Google Drive account was removed keeps no working copy of it", async (context) => {
  const { knex, pat, homeId, patDrive, storage, as, stored } = await threeDrives(context);
  await storage.choose(homeId, { kind: "drive", accountId: patDrive.id }, as(pat));
  const mounted = await mountOf(homeId, stored);
  await knex("plugin_accounts").where({ id: patDrive.id }).del();
  assert.deepEqual([...await storage.kept([mounted])], []);
});

/**
 * Signs the account out as every sign-out writes it (a refused renewal, the app turning its key down), and answers when
 * the database says it started needing signing in again, in milliseconds.
 */
async function signOut(knex, accountId) {
  await knex("plugin_accounts").where({ id: accountId }).update({ status: "needs-auth", tokens: null, sign_in_state: null, connected_at: null });
  const { signed_out_at: signedOutAt } = await knex("plugin_accounts").where({ id: accountId }).first("signed_out_at");
  return signedOutAt.getTime();
}

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;

// D-80: a save waiting while the account is signed out goes up once it's signed in again, if that's within a day.
test("a home whose Google Drive account has needed signing in again for 23 hours 59 minutes keeps its working copies, with the saves waiting there", async (context) => {
  const { knex, pat, homeId, patDrive, storage, as, stored, clock } = await threeDrives(context);
  await storage.choose(homeId, { kind: "drive", accountId: patDrive.id }, as(pat));
  clock.at = await signOut(knex, patDrive.id) + 23 * HOUR + 59 * MINUTE;
  assert.deepEqual([...await storage.kept([await mountOf(homeId, stored)])], [homeId]);
});

test("a home whose Google Drive account has needed signing in again for 24 hours keeps no working copy of it", async (context) => {
  const { knex, pat, homeId, patDrive, storage, as, stored, clock } = await threeDrives(context);
  await storage.choose(homeId, { kind: "drive", accountId: patDrive.id }, as(pat));
  clock.at = await signOut(knex, patDrive.id) + 24 * HOUR;
  assert.deepEqual([...await storage.kept([await mountOf(homeId, stored)])], []);
});

test("a home whose Google Drive account was signed in again keeps its working copies, however long it was signed out", async (context) => {
  const { knex, pat, homeId, patDrive, storage, as, stored, clock } = await threeDrives(context);
  await storage.choose(homeId, { kind: "drive", accountId: patDrive.id }, as(pat));
  const signedOutAt = await signOut(knex, patDrive.id);
  await knex("plugin_accounts").where({ id: patDrive.id }).update({ status: "connected", connected_at: new Date() });
  clock.at = signedOutAt + 48 * HOUR;
  assert.deepEqual([...await storage.kept([await mountOf(homeId, stored)])], [homeId]);
});

test("an account written signed out again still counts from when it first needed signing in", async (context) => {
  const { knex, patDrive } = await threeDrives(context);
  const first = await signOut(knex, patDrive.id);
  assert.equal(await signOut(knex, patDrive.id), first);
});

test("a home that chose another place keeps no working copy of the Google Drive it left", async (context) => {
  const { pat, homeId, patDrive, storage, as, stored } = await threeDrives(context);
  await storage.choose(homeId, { kind: "drive", accountId: patDrive.id }, as(pat));
  const mounted = await mountOf(homeId, stored);
  await storage.choose(homeId, { kind: "mercbot" }, as(pat));
  assert.deepEqual([...await storage.kept([mounted])], []);
});

test("a deleted home keeps no working copy of its Google Drive", async (context) => {
  const { knex, pat, homeId, patDrive, storage, as, stored } = await threeDrives(context);
  await storage.choose(homeId, { kind: "drive", accountId: patDrive.id }, as(pat));
  const mounted = await mountOf(homeId, stored);
  await knex("workspaces").where({ id: homeId }).del();
  assert.deepEqual([...await storage.kept([mounted])], []);
});

test("which homes' working copies stay is two reads, for 30 homes as for 3", async (context) => {
  const { knex, pat, patDrive, storage, clock } = await threeDrives(context);
  // Signed out an hour ago: each home's copy stays, from when its account started needing signing in again.
  clock.at = await signOut(knex, patDrive.id) + HOUR;
  /** `count` homes keeping their files in Pat's Drive, each in a folder of its own, as servers' mounts have them. */
  async function homesOnDrive(count) {
    const homes = await knex("workspaces").insert(Array.from({ length: count }, (_, at) => ({
      slug: `drive-kept-${randomBytes(4).toString("hex")}-${at}`, name: `Kept ${at}`, owner_user_id: pat, is_personal: false
    }))).returning("id");
    const ids = homes.map((home) => String(home.id));
    made.push(...ids);
    const settings = (at) => ({ accountId: patDrive.id, userId: pat, label: "pat@example.com", folderId: `folder-${at}`, folderName: "Mercbot" });
    await knex("file_storage").insert(ids.map((id, at) => ({ workspace_id: id, kind: "drive", settings: seal(settings(at), VAULT_KEY) })));
    return ids.map((homeId, at) => ({ homeId, settings: { kind: "drive", ...settings(at) } }));
  }
  const counted = async (mounted) => {
    const { answer, queries } = await queriesAndAnswer(knex, () => storage.kept(mounted));
    return { kept: answer.size, queries };
  };
  const made = [];
  try {
    assert.deepEqual(await counted(await homesOnDrive(3)), { kept: 3, queries: 2 });
    assert.deepEqual(await counted(await homesOnDrive(30)), { kept: 30, queries: 2 });
  } finally {
    await knex("workspaces").whereIn("id", made).del();
  }
});
