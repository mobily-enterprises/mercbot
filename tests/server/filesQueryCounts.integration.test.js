import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test, { after } from "node:test";
import { createMediaGuard } from "../../packages/account/src/server/mediaCheck.js";
import { createFileStore } from "../../packages/files/src/server/fileStore.js";
import { createFilesVolume } from "../../packages/files/src/server/filesVolume.js";
import { createMediaChecks } from "../../packages/files/src/server/mediaChecks.js";
import { createShell } from "../../packages/files/src/server/shell.js";
import { createShellRuns } from "../../packages/files/src/server/shellRuns.js";
import { startChatRecords } from "../support/botRecords.mjs";
import { PICTURE } from "../support/browser.mjs";
import { seedChat } from "../support/chatFixtures.mjs";
import { queriesDuring } from "../support/queryCount.mjs";
import { startS3Bucket } from "../support/s3Bucket.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";

// What the files feature's sweeps cost: stopping the command runs whose server went away, a sweep of the media checks
// waiting (D-90) and the hourly sweep of week-old command outputs in the files bucket (D-48, D-91) each cost the same
// statements, or bucket requests, at a few rows or files as at a realistic number; what grows is named, and is the
// work itself.
assert.ok(process.env.TEST_DB_NAME?.trim(), "TEST_DB_NAME must identify a disposable test database.");
assert.equal(process.env.DB_NAME, process.env.TEST_DB_NAME, "DB_NAME must match the dedicated TEST_DB_NAME.");

const knex = await connectTestDatabase();
after(() => knex.destroy());

/** A home of Anna's with a bot in one chat: its chat_bots id is `seat`. */
async function home(context) {
  const [anna] = (await knex("users").orderBy("id").limit(1).pluck("id")).map(String);
  const [row] = await knex("workspaces").insert({ slug: `files-counts-${randomBytes(5).toString("hex")}`, name: "Counts", owner_user_id: anna, is_personal: false }).returning("id");
  const homeId = String(row.id);
  context.after(() => knex("workspaces").where({ id: homeId }).del());
  const bot = String((await knex("bots").insert({ workspace_id: homeId, made_by: anna, name: "Busy", color: "#1E86FC" }).returning("id"))[0].id);
  const chat = await seedChat(knex, { homeId, kind: "public", title: "Work", people: [anna], bots: [bot] });
  return { anna, homeId, bot, chat, seat: String(chat.chatBotIds.get(bot)) };
}

test("stopping the runs whose server stopped heartbeating costs the same statements for 3 runs as for 60", async (context) => {
  const { systemContext, files } = await startChatRecords(knex, context);
  const { anna, homeId, seat } = await home(context);
  const runs = createShellRuns({ shellRuns: files.shellRuns, systemContext });
  const stale = (count) => knex.batchInsert("shell_runs", Array.from({ length: count }, () => ({
    workspace_id: homeId, chat_bot_id: seat, user_id: anna, script: "sleep 9", server: "gone", status: "running",
    heartbeat_at: knex.raw("now() - interval '10 minutes'")
  })), 500);
  // One that still beats stays running.
  await knex("shell_runs").insert({ workspace_id: homeId, chat_bot_id: seat, user_id: anna, script: "sleep 9", server: "here", status: "running" });

  await stale(3);
  let stopped = [];
  const few = await queriesDuring(knex, async () => {
    stopped = await runs.stopStale(60);
  });
  assert.equal(stopped.length, 3);
  await stale(60);
  const many = await queriesDuring(knex, async () => {
    stopped = await runs.stopStale(60);
  });
  assert.equal(stopped.length, 60);
  assert.ok(stopped.every((row) => row.status === "stopped" && row.chat_bot_id === seat && row.workspace_id === homeId));
  assert.deepEqual([few, many], [7, 7]);
  assert.equal(await knex("shell_runs").where({ workspace_id: homeId, status: "running" }).count("* as n").first().then((one) => Number(one.n)), 1);
});

