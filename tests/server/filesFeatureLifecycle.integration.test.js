import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { startTestFeatures } from "@jskit-ai/resource-runtime/test";
import { UsersExtensionsProvider } from "@jskit-ai/users-core/server/UsersExtensionsProvider";
import { UsersIdentityProvider } from "@jskit-ai/users-core/server/UsersIdentityProvider";
import { WorkspaceRecordsFeature } from "@jskit-ai/workspaces-core/test/WorkspaceRecordsFeature";
import { seal } from "../../packages/account/src/server/vaultCrypto.js";
import { BotRecordsFeature } from "../../packages/bots/src/server/records/BotRecordsFeature.js";
import { FilesFeature } from "../../packages/files/src/server/FilesFeature.js";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { moduleClock } from "../support/moduleClock.mjs";
import { startS3Bucket } from "../support/s3Bucket.mjs";
import { tempFolder } from "../support/tempFolder.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";
import { testServerEnv } from "../support/testEnv.mjs";
import { separateHome } from "../support/homes.mjs";
import { sealedValuesFor } from "../support/sealedValues.mjs";

// The files feature as a server starts and stops it (FilesFeature.js), on the test database, with its files in the
// files bucket (D-91, the stand-in every bucket test uses): once the server listens, what it writes in its working copy
// goes to the bucket on every server, every server removes the working copies of homes' own storage its last run left
// (D-317), and only a web server sweeps the moves of homes' files and the media checks waiting (D-131); as it stops (D-19), what was written here reaches the bucket, a look at a home's Google Drive that a
// key renewal began is kept, and apps' programs are refused. Its routes are registered nowhere, and Google Drive is the
// key's own fetch, which the test answers.

const PUSH_EVERY_MS = 5000;
/** The sweeps' looks: when the first move's lease runs out (file_storage), when the first media check is due (media_checks). */
const SWEPT = /from "(file_storage|media_checks)"/u;

/** The test database, a home of the test's own and its owner; all gone once the test ends. */
async function database(context) {
  const knex = await connectTestDatabase();
  const cleanup = cleanupStack(context);
  cleanup.after(() => knex.destroy());
  const stamp = `${Date.now()}${randomBytes(3).toString("hex")}`;
  const [owner] = await knex("users")
    .insert({ auth_provider: "test", auth_provider_user_sid: `ff-${stamp}`, email: `ff-${stamp}@example.com`, username: `ff${stamp}`, display_name: "Pat" })
    .returning("id");
  cleanup.after(() => knex("users").where({ id: owner.id }).del());
  const homeId = await separateHome(knex, owner.id);
  cleanup.after(() => knex("workspaces").where({ id: homeId }).del());
  return { knex, cleanup, homeId, ownerId: String(owner.id) };
}

/**
 * The files feature started as a server of `role` starts it, beside the owners of the tables it reads, with its files
 * in the bucket `s3` and its data folder `dir`: `listen()` runs what it set to run once the server listens, `stop()` shuts
 * the features down (once).
 * `accessToken` answers for a home's Google Drive account (connections.accessToken).
 */
async function startFiles({ knex, cleanup }, { role, s3, vault = randomBytes(32), accessToken = async () => assert.fail("no Drive key is asked for") }) {
  const dir = await tempFolder(cleanup, "mercbot-files-feature-");
  const hooks = [];
  const vaultKey = vault.toString("base64");
  const { capabilities, stop } = await startTestFeatures({
    knex,
    features: [BotRecordsFeature, WorkspaceRecordsFeature, UsersIdentityProvider, UsersExtensionsProvider, FilesFeature],
    requires: { files: "mercbot.files" },
    inputs: {
      "runtime.env": testServerEnv({
        ...s3.env,
        APP_ENV: "test",
        MERCBOT_SERVER_ROLE: role,
        MERCBOT_DATA_DIR: dir,
        MERCBOT_FILES_DIR: path.join(dir, "files"),
        MERCBOT_VAULT_KEY: vaultKey
      }),
      "runtime.http": { router: { register() {} } },
      "runtime.fastify": {
        addHook: (name, hook) => hooks.push([name, hook]),
        register: async () => {},
        server: { address: () => ({ address: "127.0.0.1", family: "IPv4", port: 3000 }) }
      },
      "runtime.uploads": {},
      "runtime.storage": { getMount: () => ({ driver: {} }), mount() {} },
      "runtime.config": {},
      "mercbot.integrations": { connections: { accessToken } },
      "mercbot.notices": { publish: async () => {}, publishMany: async () => {}, subscribe: () => () => {} },
      "mercbot.meter": {},
      // The account's sealed values, as a server's account feature hands them over: Mercbot's own keeper.
      "mercbot.account": { sealed: sealedValuesFor({ MERCBOT_VAULT_KEY: vaultKey }) },
      "mercbot.account.sweeps": { useFilesSync() {} },
      "mercbot.apps": { useRecordFiles() {}, useComputer() {} },
      // A copy that checks pictures and videos (D-90), so there are media checks to sweep.
      "mercbot.media-check": { check: async () => ({ verdict: "allow" }), checkText: async () => ({ verdict: "allow" }) }
    }
  });
  let stopping = null;
  const stopOnce = () => (stopping ??= stop());
  cleanup.after(stopOnce);
  return {
    files: capabilities.files,
    dir,
    stop: stopOnce,
    listen: async () => {
      for (const [name, hook] of hooks) if (name === "onListen") await hook();
    }
  };
}

