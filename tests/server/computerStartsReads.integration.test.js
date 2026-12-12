import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test, { after, beforeEach } from "node:test";
import { createComputerRecords } from "../../packages/computer/src/server/computerRecords.js";
import { createComputerStarts } from "../../packages/computer/src/server/computerStarts.js";
import { startChatRecords } from "../support/botRecords.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { planOf, statementsDuring } from "../support/queryCount.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";

// The computers' reads (D-280, D-15) at a realistic size: a computer's latest start, what a start is expected to take, a
// restarting server's starts under way and its computers each read only their own rows through their index
// (migrations 20270121120000_computer_starts, 20270128120000_computer_starts_recent_index, 20261215120000_chat_computers),
// the same rows beside a few other starts or computers as beside thousands. Each read is the one the code sends, planned
// as it ran (planOf).

const knex = await connectTestDatabase();
after(() => knex.destroy());
const T0 = Date.parse("2026-12-07T09:00:00.000Z");
const at = (ms) => new Date(T0 + ms).toISOString();

/** A home of the test's own with `count` chats (their computers' ids), gone when the test ends. */
async function homeWithChats(cleanup, count) {
  const userId = String((await knex("users").orderBy("id").first("id")).id);
  const [home] = await knex("workspaces").insert({ slug: `starts-reads-${randomBytes(5).toString("hex")}`, name: "Starts", owner_user_id: userId, is_personal: false }).returning("id");
  const homeId = String(home.id);
  cleanup.after(() => knex("workspaces").where({ id: homeId }).del());
  return { homeId, chats: await moreChats(homeId, userId, count), userId };
}

/** `count` more public chats in the home, their ids. */
async function moreChats(homeId, userId, count) {
  const ids = [];
  for (let from = 0; from < count; from += 1000) {
    const rows = Array.from({ length: Math.min(1000, count - from) }, (_, index) => ({ workspace_id: homeId, kind: "public", title: `Chat ${from + index}`, made_by: userId }));
    ids.push(...(await knex("conversations").insert(rows).returning("id")).map((row) => String(row.id)));
  }
  return ids;
}

/** Inserts rows a thousand at a time. */
async function insertAll(table, rows) {
  for (let from = 0; from < rows.length; from += 1000) await knex(table).insert(rows.slice(from, from + 1000));
}

