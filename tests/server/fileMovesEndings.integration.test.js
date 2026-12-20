import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { moduleClock } from "../support/moduleClock.mjs";
import { ownedHandles } from "../support/ownedHandles.mjs";
import { requestContextOptions } from "../support/requestContextOptions.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";
import { createFileMoves } from "../../packages/files/src/server/fileMoves.js";
import { FILES_OWNS } from "../../packages/files/src/server/FilesFeature.js";
import { createStorageSettings } from "../../packages/files/src/server/storageSettings.js";
import { sealedValuesFor } from "../support/sealedValues.mjs";

// How a move of a home's files ends (fileMoves.js, D-80) when the copy never matches, and the move's refusals: one
// move at a time, and no cancel with none going. Settings → Files chooses through storageSettings.js on the disposable
// test database, with the moves' own module; rclone is a stand-in for the home's mounts (remoteMounts.js transfer),
// answering each run as rclone's exit code and output do, so no rclone is installed. The moves' beat is held on a
// clock that never moves: each move here ends long before its first beat.
const VAULT = randomBytes(32).toString("base64");
const WEBDAV = { kind: "webdav", url: "https://dav.example.com/files", user: "pat", password: "webdav-password-for-tests" };
const ENDED = ["done", "failed", "cancelled"];

/** rclone's answers: `size` two files of 10 bytes at both ends, `sync` copied, `check` found differences. */
function standInRclone() {
  const ran = [];
  const answer = (code, stdout = "") => ({ code, stdout, errors: code ? ["2 differences found"] : [], started: true });
  const transfer = async (_homeId, [command]) => {
    ran.push(command);
    if (command === "size") return answer(0, JSON.stringify({ count: 2, bytes: 10 }));
    return answer(command === "check" ? 1 : 0);
  };
  return { ran, mounts: { transfer, check: async () => {}, stop: async () => {}, folder: async () => "/mounted", refusal: async () => {} } };
}

async function setup(context) {
  moduleClock(context, "packages/files/src/server/fileMoves.js");
  const cleanup = cleanupStack(context);
  const knex = await connectTestDatabase();
  cleanup.after(() => knex.destroy());
  const own = await fs.mkdtemp(path.join(os.tmpdir(), "mercbot-move-endings-"));
  cleanup.after(() => fs.rm(own, { recursive: true, force: true }));
  const [pat] = (await knex("users").orderBy("id").limit(1)).map((user) => String(user.id));
  const [home] = await knex("workspaces").insert({ slug: `move-endings-${Date.now().toString(36)}-${randomBytes(3).toString("hex")}`, name: "Move endings", owner_user_id: pat, is_personal: false }).returning("id");
  const homeId = String(home.id);
  cleanup.after(() => knex("workspaces").where({ id: homeId }).del());
  await knex("workspace_memberships").insert({ workspace_id: homeId, user_id: pat, role_sid: "owner", status: "active" });
  cleanup.after(() => knex("file_storage").where({ workspace_id: homeId }).del());
  const { features } = await ownedHandles(knex, context, { "mercbot.files": FILES_OWNS });
  const { resources, systemContext } = features["mercbot.files"];
  // The move's end, heard as its write lands: the handle is frozen, so the moves get one that tells.
  let ended;
  const end = new Promise((resolve) => (ended = resolve));
  const fileStorage = Object.create(resources.fileStorage, {
    patchWhere: { value: async (...args) => {
      const answer = await resources.fileStorage.patchWhere(...args);
      if (ENDED.includes(args[1]?.moveStatus)) ended(args[1].moveStatus);
      return answer;
    } }
  });
  const env = { APP_ENV: "test", MERCBOT_VAULT_KEY: VAULT };
  const { ran, mounts } = standInRclone();
  const store = { ownFolder: async () => own, settle: async () => {}, removeOwnFolder: async () => {} };
  const drive = { accounts: async () => [] };
  const moves = createFileMoves({ fileStorage, systemContext, env, store, mounts, drive, runs: { runningBefore: async () => false }, sealed: sealedValuesFor(env) });
  const storage = createStorageSettings({ fileStorage, systemContext, env, mounts, drive, moves, sealed: sealedValuesFor(env) });
  const as = requestContextOptions({ user: { id: pat }, workspace: { id: homeId, name: "Move endings" }, permissions: ["workspace.settings.update"] });
  const row = () => knex("file_storage").where({ workspace_id: homeId }).first();
  return { homeId, moves, storage, as, ran, end, row };
}

test("a copy that still differs after 3 checks fails the move, saying so, and the home stays on its storage", async (context) => {
  const { homeId, storage, as, ran, end, row } = await setup(context);
  await storage.choose(homeId, WEBDAV, as);
  assert.equal(await end, "failed");
  // The first copy, then a check and another copy twice, and the third check that still differs.
  assert.deepEqual(ran, ["size", "sync", "size", "size", "check", "sync", "size", "size", "check", "sync", "size", "size", "check"]);
  const { move } = await storage.describe(as);
  assert.deepEqual([move.status, move.error, move.sourceUnreadable], ["failed", "The copy didn't match this home's files after 3 tries.", false]);
  assert.equal((await row()).kind, "mercbot", "the home stays on Mercbot's storage");
});

test("another choice while a move of the home's files is going is refused: one move at a time", async (context) => {
  const { homeId, moves, storage, as, end } = await setup(context);
  let release;
  const held = new Promise((resolve) => (release = resolve));
  moves.whenStarting(() => held);
  await storage.choose(homeId, WEBDAV, as);
  await assert.rejects(storage.choose(homeId, { kind: "mercbot" }, as), {
    statusCode: 409,
    code: "files_storage_move_going",
    message: "This home's files are being moved. Wait until that's done, or cancel it."
  });
  await storage.cancelMove(homeId, as);
  release();
  assert.equal(await end, "cancelled");
});

test("cancelling when no move of the home's files is going is refused", async (context) => {
  const { homeId, storage, as } = await setup(context);
  await assert.rejects(storage.cancelMove(homeId, as), {
    statusCode: 409,
    code: "files_storage_move_none",
    message: "This home's files aren't being moved."
  });
});