test("a media sweep takes a batch: its statements are the same with 3 rows due as with 200, whether the checker answers or can't", async (context) => {
  const { systemContext, files } = await startChatRecords(knex, context);
  const { anna, homeId, seat, chat, bot } = await home(context);
  const volume = await fs.mkdtemp(path.join(os.tmpdir(), "mercbot-media-counts-"));
  await fs.writeFile(path.join(volume, ".mercbot-files"), "");
  context.after(async () => {
    await knex("media_checks").where({ workspace_id: homeId }).del();
    await fs.rm(volume, { recursive: true, force: true });
  });
  const store = createFileStore({ root: volume, ownStorage: async () => null, settle: async () => {}, explain: async () => {} });
  const place = store.placeFor({ homeId, chatId: chat.id, chatKind: "public", botId: bot });
  await store.prepare(place);
  await fs.writeFile(await store.resolve(place, "/files/chat/cat.png"), PICTURE);
  let verdict = "allow";
  const copy = { check: async () => ({ verdict }), checkText: async () => ({ verdict: "allow" }) };
  const checks = createMediaChecks({ guard: createMediaGuard(copy), mediaChecks: files.mediaChecks, systemContext, store });
  const due = async (count) => {
    await knex("media_checks").where({ workspace_id: homeId }).del();
    await knex.batchInsert("media_checks", Array.from({ length: count }, () => ({
      workspace_id: homeId, origin: "saved_file", place: JSON.stringify(place), path: "/files/chat/cat.png", chat_bot_id: seat, user_id: anna,
      conversation_id: chat.id, check_after: knex.raw("now() - interval '1 second'")
    })), 500);
  };
  const rows = () => knex("media_checks").where({ workspace_id: homeId })
    .select("attempts", knex.raw("round(extract(epoch from check_after - now()))::int as wait"));
  const sweep = async () => {
    let taken = 0;
    const statements = await queriesDuring(knex, async () => {
      taken = await checks.sweep();
    });
    return { taken, statements };
  };

  await due(3);
  const few = await sweep();
  await due(200);
  const many = await sweep();
  assert.deepEqual([few.taken, many.taken], [3, 25], "a batch of 25");
  assert.equal((await rows()).length, 175, "the 25 checked go");
  assert.equal(many.statements, few.statements, `3 rows took ${few.statements} statements, 25 of 200 took ${many.statements}`);

  // A checker that can't answer: every row taken waits again, longer each time, and the sweep costs the same.
  verdict = "unavailable";
  await due(3);
  const downFew = await sweep();
  await due(200);
  const downMany = await sweep();
  assert.deepEqual([downFew.taken, downMany.taken], [3, 25]);
  const after = await rows();
  assert.deepEqual(after.filter((row) => row.attempts === 1).map((row) => row.wait), Array(25).fill(60), "the 25 taken wait a minute");
  assert.equal(after.filter((row) => row.attempts === 0).length, 175);
  assert.equal(downMany.statements, downFew.statements, `3 rows took ${downFew.statements} statements, 25 of 200 took ${downMany.statements}`);
});

// The files key, kept in memory as the database keeps it (tests/server/filesKeys.integration.test.js).
const keptKeys = new Map();
const keys = Object.freeze({
  async keep(bucket, record) {
    if (!keptKeys.has(bucket)) keptKeys.set(bucket, record);
    return keptKeys.get(bucket);
  }
});

test("the hourly sweep of week-old command outputs lists the bucket's runs in as many requests at 3 outputs as at 60, and removes the old one alone", async (context) => {
  const s3 = await startS3Bucket(context);
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), "mercbot-runs-counts-"));
  const env = { ...s3.env, MERCBOT_FILES_DIR: folder };
  const volume = createFilesVolume({ env, folder, keys, log: () => {} });
  const store = createFileStore({ root: folder, fallback: folder, volume, ownStorage: async () => null, settle: async () => {}, explain: async () => {} });
  context.after(async () => {
    await volume.stop();
    await fs.rm(folder, { recursive: true, force: true });
  });
  assert.equal(await volume.available(), true);
  const runs = { stopStale: async () => [], runningAmong: async () => new Set(), running: async () => false };
  const internet = { limits: {}, removeOld: async () => 0 };
  const weekOld = new Date(Date.now() - 8 * 86400 * 1000);
  let written = 0;
  const outputs = async (count) => {
    const keys = [];
    for (let at = 0; at < count; at += 1) {
      const seat = String(100 + (written % 20));
      written += 1;
      await fs.writeFile(path.join(await store.runsFolder(seat), `${written}.log`), "whole output");
      await store.settleRuns(seat);
      keys.push(`runs/${seat}/${written}.log`);
    }
    return keys;
  };
  /** One hourly sweep, on a server that hasn't swept yet: its requests to the bucket, by method. */
  const sweep = async () => {
    const shell = createShell({ store, runs, env: {}, meter: {}, internet });
    const before = s3.requests.length;
    await shell.sweep();
    const sent = s3.requests.slice(before);
    return { lists: sent.filter((one) => one.method === "GET" && one.path.includes("list-type=2")).length, others: sent.filter((one) => !one.path.includes("list-type=2")).map((one) => one.method) };
  };

  const firstKeys = await outputs(3);
  s3.objects.get(firstKeys[0]).modified = weekOld;
  const few = await sweep();
  assert.equal(s3.objects.has(firstKeys[0]), false, "the week-old output goes");
  assert.ok(firstKeys.slice(1).every((key) => s3.objects.has(key)));

  const moreKeys = await outputs(58);
  s3.objects.get(moreKeys[30]).modified = weekOld;
  const many = await sweep();
  assert.equal(s3.objects.has(moreKeys[30]), false);
  assert.equal([...s3.objects.keys()].filter((key) => key.startsWith("runs/") && key.endsWith(".log")).length, 59, "every newer output stays");
  // One list of runs/ (a page holds 1,000) and one of work/, and one removal for the one old output: removals follow
  // the outputs removed, not those kept.
  assert.deepEqual(few, { lists: 2, others: ["DELETE"] });
  assert.deepEqual(many, few);
});