/** The tables the sweeps' looks have asked the database about since this was called (SWEPT), each once, as each goes out. */
function sweptTables(knex) {
  const seen = new Set();
  const asked = (query) => {
    const table = SWEPT.exec(String(query?.sql || ""))?.[1];
    if (table) seen.add(table);
  };
  knex.on("query", asked);
  return { tables: () => [...seen].sort(), stop: () => knex.removeListener("query", asked) };
}

/** Lets every statement asked for before it go first: a statement of the test's own, asked for after them, answered. */
const statementsBefore = (knex) => knex.raw("select 1");

/** Waits a turn of the event loop at a time until `done()`, failing in words after 10 seconds, which only a hang takes. */
async function until(done, what) {
  const end = Date.now() + 10_000;
  while (!done()) {
    if (Date.now() > end) assert.fail(`Never ${what}.`);
    await new Promise((resolve) => setImmediate(resolve));
  }
}

/** A file written in the home's shared folder of the working copy, which nothing settles: the push or a stop sends it. */
async function written(files, homeId, name) {
  const { shared } = await files.store.prepare(files.store.placeFor({ homeId, chatId: 12, chatKind: "public", botId: 7 }));
  await writeFile(path.join(shared, name), `${name}, written here`);
  return `homes/${homeId}/shared/${name}`;
}

test("a computers server sends what it writes to the files bucket once it listens", async (context) => {
  const kit = await database(context);
  const s3 = await startS3Bucket(kit.cleanup);
  const timer = moduleClock(context, "filesVolume.js");
  const { files, listen } = await startFiles(kit, { role: "computers", s3 });
  assert.equal(await files.volume.available(), true);
  const file = await written(files, kit.homeId, "notes.txt");

  await listen();

  const end = Date.now() + 10_000;
  while (!s3.objects.has(file)) {
    if (Date.now() > end) assert.fail("Never sent the file written here to the bucket.");
    await timer.advance(PUSH_EVERY_MS);
    for (let turn = 0; turn < 100 && !s3.objects.has(file); turn += 1) await new Promise((resolve) => setImmediate(resolve));
  }
  assert.equal(s3.objects.get(file).body.subarray(0, 4).toString(), "MBF1");
});

test("a computers server removes the working copies of homes' own storage its last run left, once it listens", async (context) => {
  const kit = await database(context);
  const s3 = await startS3Bucket(kit.cleanup);
  const { dir, listen } = await startFiles(kit, { role: "computers", s3 });
  const leftover = path.join(dir, "mounts", kit.homeId);
  await mkdir(leftover, { recursive: true });
  await writeFile(path.join(leftover, "notes.txt"), "a copy of the home's Google Drive, from the server's last run");

  await listen();

  await until(() => !existsSync(leftover), "removed the working copy the server's last run left");
});

test("a computers server sweeps neither the moves of homes' files nor the media checks once it listens", async (context) => {
  const kit = await database(context);
  const s3 = await startS3Bucket(kit.cleanup);
  const { listen } = await startFiles(kit, { role: "computers", s3 });
  const swept = sweptTables(kit.knex);
  kit.cleanup.after(swept.stop);
  // A web server beside it, on its own connection, listening just after it: once its sweeps have looked, this
  // server's would have too, had it started them.
  const control = await database(context);
  const web = await startFiles(control, { role: "web", s3 });
  const webSwept = sweptTables(control.knex);
  control.cleanup.after(webSwept.stop);

  await listen();
  await web.listen();

  await until(() => webSwept.tables().length === 2, `saw the web server's sweeps look, only at ${webSwept.tables().join(", ") || "neither"}`);
  await statementsBefore(kit.knex);
  assert.deepEqual(swept.tables(), []);
});