/** The starts' and computers' records on the test's clock, as the computer feature wires them. */
async function computers(cleanup) {
  const { computer: resources, systemContext } = await startChatRecords(knex, cleanup);
  const system = () => ({ context: systemContext("read computers' starts in a test") });
  const homeOf = async (computerId) => String((await knex("conversations").where({ id: computerId }).first("workspace_id"))?.workspace_id ?? "") || null;
  const records = createComputerRecords({ resources, system, homeOf });
  const starts = createComputerStarts({ resources, system, homeOf, liveServer: records.liveServer, clock: () => T0 });
  return { records, starts };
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

/** An ended start of a computer, as a server records one. */
const ended = (homeId, conversationId, { server = "starts-y", cold = true, outcome = "started", ms = 60000, endedAt = at(0) } = {}) => ({
  conversation_id: conversationId, workspace_id: homeId, server_id: server, cold, phase: "tools", started_at: at(-ms), ended_at: endedAt,
  outcome, duration_ms: ms
});

test("a computer's latest start is read by ix_computer_starts_conversation, its newest two beside 40 newer starts of others as beside 2,040", async (context) => {
  const cleanup = cleanupStack(context);
  const { starts } = await computers(cleanup);
  const { homeId, chats: [computerId, other] } = await homeWithChats(cleanup, 2);
  // Its history, then the start under way; every other computer's starts come after, so they're newer.
  await insertAll("computer_starts", Array.from({ length: 5 }, () => ended(homeId, computerId)));
  await knex("computer_starts").insert({ conversation_id: computerId, workspace_id: homeId, server_id: "starts-x", cold: false, phase: "desktop", started_at: at(-5000) });
  const latest = async () => {
    await knex.raw("vacuum analyze computer_starts");
    let shown = null;
    const read = await sentOnce(async () => (shown = await starts.shown(computerId)), /^\s*select\b[\s\S]*"conversation_id"/iu);
    return { shown: [shown.phase, shown.cold, shown.startedAt], read: readOf(await planOf(knex, read)) };
  };
  await insertAll("computer_starts", Array.from({ length: 40 }, () => ended(homeId, other)));
  const few = await latest();
  await insertAll("computer_starts", Array.from({ length: 2000 }, () => ended(homeId, other)));
  const many = await latest();
  assert.deepEqual([few, many], Array(2).fill({ shown: ["desktop", false, at(-5000)], read: [["ix_computer_starts_conversation"], 2] }), plans());
});

test("what a cold start is expected to take is read by ix_computer_starts_recent, the newest 20 and the one after beside 25 started as beside 3,025", async (context) => {
  const cleanup = cleanupStack(context);
  const { starts } = await computers(cleanup);
  const { homeId, chats: [computerId] } = await homeWithChats(cleanup, 1);
  // The newest 20 cold starts that started took 90 seconds; older ones, warm ones and failed ones count for nothing.
  await insertAll("computer_starts", Array.from({ length: 20 }, (_, index) => ended(homeId, computerId, { ms: 90000, endedAt: at(index * 1000) })));
  await insertAll("computer_starts", Array.from({ length: 5 }, () => ended(homeId, computerId, { ms: 600000, endedAt: at(-86400000) })));
  const expected = async () => {
    await knex.raw("vacuum analyze computer_starts");
    let answer = null;
    const read = await sentOnce(async () => (answer = await starts.expected(true)), /^\s*select\b[\s\S]*"duration_ms"/iu);
    return { answer, read: readOf(await planOf(knex, read)) };
  };
  const few = await expected();
  await insertAll("computer_starts", [
    ...Array.from({ length: 2000 }, () => ended(homeId, computerId, { ms: 600000, endedAt: at(-86400000) })),
    ...Array.from({ length: 500 }, () => ended(homeId, computerId, { cold: false })),
    ...Array.from({ length: 500 }, () => ended(homeId, computerId, { outcome: "failed", endedAt: at(86400000) }))
  ]);
  const many = await expected();
  assert.deepEqual([few, many], Array(2).fill({ answer: { minutes: 2, boundMs: 120000 }, read: [["ix_computer_starts_recent"], 21] }), plans());
});

test("a restarting server's starts under way are found by ix_computer_starts_server_running, its 2 beside 40 others as beside 2,540", async (context) => {
  const cleanup = cleanupStack(context);
  const { starts } = await computers(cleanup);
  const { homeId, userId, chats } = await homeWithChats(cleanup, 3);
  const [first, second, history] = chats;
  const running = (conversationId, server) => ({ conversation_id: conversationId, workspace_id: homeId, server_id: server, cold: true, started_at: at(-1000) });
  await knex("computer_starts").insert([running(first, "starts-x"), running(second, "starts-x")]);
  const underWay = () => knex("computer_starts").where({ workspace_id: homeId, server_id: "starts-x" }).whereIn("conversation_id", [first, second]).orderBy("id");
  /** Ends the server's starts, and plans the read that found them on its two starts under way again. */
  const abandoned = async () => {
    await knex.raw("vacuum analyze computer_starts");
    // The write first reads which of the server's starts are under way, then ends those.
    const read = await sentOnce(() => starts.abandonServer("starts-x"), /^\s*select\b[\s\S]*from "computer_starts"[\s\S]*"server_id" = /iu);
    const outcomes = (await underWay()).map((row) => row.outcome);
    await underWay().update({ ended_at: null, outcome: null });
    return { outcomes, read: readOf(await planOf(knex, read)) };
  };
  // Other servers' computers starting, and the server's own history: started long ago, all ended.
  await insertAll("computer_starts", (await moreChats(homeId, userId, 40)).map((chatId) => running(chatId, "starts-y")));
  const few = await abandoned();
  await insertAll("computer_starts", [
    ...(await moreChats(homeId, userId, 500)).map((chatId) => running(chatId, "starts-y")),
    ...Array.from({ length: 2000 }, () => ended(homeId, history, { server: "starts-x" }))
  ]);
  const many = await abandoned();
  assert.deepEqual([few, many], Array(2).fill({ outcomes: ["abandoned", "abandoned"], read: [["ix_computer_starts_server_running"], 2] }), plans());
});

test("a restarting server's computers are put to sleep through ix_chat_computers_server, its 3 beside 40 others as beside 2,040", async (context) => {
  const cleanup = cleanupStack(context);
  const { records } = await computers(cleanup);
  const { homeId, userId, chats } = await homeWithChats(cleanup, 3);
  const computer = (conversationId, server) => ({ conversation_id: conversationId, workspace_id: homeId, server_id: server, state: "awake", url: "http://screen.test" });
  await insertAll("chat_computers", chats.map((chatId) => computer(chatId, "computers-x")));
  const states = async () => (await knex("chat_computers").whereIn("conversation_id", chats).orderBy("conversation_id").select("state", "url")).map((row) => [row.state, row.url]);
  const slept = async () => {
    await knex("chat_computers").whereIn("conversation_id", chats).update({ state: "awake", url: "http://screen.test" });
    await knex.raw("vacuum analyze chat_computers");
    // The write first reads which computers the server runs, then puts those to sleep.
    const read = await sentOnce(() => records.putToSleep("computers-x"), /^\s*select\b[\s\S]*from "chat_computers"[\s\S]*"server_id" = /iu);
    return { states: await states(), read: readOf(await planOf(knex, read)) };
  };
  await insertAll("chat_computers", (await moreChats(homeId, userId, 40)).map((chatId) => computer(chatId, "computers-y")));
  const few = await slept();
  await insertAll("chat_computers", (await moreChats(homeId, userId, 2000)).map((chatId) => computer(chatId, "computers-y")));
  const many = await slept();
  assert.deepEqual([few, many], Array(2).fill({ states: Array(3).fill(["asleep", ""]), read: [["ix_chat_computers_server"], 3] }), plans());
});
