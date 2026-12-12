import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { createMediaGuard } from "../../packages/account/src/server/mediaCheck.js";
import { FILES_OWNS } from "../../packages/files/src/server/FilesFeature.js";
import { createFileStore } from "../../packages/files/src/server/fileStore.js";
import { createFileTransfer } from "../../packages/files/src/server/fileTransfer.js";
import { createMediaChecks } from "../../packages/files/src/server/mediaChecks.js";
import { memberOptions } from "../support/botRecords.mjs";
import { PICTURE } from "../support/browser.mjs";
import { seedChat } from "../support/chatFixtures.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { ownedHandles } from "../support/ownedHandles.mjs";
import { queriesDuring } from "../support/queryCount.mjs";
import { tempFolder } from "../support/tempFolder.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";

// Copy to… and Move to… (D-120) on the bots' records and the test database: the room a bot's transfer card names, found
// by its name (fileTransfer.js chatNamed), and the pictures a copy brings, queued for a copy's check 200 at a time
// (D-90), each batch once it has reached where the home's files are kept (D-91).

/** A home of Anna's, its files in a folder of the test's own, with a checker that allows everything; removed after. */
async function namedHome(context) {
  const knex = await connectTestDatabase();
  const cleanup = cleanupStack(context);
  cleanup.after(() => knex.destroy());
  const [anna] = (await knex("users").orderBy("id").limit(1).pluck("id")).map(String);
  assert.ok(anna, "the test database needs a user");
  const [row] = await knex("workspaces").insert({ slug: `attic-${randomBytes(5).toString("hex")}`, name: "Attic", owner_user_id: anna, is_personal: false }).returning("id");
  const homeId = String(row.id);
  await knex("workspace_memberships").insert({ workspace_id: homeId, user_id: anna, role_sid: "owner", status: "active" });
  cleanup.after(async () => {
    await knex("media_checks").where({ workspace_id: homeId }).del();
    await knex("workspaces").where({ id: homeId }).del();
  });
  const volume = await tempFolder(cleanup, "mercbot-transfer-batches-");
  const { records, features } = await ownedHandles(knex, cleanup, { "mercbot.files": FILES_OWNS });
  const { resources, systemContext } = features["mercbot.files"];
  // How often the copy waited for the home's files to reach where they're kept.
  const settled = { count: 0 };
  const store = createFileStore({ root: "", fallback: volume, ownStorage: async () => null, settle: async () => { settled.count += 1; }, explain: async () => {} });
  const checker = { check: async () => ({ verdict: "allow" }), checkText: async () => ({ verdict: "allow" }) };
  const media = createMediaChecks({ guard: createMediaGuard(checker), mediaChecks: resources.mediaChecks, systemContext, store, records: null, notices: null });
  const transfer = createFileTransfer({ files: { store, pages: null, media }, records });
  return { knex, anna, homeId, store, settled, transfer, call: memberOptions({ userId: anna, homeId }) };
}

test("two open chats of the name a transfer card gives are refused as ambiguous, naming it", async (context) => {
  const f = await namedHome(context);
  await seedChat(f.knex, { homeId: f.homeId, kind: "public", title: "Attic", people: [f.anna] });
  await seedChat(f.knex, { homeId: f.homeId, kind: "public", title: "Attic", people: [f.anna] });
  await assert.rejects(f.transfer.chatNamed("Attic", { userId: f.anna }, f.call), {
    name: "FilesError",
    statusCode: 409,
    code: "files_place_ambiguous",
    message: "More than one room or chat is called \"Attic\".",
    params: { name: "Attic" }
  });
});

test("an open chat of the name a transfer card gives wins over an archived one of the same name", async (context) => {
  const f = await namedHome(context);
  const archived = await seedChat(f.knex, { homeId: f.homeId, kind: "public", title: "Attic", people: [f.anna] });
  const open = await seedChat(f.knex, { homeId: f.homeId, kind: "public", title: "Attic", people: [f.anna] });
  await f.knex("conversations").where({ id: archived.id }).update({ archived_at: f.knex.fn.now() });
  assert.equal(await f.transfer.chatNamed("Attic", { userId: f.anna }, f.call), open.id);
});

test("the pictures a copy brings are queued for a check 200 at a time: 1 batch for 3, 3 for 450, every one queued", async (context) => {
  const f = await namedHome(context);
  const home = f.store.homePlace(f.homeId);
  /** Copies a folder of `count` pictures; how many inserts into media_checks and waits for the files it took. */
  const copied = async (folder, count) => {
    const dir = await f.store.resolve(home, `/files/shared/${folder}`);
    await fs.mkdir(dir, { recursive: true });
    await Promise.all(Array.from({ length: count }, (_, index) => fs.writeFile(path.join(dir, `p${index}.png`), PICTURE)));
    f.settled.count = 0;
    const inserts = await queriesDuring(f.knex, async () => {
      const answer = await f.transfer.transfer({ homeId: f.homeId, userId: f.anna, mode: "copy", from: { place: { kind: "home" }, path: `/files/shared/${folder}` }, to: { place: { kind: "home" }, folder: "/files/shared/Copies" } }, f.call);
      assert.deepEqual(answer, { path: `/files/shared/Copies/${folder}` });
    }, { matching: /insert into "media_checks"/u });
    const queued = await f.knex("media_checks").where({ workspace_id: f.homeId }).whereLike("path", `/files/shared/Copies/${folder}/%`).count({ count: "*" }).first();
    return { inserts, settled: f.settled.count, queued: Number(queued.count) };
  };
  // Each batch waits for its files to arrive; the copy waits once more as it ends, for what isn't a picture too.
  assert.deepEqual(await copied("Few", 3), { inserts: 1, settled: 2, queued: 3 });
  assert.deepEqual(await copied("Many", 450), { inserts: 3, settled: 4, queued: 450 });
});
