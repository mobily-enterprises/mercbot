import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import test, { after, before, describe } from "node:test";
import { createMediaGuard } from "../../packages/account/src/server/mediaCheck.js";
import { createFileStore } from "../../packages/files/src/server/fileStore.js";
import { createFilesVolume } from "../../packages/files/src/server/filesVolume.js";
import { createMediaChecks } from "../../packages/files/src/server/mediaChecks.js";
import { createShell } from "../../packages/files/src/server/shell.js";
import { createShellRuns } from "../../packages/files/src/server/shellRuns.js";
import { createStorageSettings } from "../../packages/files/src/server/storageSettings.js";
import { startChatRecords } from "../support/botRecords.mjs";
import { PICTURE } from "../support/browser.mjs";
import { seedChat } from "../support/chatFixtures.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { planOf, queriesAndAnswer, queriesDuring, statementsDuring } from "../support/queryCount.mjs";
import { startS3Bucket } from "../support/s3Bucket.mjs";
import { tempFolder } from "../support/tempFolder.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";
import { sealedValuesFor } from "../support/sealedValues.mjs";

// What the files feature's sweeps cost: stopping the command runs whose server went away, a sweep of the media checks
// waiting (D-90) and the hourly sweep of week-old command outputs in the files bucket (D-48, D-91) each cost the same
// statements, or bucket requests, at a few rows or files as at a realistic number; what grows is named, and is the
// work itself. So do a computer's folder pulled from the bucket and the computers' folders named there (each list
// request follows the folder's own files, not its screenshots), and the files a command saved queued for a check, which
// read where the home keeps its files once, however many there are.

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
  const { answer: stoppedFew, queries: few } = await queriesAndAnswer(knex, () => runs.stopStale(60));
  assert.equal(stoppedFew.length, 3);
  await stale(60);
  const { answer: stopped, queries: many } = await queriesAndAnswer(knex, () => runs.stopStale(60));
  assert.equal(stopped.length, 60);
  assert.ok(stopped.every((row) => row.status === "stopped" && row.chat_bot_id === seat && row.workspace_id === homeId));
  assert.deepEqual([few, many], [7, 7]);
  assert.equal(await knex("shell_runs").where({ workspace_id: homeId, status: "running" }).count("* as n").first().then((one) => Number(one.n)), 1);
});

test("the hourly sweep deletes the command runs that ended over a week ago in the same statements for 3 as for 600, reading only them, and keeps the rest", async (context) => {
  const { systemContext, files } = await startChatRecords(knex, context);
  const { anna, homeId, seat } = await home(context);
  const other = await home(context);
  const runs = createShellRuns({ shellRuns: files.shellRuns, systemContext });
  const run = (where, status, age) => ({
    workspace_id: where.homeId, chat_bot_id: where.seat, user_id: anna, script: "echo hi", server: "here", status,
    started_at: knex.raw(`now() - interval '${age}'`), heartbeat_at: knex.raw(`now() - interval '${age}'`)
  });
  const old = (count) => knex.batchInsert("shell_runs", Array.from({ length: count }, (_, at) => run({ homeId, seat }, ["done", "failed", "stopped"][at % 3], "8 days")), 500);
  // Kept: one that ended six days ago, one still running whose heartbeat is as old (the stale-run sweep's, not this), and
  // another home's 2,000 runs of this week.
  await knex("shell_runs").insert([run({ homeId, seat }, "done", "6 days"), run({ homeId, seat }, "running", "8 days")]);
  await knex.batchInsert("shell_runs", Array.from({ length: 2000 }, (_, at) => run(other, ["done", "failed", "stopped"][at % 3], "2 days")), 500);
  const left = () => knex("shell_runs").where({ workspace_id: homeId }).orderBy("status").pluck("status");
  /** The sweep's deletion: its statements, what it says it deleted, and the reads that find the runs to delete. */
  const removal = async () => {
    let removed = 0;
    let finds = [];
    const statements = await queriesDuring(knex, async () => {
      finds = await statementsDuring(knex, async () => {
        removed = await runs.removeOld(7);
      }, /^\s*select\b.*\border by "shell_runs"\."heartbeat_at"/su);
    });
    return { statements, removed, finds };
  };

  await old(3);
  const few = await removal();
  assert.deepEqual(await left(), ["done", "running"]);
  assert.equal(few.finds.length, 3, "one read for each status of an ended run");
  await old(600);
  // The same reads, before the sweep runs, on the 600: each reads its status's 200 through the index of runs by status
  // and heartbeat, from the index and the table, and no other run (vacuumed, so the 3 deleted leave no index entries).
  await knex.raw("vacuum analyze shell_runs");
  const plans = [];
  for (const find of few.finds) plans.push(await planOf(knex, find));
  const many = await removal();
  assert.deepEqual([few.removed, many.removed], [3, 600]);
  assert.deepEqual(await left(), ["done", "running"]);
  assert.equal(many.statements, few.statements, `3 old runs took ${few.statements} statements, 600 took ${many.statements}`);
  assert.deepEqual(plans.map((plan) => [[...plan.indexes], plan.rowsRead]), Array(3).fill([["ix_shell_runs_status"], 400]));

  // However many have built up, a batch at a time: every one goes.
  await old(3600);
  assert.equal(await runs.removeOld(7), 3600);
  assert.deepEqual(await left(), ["done", "running"]);
  assert.equal(await knex("shell_runs").where({ workspace_id: other.homeId }).count("* as n").first().then((one) => Number(one.n)), 2000);
});

