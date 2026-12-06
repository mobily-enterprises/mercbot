import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test from "node:test";
import { seal } from "../../packages/account/src/server/vaultCrypto.js";
import { FILES_OWNS } from "../../packages/files/src/server/FilesFeature.js";
import { createStorageSettings } from "../../packages/files/src/server/storageSettings.js";
import { ownedHandles } from "../support/ownedHandles.mjs";
import { queriesAndAnswer } from "../support/queryCount.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";

// Which of a person's homes keep their files in a Google Drive account the person added (D-80, D-111), for a batch of
// homes at once, as an account deleted leaves every home it is in: the homes' storage in one statement however many
// homes, and each home a Drive of theirs holds asks its account once. Drive is a stand-in that answers every account.
assert.ok(process.env.TEST_DB_NAME?.trim(), "TEST_DB_NAME must identify a disposable test database.");
assert.equal(process.env.DB_NAME, process.env.TEST_DB_NAME, "DB_NAME must match the dedicated TEST_DB_NAME.");

const KEY = randomBytes(32);
const env = Object.freeze({ MERCBOT_VAULT_KEY: KEY.toString("base64") });

test("whose Drive holds each of 2 or 40 homes' files: the same statements and Drive lookups for 40 homes as for 2", async (context) => {
  const knex = await connectTestDatabase();
  const [pat, kim] = (await knex("users").orderBy("id").limit(2).pluck("id")).map(String);
  assert.ok(pat && kim, "the test database needs two users");
  const stamp = randomBytes(5).toString("hex");
  const homes = (await knex("workspaces")
    .insert(Array.from({ length: 40 }, (_, index) => ({ slug: `drives-${index}-${stamp}`, name: `Home ${index}`, owner_user_id: pat, is_personal: false })))
    .returning("id")).map((row) => String(row.id));
  context.after(async () => {
    await knex("file_storage").whereIn("workspace_id", homes).del();
    await knex("workspaces").whereIn("id", homes).del();
    await knex.destroy();
  });
  const driveOf = (userId, label) => ({ kind: "drive", accountId: `${label}-account`, userId, label, folderId: `${label}-folder` });
  // Home 0's files are in Pat's Drive; home 1's are moving into it from Mercbot's storage. Of the others, every third is
  // in Kim's Drive, every third on WebDAV, and the rest on Mercbot's storage with no row.
  const row = (home, kind, settings, move = null) => ({
    workspace_id: home, kind, settings: seal(settings, KEY), ...(move ? { move: { target: seal(move, KEY) }, move_status: "running" } : {})
  });
  await knex("file_storage").insert([
    row(homes[0], "drive", driveOf(pat, "pat@example.com")),
    row(homes[1], "mercbot", {}, driveOf(pat, "family@example.com")),
    ...homes.slice(2).flatMap((home, index) => index % 3 === 0
      ? [row(home, "drive", driveOf(kim, "kim@example.com"))]
      : index % 3 === 1 ? [row(home, "webdav", { url: "https://dav.example.com", user: "pat", password: "secret", vendor: "other" })] : [])
  ]);

  const { features } = await ownedHandles(knex, context, { "mercbot.files": FILES_OWNS });
  const { resources, systemContext } = features["mercbot.files"];
  const lookups = [];
  const drive = { account: async (homeId, place) => (lookups.push([String(homeId), place.accountId]), { id: place.accountId, pluginId: "google-drive" }) };
  const storage = createStorageSettings({ fileStorage: resources.fileStorage, systemContext, env, mounts: {}, drive, moves: {} });

  const held = async (ids) => {
    lookups.length = 0;
    const { answer, queries } = await queriesAndAnswer(knex, () => storage.heldInTheirDrives(ids, pat));
    return { answer: [...answer], queries, lookups: [...lookups] };
  };
  const expected = [
    [homes[0], { account: "pat@example.com", moving: false, into: false }],
    [homes[1], { account: "family@example.com", moving: true, into: true }]
  ];
  const few = await held(homes.slice(0, 2));
  const many = await held(homes);
  assert.deepEqual(few.answer, expected);
  assert.deepEqual(many.answer.sort(([a], [b]) => Number(a) - Number(b)), expected, "never Kim's Drive, WebDAV or Mercbot's storage");
  assert.deepEqual([few.queries, many.queries], [1, 1], "one statement for 2 homes and for 40");
  assert.deepEqual(many.lookups.sort(), [[homes[0], "pat@example.com-account"], [homes[1], "family@example.com-account"]].sort(),
    "only the homes a Drive of Pat's holds ask its account");
  assert.deepEqual([...(await storage.heldInTheirDrives([], pat))], []);
});
