import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import test, { after, beforeEach } from "node:test";
import { ACCOUNT_OWNS } from "../../packages/account/src/server/AccountFeature.js";
import { createMediaGuard } from "../../packages/account/src/server/mediaCheck.js";
import { createRetention } from "../../packages/account/src/server/retention.js";
import { createFileStore } from "../../packages/files/src/server/fileStore.js";
import { createInternetUsage, internetLimits } from "../../packages/files/src/server/internetUsage.js";
import { createMediaChecks } from "../../packages/files/src/server/mediaChecks.js";
import { startChatRecords } from "../support/botRecords.mjs";
import { PICTURE } from "../support/browser.mjs";
import { seedChat } from "../support/chatFixtures.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { ownedHandles } from "../support/ownedHandles.mjs";
import { planOf, statementsDuring } from "../support/queryCount.mjs";
import { tempFolder } from "../support/tempFolder.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";

// The upkeep that runs whatever people do, in every home (D-15): homes' internet days older than two weeks removed
// (D-127), recurring tasks' days older than 13 months deleted (D-132) and the media checks whose time has come taken
// (D-90). Each reads only the rows it removes or takes, through its index (migrations 20261123171500_internet_limits,
// 20261127120000_usage_tasks_daily, 20261117120000_media_checks), the same rows beside a few others as beside thousands.
// Each read is the one the code sends, planned as it ran (planOf) on the rows it removed or took, put back.

const knex = await connectTestDatabase();
after(() => knex.destroy());
// The upkeep's today, on the clock the code takes.
const NOW = new Date("2026-12-12T12:00:00.000Z");
const dayBefore = (days) => new Date(NOW.getTime() - days * 86400000).toISOString().slice(0, 10);

/** `count` homes of the test's own, owned by the database's first person, gone when the test ends; their ids. */
async function homes(cleanup, count) {
  const owner = (await knex("users").orderBy("id").first("id")).id;
  const stamp = randomBytes(5).toString("hex");
  const ids = [];
  for (let from = 0; from < count; from += 1000) {
    const rows = Array.from({ length: Math.min(1000, count - from) }, (_, index) => ({ slug: `upkeep-${stamp}-${from + index}`, name: "Upkeep", owner_user_id: owner, is_personal: false }));
    ids.push(...(await knex("workspaces").insert(rows).returning("id")).map((row) => String(row.id)));
  }
  cleanup.after(() => knex("workspaces").whereIn("id", ids).del());
  return ids;
}

/** Inserts rows a thousand at a time. */
async function insertAll(table, rows) {
  for (let from = 0; from < rows.length; from += 1000) await knex(table).insert(rows.slice(from, from + 1000));
}

/** The one statement `work` sends that `matching` matches. */
async function sentOnce(work, matching) {
  const sent = await statementsDuring(knex, work, matching);
  assert.equal(sent.length, 1, sent.map(({ sql }) => sql).join("\n"));
  return sent[0];
}

// The test's plans, as their SQL and their nodes, for its failure's message.
const planned = [];
beforeEach(() => {
  planned.length = 0;
});
/** What a node returned and removed, times its loops. */
const rowsOf = (node) => ((node["Actual Rows"] || 0) + (node["Rows Removed by Filter"] || 0) + (node["Rows Removed by Index Recheck"] || 0)) * (node["Actual Loops"] || 1);
/** A plan's nodes as lines: each one's type, its table or index, and the rows it read. */
const nodeLines = (node, depth = 0) => [
  `${"  ".repeat(depth)}${node["Node Type"]} ${node["Index Name"] || node["Relation Name"] || ""} ${rowsOf(node)}`,
  ...(node.Plans || []).flatMap((child) => nodeLines(child, depth + 1))
];
/**
 * The rows a plan's scans read from its tables (planOf's rowsRead without a bitmap's index entries, which its heap scan
 * reads again): the same whether PostgreSQL walks the index or makes a bitmap of it, which it picks by its statistics.
 */
const tableRows = (node) => (node["Relation Name"] && node["Node Type"] !== "ModifyTable" ? rowsOf(node) : 0)
  + (node.Plans || []).reduce((sum, child) => sum + tableRows(child), 0);
/** What a plan read: its indexes, and its tables' rows. */
const readOf = (plan) => {
  planned.push([plan.sql, ...nodeLines(plan.plan)].join("\n"));
  return [[...plan.indexes], tableRows(plan.plan)];
};
/** The test's plans, for its failure's message. */
const plans = () => planned.join("\n\n");

test("a home's internet days older than two weeks are found by ix_internet_days_day, its 3 beside 56 days kept as beside 2,156", async (context) => {
  const cleanup = cleanupStack(context);
  const { files, systemContext } = await startChatRecords(knex, cleanup);
  const usage = createInternetUsage({ internetDays: files.internetDays, internetMinutes: files.internetMinutes, systemContext, limits: internetLimits({}), now: () => NOW });
  const [homeId] = await homes(cleanup, 1);
  const day = (workspaceId, days) => ({ workspace_id: workspaceId, day: dayBefore(days), bytes_in: 10, bytes_out: 10, connections: 1 });
  // Each home's last two weeks are kept, today's among them.
  const kept = (ids) => insertAll("internet_days", ids.flatMap((workspaceId) => Array.from({ length: 14 }, (_, days) => day(workspaceId, days))));
  const old = () => insertAll("internet_days", [15, 16, 17].map((days) => day(homeId, days)));
  const removed = async () => {
    await old();
    await knex.raw("vacuum analyze internet_days");
    let count = null;
    // The removal first reads which days are old, then deletes those.
    const read = await sentOnce(async () => (count = await usage.removeOld()), /^\s*select\b[\s\S]*from "internet_days"[\s\S]*"day" < /iu);
    const left = Number((await knex("internet_days").where({ workspace_id: homeId }).count({ n: "*" }))[0].n);
    await old();
    const plan = readOf(await planOf(knex, read));
    await knex("internet_days").where({ workspace_id: homeId }).where("day", "<", dayBefore(14)).del();
    return { removed: [Number(count), left], read: plan };
  };
  await kept([homeId, ...await homes(cleanup, 3)]);
  const few = await removed();
  await kept(await homes(cleanup, 150));
  const many = await removed();
  assert.deepEqual([few, many], Array(2).fill({ removed: [3, 14], read: [["ix_internet_days_day"], 3] }), plans());
});