test("deleting a home reads only its own command runs, however many other homes' there are", async (context) => {
  const { anna, homeId, seat } = await home(context);
  const other = await home(context);
  const runs = (where, count) => knex.batchInsert("shell_runs", Array.from({ length: count }, () => ({
    workspace_id: where.homeId, chat_bot_id: where.seat, user_id: anna, script: "echo hi", server: "here", status: "done"
  })), 500);
  // What deleting the home has PostgreSQL do to its command runs (ON DELETE CASCADE): find them by workspace_id.
  const cascade = async () => {
    await knex.raw("analyze shell_runs");
    return planOf(knex, { sql: "delete from shell_runs where workspace_id = $1", bindings: [homeId] });
  };
  // The rows its index hands over: the same whether PostgreSQL walks the index itself or through a bitmap, which it
  // picks by its statistics (a bitmap's heap scan would count the same rows a second time).
  const fromIndex = (node) => (node["Index Name"] ? (node["Actual Rows"] || 0) * (node["Actual Loops"] || 1) : 0)
    + (node.Plans || []).reduce((sum, child) => sum + fromIndex(child), 0);
  await runs({ homeId, seat }, 3);
  await runs(other, 40);
  const few = await cascade();
  await runs(other, 3000);
  const many = await cascade();
  assert.deepEqual([[...few.indexes], [...many.indexes]], [["ix_shell_runs_home"], ["ix_shell_runs_home"]]);
  assert.deepEqual([fromIndex(few.plan), fromIndex(many.plan)], [3, 3], "beside 40 other runs and beside 3,040, it reads its own 3");
});