test("a web server sweeps the moves of homes' files and the media checks once it listens", async (context) => {
  const kit = await database(context);
  const s3 = await startS3Bucket(kit.cleanup);
  const { listen } = await startFiles(kit, { role: "web", s3 });
  const swept = sweptTables(kit.knex);
  kit.cleanup.after(swept.stop);

  await listen();

  await until(() => swept.tables().length === 2, `looked at the moves and the media checks, only at ${swept.tables().join(", ") || "neither"}`);
  assert.deepEqual(swept.tables(), ["file_storage", "media_checks"]);
});

test("the files feature's shutdown sends to the files bucket what was written here and not yet sent", async (context) => {
  const kit = await database(context);
  const s3 = await startS3Bucket(kit.cleanup);
  const { files, listen, stop } = await startFiles(kit, { role: "web", s3 });
  assert.equal(await files.volume.available(), true);
  await listen();
  const file = await written(files, kit.homeId, "last-words.txt");
  assert.equal(s3.objects.has(file), false, "not sent before the server stops");

  await stop();

  assert.equal(s3.objects.has(file), true);
  assert.equal(s3.objects.get(file).body.subarray(0, 4).toString(), "MBF1");
});

test("after the files feature's shutdown an app's program is refused: the server is shutting down", async (context) => {
  const kit = await database(context);
  const s3 = await startS3Bucket(kit.cleanup);
  const { files, stop } = await startFiles(kit, { role: "web", s3 });

  await stop();

  await assert.rejects(files.programs.run({ workspaceId: kit.homeId, botId: "7", command: "python3 main.py" }), (error) => {
    assert.deepEqual([error.programRefusal, error.message], ["unavailable", "This server is shutting down; try again in a moment."]);
    return true;
  });
});

test("the files feature's shutdown waits for the look at a home's Google Drive a key renewal began, and keeps what it saw", async (context) => {
  const kit = await database(context);
  const s3 = await startS3Bucket(kit.cleanup);
  const vault = randomBytes(32);
  const mounted = { accountId: "41", userId: kit.ownerId, label: "Pat's Drive", folderId: "folder-1", folderName: "Mercbot" };
  await kit.knex("file_storage").insert({ workspace_id: kit.homeId, kind: "drive", settings: seal(mounted, vault) });
  kit.cleanup.after(() => kit.knex("file_storage").where({ workspace_id: kit.homeId }).del());
  // Drive answers the look only once the test lets it: the folder is there, and 10 of the Drive's 1,000 bytes are used.
  let answer;
  const answered = new Promise((resolve) => { answer = resolve; });
  let asked;
  const lookAsked = new Promise((resolve) => { asked = resolve; });
  const drive = async (url) => {
    asked();
    await answered;
    return Response.json(String(url).includes("/drive/v3/about") ? { storageQuota: { limit: "1000", usage: "10" } } : { trashed: false });
  };
  const { files, stop } = await startFiles(kit, {
    role: "web",
    s3,
    vault,
    accessToken: async () => ({ accessToken: "renewed-key", expiresAt: Date.now() + 3_600_000, renewed: true, fetch: drive })
  });
  // The mount's rclone asks for the key; this server renewed it, so it looks at the Drive.
  assert.equal((await files.storage.driveKey(kit.homeId, mounted)).accessToken, "renewed-key");
  await lookAsked;

  let ended = false;
  const stopped = stop().then(() => {
    ended = true;
    return "stopped";
  });
  // The rest of the shutdown done (its own statements answered after the ones it asked for first), it waits on the look.
  await statementsBefore(kit.knex);
  for (let turn = 0; turn < 100; turn += 1) await new Promise((resolve) => setImmediate(resolve));
  assert.equal(ended, false, "the shutdown ended before the look at the Drive");
  answer();
  assert.equal(await stopped, "stopped");

  const { drive_look: look } = await kit.knex("file_storage").where({ workspace_id: kit.homeId }).first("drive_look");
  assert.deepEqual({ ...look, at: typeof look.at }, { folderId: "folder-1", folder: "here", used: 10, limit: 1000, at: "string" });
});