test("recurring tasks' days older than 13 months are found by ix_usage_tasks_daily_day, the 3 beside 40 days kept in other homes as beside 3,040", async (context) => {
  const cleanup = cleanupStack(context);
  const { features } = await ownedHandles(knex, cleanup, { "mercbot.account": ACCOUNT_OWNS });
  const { resources, systemContext } = features["mercbot.account"];
  const retention = createRetention({ resources, systemContext, env: {}, knex, archivedColumns: [], filesSync: () => null, now: () => NOW });
  const [homeId, ...others] = await homes(cleanup, 101);
  const task = (workspaceId, day, taskId) => ({ workspace_id: workspaceId, day, task_kind: "routine", task_id: String(taskId), runs: 1 });
  // Days of this month and the twelve before it are kept, in a hundred homes; the 3 old ones are of the month before.
  let next = 0;
  const kept = (count) => insertAll("usage_tasks_daily", Array.from({ length: count }, () => task(others[next % others.length], dayBefore((next += 1) % 360), next)));
  const old = () => insertAll("usage_tasks_daily", [1, 2, 3].map((taskId) => task(homeId, "2025-11-15", taskId)));
  const dropped = async () => {
    await old();
    await knex.raw("vacuum analyze usage_tasks_daily");
    let count = null;
    const write = await sentOnce(async () => (count = await retention.dropOldTaskDays()), /^\s*delete\b[\s\S]*usage_tasks_daily/iu);
    const left = Number((await knex("usage_tasks_daily").where({ workspace_id: homeId }).where("day", "<", "2025-12-01").count({ n: "*" }))[0].n);
    await old();
    const read = readOf(await planOf(knex, write));
    await knex("usage_tasks_daily").where({ workspace_id: homeId }).where("day", "<", "2025-12-01").del();
    return { dropped: [count, left], read };
  };
  await kept(40);
  const few = await dropped();
  await kept(3000);
  const many = await dropped();
  assert.deepEqual([few, many], Array(2).fill({ dropped: [3, 0], read: [["ix_usage_tasks_daily_day"], 6] }), plans());
});

test("the media checks whose time has come are taken through ix_media_checks_due, the 3 due beside 40 waiting as beside 2,040", async (context) => {
  const cleanup = cleanupStack(context);
  const { systemContext, files } = await startChatRecords(knex, cleanup);
  const [homeId] = await homes(cleanup, 1);
  const anna = String((await knex("users").orderBy("id").first("id")).id);
  const [bot] = await knex("bots").insert({ workspace_id: homeId, made_by: anna, name: "Busy", color: "#1E86FC" }).returning("id");
  const chat = await seedChat(knex, { homeId, kind: "public", title: "Work", people: [anna], bots: [String(bot.id)] });
  const seat = chat.chatBotIds.get(String(bot.id));
  const volume = await tempFolder(cleanup, "mercbot-media-reads-");
  await fs.writeFile(path.join(volume, ".mercbot-files"), "");
  const store = createFileStore({ root: volume, ownStorage: async () => null, settle: async () => {}, explain: async () => {} });
  const place = store.placeFor({ homeId, chatId: chat.id, chatKind: "public", botId: String(bot.id) });
  await store.prepare(place);
  await fs.writeFile(await store.resolve(place, "/files/chat/cat.png"), PICTURE);
  // The copy's checker allows every picture: a row checked goes.
  const copy = { check: async () => ({ verdict: "allow" }), checkText: async () => ({ verdict: "allow" }) };
  const checks = createMediaChecks({ guard: createMediaGuard(copy), mediaChecks: files.mediaChecks, systemContext, store, records: null, notices: null });
  const row = (checkAfter) => ({
    workspace_id: homeId, origin: "saved_file", place: JSON.stringify(place), path: "/files/chat/cat.png", chat_bot_id: seat, user_id: anna,
    conversation_id: chat.id, check_after: knex.raw(checkAfter)
  });
  // Files saved meanwhile, waiting for their turn, and rows a server is checking now (their lease).
  const waiting = (count) => insertAll("media_checks", Array.from({ length: count }, (_, index) => row(index % 2 ? "now() + interval '30 seconds'" : "now() + interval '5 minutes'")));
  const due = () => insertAll("media_checks", Array.from({ length: 3 }, () => row("now() - interval '1 second'")));
  const swept = async () => {
    await due();
    await knex.raw("vacuum analyze media_checks");
    let taken = null;
    const claim = await sentOnce(async () => (taken = await checks.sweep()), /\bskip locked\b/iu);
    const left = Number((await knex("media_checks").where({ workspace_id: homeId }).whereRaw("check_after <= now()").count({ n: "*" }))[0].n);
    await due();
    const read = readOf(await planOf(knex, claim));
    await knex("media_checks").where({ workspace_id: homeId }).whereRaw("check_after <= now()").del();
    return { taken: [taken, left], read };
  };
  await waiting(40);
  const few = await swept();
  await waiting(2000);
  const many = await swept();
  assert.deepEqual([few, many], Array(2).fill({ taken: [3, 0], read: [["ix_media_checks_due"], 3] }), plans());
});