test("a media sweep takes a batch: its statements are the same with 3 rows due as with 200, whether the checker answers or can't", async (context) => {
  const { systemContext, files } = await startChatRecords(knex, context);
  const { anna, homeId, seat, chat, bot } = await home(context);
  const volume = await tempFolder(context, "mercbot-media-counts-");
  await fs.writeFile(path.join(volume, ".mercbot-files"), "");
  context.after(() => knex("media_checks").where({ workspace_id: homeId }).del());
  const store = createFileStore({ root: volume, ownStorage: async () => null, settle: async () => {}, explain: async () => {} });
  const place = store.placeFor({ homeId, chatId: chat.id, chatKind: "public", botId: bot });
  await store.prepare(place);
  await fs.writeFile(await store.resolve(place, "/files/chat/cat.png"), PICTURE);
  let verdict = "allow";
  const copy = { check: async () => ({ verdict }), checkText: async () => ({ verdict: "allow" }) };
  const checks = createMediaChecks({ guard: createMediaGuard(copy), mediaChecks: files.mediaChecks, systemContext, store, records: null, notices: null });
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
    const { answer: taken, queries: statements } = await queriesAndAnswer(knex, () => checks.sweep());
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

/**
 * One server's files folder of its own (named from `prefix`) and its file store on the bucket `s3`, its volume stopped
 * and then its folder removed when the test ends.
 */
async function bucketStore(context, s3, prefix) {
  const cleanup = cleanupStack(context);
  const folder = await tempFolder(cleanup, prefix);
  const volume = createFilesVolume({ env: { ...s3.env, MERCBOT_FILES_DIR: folder }, folder, keys, log: () => {} });
  const store = createFileStore({ root: folder, fallback: folder, volume, ownStorage: async () => null, settle: async () => {}, explain: async () => {} });
  cleanup.after(() => volume.stop());
  assert.equal(await volume.available(), true);
  return store;
}

test("the hourly sweep of week-old command outputs lists the bucket's runs in as many requests at 3 outputs as at 60, and removes the old one alone", async (context) => {
  const s3 = await startS3Bucket(context);
  const store = await bucketStore(context, s3, "mercbot-runs-counts-");
  const runs = { stopStale: async () => [], removeOld: async () => 0, runningAmong: async () => new Set(), running: async () => false };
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
  // One list of runs/ (a page holds 1,000) and one of work/, and one removal (DeleteObjects) for the one old output:
  // removals follow the outputs removed, not those kept.
  assert.deepEqual(few, { lists: 2, others: ["POST"] });
  assert.deepEqual(many, few);
});

/** The files bucket's list requests `work` sends. */
async function bucketLists(s3, work) {
  const before = s3.requests.length;
  await work();
  return s3.requests.slice(before).filter((one) => one.method === "GET" && one.path.includes("list-type=2")).length;
}

/** `count` screenshots of a computer in the bucket, as storeScreenshot keeps them, from `from` on. */
function screenshots(s3, computerId, count, from = 0) {
  for (let at = from; at < from + count; at += 1) {
    s3.objects.set(`rooms/${computerId}/screenshots/${at}-${String(at).padStart(16, "0")}.jpg`, { body: Buffer.from("x"), etag: `"${at}"`, modified: new Date() });
  }
}

test("a computer's folder comes from the bucket in as many list requests with 3 screenshots as with 2,500, its own files and not its screenshots", async (context) => {
  const s3 = await startS3Bucket(context);
  // One server keeps a computer's saved browser; another, waking it, pulls its folder.
  const kept = await bucketStore(context, s3, "mercbot-rooms-counts-");
  await fs.writeFile(path.join(await kept.computerFolder("7"), "cookies.sealed"), "saved browser");
  await kept.settleComputer("7");
  const waking = await bucketStore(context, s3, "mercbot-rooms-counts-");

  screenshots(s3, "7", 3);
  const few = await bucketLists(s3, () => waking.computerFolder("7", { fresh: true }));
  screenshots(s3, "7", 2497, 3);
  const many = await bucketLists(s3, () => waking.computerFolder("7", { fresh: true }));
  assert.deepEqual([few, many], [1, 1], `3 screenshots took ${few} list requests, 2,500 took ${many}`);
  const dir = await waking.computerFolder("7");
  assert.equal(await fs.readFile(path.join(dir, "cookies.sealed"), "utf8"), "saved browser");
  assert.deepEqual(await fs.readdir(path.join(dir, "screenshots")), [], "its screenshots are fetched one at a time when shown");
});

test("the hourly sweep names the computers' folders in the bucket in as many list requests at 3 screenshots as at 2,500", async (context) => {
  const s3 = await startS3Bucket(context);
  const store = await bucketStore(context, s3, "mercbot-rooms-sweep-");
  screenshots(s3, "7", 3);
  screenshots(s3, "8", 1);
  let named = [];
  const few = await bucketLists(s3, async () => {
    named = await store.computerIds();
  });
  assert.deepEqual(named.toSorted(), ["7", "8"]);
  screenshots(s3, "7", 2497, 3);
  const many = await bucketLists(s3, async () => {
    named = await store.computerIds();
  });
  assert.deepEqual(named.toSorted(), ["7", "8"]);
  assert.deepEqual([few, many], [1, 1], `3 screenshots took ${few} list requests, 2,500 took ${many}`);
});

/**
 * A file store whose homes' storage choice is read from file_storage, as the files runtime reads it
 * (storageSettings.folder): one statement each time a place's folders are looked up. No home here chose other storage.
 */
async function storeOnTheDatabase(context, files) {
  const storage = createStorageSettings({ fileStorage: files.fileStorage, systemContext: files.systemContext, env: {}, mounts: {}, drive: {}, moves: {}, sealed: sealedValuesFor({}) });
  const volume = await tempFolder(context, "mercbot-store-counts-");
  await fs.writeFile(path.join(volume, ".mercbot-files"), "");
  return createFileStore({ root: volume, ownStorage: (homeId, how) => storage.folder(homeId, how), settle: async () => {}, explain: async () => {} });
}

const STORAGE_READS = /file_storage/u;

test("the files a command saved are queued for a copy's check reading where the home keeps its files as often for 3 as for 60", async (context) => {
  const { systemContext, files } = await startChatRecords(knex, context);
  const { anna, homeId, seat, chat, bot } = await home(context);
  context.after(() => knex("media_checks").where({ workspace_id: homeId }).del());
  const store = await storeOnTheDatabase(context, { ...files, systemContext });
  const place = store.placeFor({ homeId, chatId: chat.id, chatKind: "public", botId: bot });
  await store.prepare(place);
  const copy = { check: async () => ({ verdict: "allow" }), checkText: async () => ({ verdict: "allow" }) };
  const checks = createMediaChecks({ guard: createMediaGuard(copy), mediaChecks: files.mediaChecks, systemContext, store, records: null, notices: null });
  /** `count` saved files, every other one a picture; and one path that's gone. */
  const saved = async (count, from) => {
    const paths = [];
    for (let at = from; at < from + count; at += 1) {
      const name = `/files/chat/out/${at}.${at % 2 ? "png" : "txt"}`;
      await fs.mkdir(path.dirname(await store.resolve(place, name)), { recursive: true });
      await fs.writeFile(await store.resolve(place, name), at % 2 ? PICTURE : "text");
      paths.push(name);
    }
    return [...paths, "/files/chat/out/gone.png"];
  };
  const queued = () => knex("media_checks").where({ workspace_id: homeId }).orderBy("id").pluck("path");
  const reads = async (paths) => {
    let total = 0;
    const storageReads = await queriesDuring(knex, async () => {
      total = await queriesDuring(knex, () => checks.filesLater({ place, paths, workspaceId: homeId, userId: anna, chatBotId: seat }));
    }, { matching: STORAGE_READS });
    return { storageReads, total };
  };

  const few = await reads(await saved(3, 0));
  assert.deepEqual(await queued(), ["/files/chat/out/1.png"]);
  const many = await reads(await saved(60, 3));
  assert.equal((await queued()).length, 1 + 30, "each picture saved is queued, the text files and the one gone aren't");
  assert.deepEqual([few.storageReads, many.storageReads], [1, 1], `3 files read the home's storage ${few.storageReads} times, 60 ${many.storageReads}`);
  assert.equal(many.total, few.total, `3 files took ${few.total} statements, 60 took ${many.total}`);
});

test("opening one of a place's files reads where the home keeps its files once", async (context) => {
  const { systemContext, files } = await startChatRecords(knex, context);
  const { homeId, chat, bot } = await home(context);
  const store = await storeOnTheDatabase(context, { ...files, systemContext });
  const place = store.placeFor({ homeId, chatId: chat.id, chatKind: "public", botId: bot });
  await store.prepare(place);
  await fs.writeFile(await store.resolve(place, "/files/chat/notes.txt"), "notes");
  const { answer: found, queries: reads } = await queriesAndAnswer(knex, () => store.existingFile(place, "/files/chat/notes.txt"), { matching: STORAGE_READS });
  assert.equal(await fs.readFile(found.real, "utf8"), "notes");
  assert.equal(reads, 1);
});

// One server writes the home's files to the bucket, 3 in /files/shared/Archive and then 1,097 more, in the suite's hooks;
// another, showing them, pulls them from the bucket, a new one for each showing.
describe("the file browser, showing a folder from the bucket", () => {
  const cleanup = cleanupStack({ after });
  const homeId = "41";
  let s3, writer, few;
  /** `count` files in Archive from `from` on, written where the writer keeps them and then put in the bucket. */
  const write = async (count, from) => {
    const place = writer.homePlace(homeId);
    await writer.makeFolder(place, "/files/shared/Archive");
    const archive = await writer.resolve(place, "/files/shared/Archive");
    for (let at = from; at < from + count; at += 1) await fs.writeFile(path.join(archive, `${at}.txt`), `${at}`);
    await writer.settle(homeId);
  };
  /** What showing `folder` on a server that hasn't shown it yet sends the bucket, by kind. */
  const shown = async (folder) => {
    const reader = await bucketStore(cleanup, s3, "mercbot-listing-counts-");
    const before = s3.requests.length;
    const listing = await reader.listFolder(reader.homePlace(homeId), folder);
    const sent = s3.requests.slice(before);
    return { reader, listing, lists: sent.filter((one) => one.path.includes("list-type=2")).length, reads: sent.filter((one) => one.method === "GET" && !one.path.includes("list-type=2")).length };
  };

  before(async () => {
    s3 = await startS3Bucket(cleanup);
    writer = await bucketStore(cleanup, s3, "mercbot-listing-counts-");
    const place = writer.homePlace(homeId);
    await writer.prepare(place);
    await fs.writeFile(await writer.resolve(place, "/files/shared/notes.txt"), "notes");
    await write(3, 0);
    few = await shown("/files/shared");
  });
  before(async () => {
    await write(1097, 3);
  });

  test("shows a folder in as many requests whether a folder in it holds 3 files or 1,100", async () => {
    const many = await shown("/files/shared");
    // notes.txt as the reader's copy of it is: its 5 bytes, changed when the reader's file says.
    const notes = await fs.stat(await many.reader.resolve(many.reader.homePlace(homeId), "/files/shared/notes.txt"));
    assert.deepEqual(many.listing.entries, [
      { path: "/files/shared/Archive", folder: true },
      { path: "/files/shared/notes.txt", size: 5, modified: notes.mtime.toISOString() }
    ]);
    assert.deepEqual({ lists: many.lists, reads: many.reads }, { lists: few.lists, reads: few.reads }, `3 files in Archive took ${JSON.stringify({ lists: few.lists, reads: few.reads })}, 1,100 took ${JSON.stringify({ lists: many.lists, reads: many.reads })}`);
  });

  test("shows a folder of 1,100 files with its newest 300, counting the rest", async () => {
    const archive = await shown("/files/shared/Archive");
    assert.equal(archive.listing.entries.length, 300);
    assert.equal(archive.listing.left, 800);
  });
});

test("deleting a bot reads only its own page versions, however many other bots' there are", async (context) => {
  const { anna, homeId, bot } = await home(context);
  const other = String((await knex("bots").insert({ workspace_id: homeId, made_by: anna, name: "Writer", color: "#1E86FC" }).returning("id"))[0].id);
  const versions = (botId, count) => knex.batchInsert("page_versions", Array.from({ length: count }, (_, at) => ({
    workspace_id: homeId, bot_id: botId, path: `/files/bot/Pages/p${at % 20}.html`, page_key: "k", kind: "save", content: "<p>page</p>"
  })), 500);
  // What deleting the bot has PostgreSQL do to its page versions (ON DELETE CASCADE): find them by bot_id, through
  // ix_page_versions_bot (20270124120000_delete_lookup_indexes.cjs), its own three versions and nothing else.
  const cascade = async () => {
    await knex.raw("analyze page_versions");
    return planOf(knex, { sql: "delete from page_versions where bot_id = $1", bindings: [bot] });
  };
  await versions(bot, 3);
  await versions(other, 40);
  const few = await cascade();
  await versions(other, 1200);
  const many = await cascade();
  assert.deepEqual([[...few.indexes], [...many.indexes]], [["ix_page_versions_bot"], ["ix_page_versions_bot"]]);
  assert.equal(few.rowsRead, 3, `beside 40 other versions it read ${few.rowsRead} rows`);
  assert.equal(many.rowsRead, 3, `beside 1,240 other versions it read ${many.rowsRead} rows`);
});
