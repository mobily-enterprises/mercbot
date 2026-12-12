import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test, { after, beforeEach } from "node:test";
import { startBotRecordsForChecks } from "../support/botRecords.mjs";
import { seedChat, seedMessage } from "../support/chatFixtures.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { planOf, statementsDuring } from "../support/queryCount.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";

// The bots' queues, claimed by whichever server looks first, across every home (D-15): people's notifications whose
// time has come and the rest of theirs for those chats (D-133), the rooms memory's refreshes due (D-113) and the
// knowledge waiting to be read (D-107, D-222). Each claim reads only the rows it takes, through its index (migrations
// 20261129120000_push_notifications, 20261122140000_bot_memory, 20261121140000_bot_knowledge), the same rows beside a few
// others as beside thousands (the knowledge beside thousands: below that PostgreSQL walks the pieces in order, which
// costs it less). Each read is the one the code sends, planned as it ran (planOf) on the rows it claimed.

const knex = await connectTestDatabase();
after(() => knex.destroy());

/** A home of the test's own, owned by the database's first person, gone when the test ends. */
async function homeOf(cleanup, name) {
  const [anna, ben] = (await knex("users").orderBy("id").limit(2).pluck("id")).map(String);
  const [home] = await knex("workspaces").insert({ slug: `queue-reads-${randomBytes(5).toString("hex")}`, name, owner_user_id: anna, is_personal: false }).returning("id");
  const homeId = String(home.id);
  cleanup.after(() => knex("workspaces").where({ id: homeId }).del());
  await knex("workspace_memberships").insert([
    { workspace_id: homeId, user_id: anna, role_sid: "owner", status: "active" },
    { workspace_id: homeId, user_id: ben, role_sid: "member", status: "active" }
  ]);
  return { homeId, anna, ben };
}

/** `count` bots in a home, their ids. */
async function botsIn(homeId, madeBy, count) {
  const ids = [];
  for (let from = 0; from < count; from += 1000) {
    const rows = Array.from({ length: Math.min(1000, count - from) }, (_, index) => ({ workspace_id: homeId, made_by: madeBy, name: `Bot ${from + index}`, color: "#1E86FC" }));
    ids.push(...(await knex("bots").insert(rows).returning("id")).map((row) => String(row.id)));
  }
  return ids;
}

/** Inserts rows a thousand at a time. */
async function insertAll(table, rows) {
  for (let from = 0; from < rows.length; from += 1000) await knex(table).insert(rows.slice(from, from + 1000));
}

/** The statements `work` sends that `matching` matches, each one. */
async function sent(work, matching, count = 1) {
  const statements = await statementsDuring(knex, work, matching);
  assert.equal(statements.length, count, statements.map(({ sql }) => sql).join("\n"));
  return statements;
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
const CLAIM = /\bskip locked\b/iu;

test("the notifications whose time has come are claimed through ix_push_queue_due, the one due beside 40 waiting as beside 3,040", async (context) => {
  const cleanup = cleanupStack(context);
  const { records } = await startBotRecordsForChecks(knex, cleanup);
  const { homeId, anna, ben } = await homeOf(cleanup, "Due");
  const chat = await seedChat(knex, { homeId, kind: "public", title: "Kitchen", people: [anna, ben] });
  const others = await Promise.all(Array.from({ length: 20 }, (_, index) => seedChat(knex, { homeId, kind: "public", title: `Room ${index}`, people: [anna, ben] })));
  const message = await seedMessage(knex, { homeId, chatId: chat.id, userId: ben, body: { text: "Dinner?" } });
  const note = (userId, chatId, sendAfter) => ({ workspace_id: homeId, user_id: userId, chat_id: chatId, kind: "messages", message_id: message, send_after: knex.raw(sendAfter) });
  // Notifications still waiting their 15 seconds, for other people's chats and other chats: none of them due.
  const waiting = (count) => Array.from({ length: count }, (_, index) => note(index % 2 ? anna : ben, others[index % others.length].id, "now() + interval '10 seconds'"));
  /** Anna's one due notification for the Kitchen, with two more of hers for it not due yet, taken; the claim planned on them. */
  const taken = async () => {
    const annaInKitchen = () => insertAll("push_queue", [
      note(anna, chat.id, "now() - interval '1 second'"),
      note(anna, chat.id, "now() + interval '5 seconds'"),
      note(anna, chat.id, "now() + interval '10 seconds'")
    ]);
    await annaInKitchen();
    await knex.raw("vacuum analyze push_queue");
    let answer = null;
    const [due, along] = await sent(async () => (answer = await records.pushQueue.takeDue(100)), CLAIM, 2);
    await annaInKitchen();
    return {
      taken: [answer.claimed, answer.due.map((row) => [String(row.userId), String(row.chatId)])],
      due: readOf(await planOf(knex, due)),
      along: readOf(await planOf(knex, along))
    };
  };
  await insertAll("push_queue", waiting(40));
  const few = await taken();
  await knex("push_queue").where({ workspace_id: homeId, user_id: anna, chat_id: chat.id }).del();
  await insertAll("push_queue", waiting(3000));
  const many = await taken();
  // The due read stops at the one due; the rest of Anna's for the Kitchen are read by their person and chat alone.
  assert.deepEqual([few, many], Array(2).fill({
    taken: [1, [[anna, chat.id]]],
    due: [["ix_push_queue_due"], 1],
    along: [["ix_push_queue_person_chat"], 3]
  }), plans());
});

test("the rooms memory's next refresh due is claimed through ix_rooms_memory_queue_due, the one due beside 40 bots' as beside 2,040", async (context) => {
  const cleanup = cleanupStack(context);
  const { records, systemContext } = await startBotRecordsForChecks(knex, cleanup);
  const options = { context: systemContext("claim the rooms memory's refreshes in a test") };
  const { homeId, anna } = await homeOf(cleanup, "Memory");
  const [chef] = await botsIn(homeId, anna, 1);
  const elsewhere = await homeOf(cleanup, "Elsewhere");
  await knex("rooms_memory_queue").insert({ bot_id: chef, workspace_id: homeId, due_at: knex.raw("now() - interval '1 minute'"), asks: 1 });
  // Other bots' refreshes, asked for later.
  const later = async (count) => insertAll("rooms_memory_queue", (await botsIn(elsewhere.homeId, elsewhere.anna, count))
    .map((botId) => ({ bot_id: botId, workspace_id: elsewhere.homeId, due_at: knex.raw("now() + interval '10 minutes'"), asks: 1 })));
  const claimed = async () => {
    await knex.raw("vacuum analyze rooms_memory_queue");
    let answer = null;
    const [claim] = await sent(async () => (answer = await records.roomsMemory.claim("queue-reads", 60, options)), CLAIM);
    await knex("rooms_memory_queue").where({ bot_id: chef }).update({ claimed_by: null, claimed_until: null });
    return { claimed: [answer.botId, answer.workspaceId], read: readOf(await planOf(knex, claim)) };
  };
  await later(40);
  const few = await claimed();
  await later(2000);
  const many = await claimed();
  assert.deepEqual([few, many], Array(2).fill({ claimed: [chef, homeId], read: [["ix_rooms_memory_queue_due"], 1] }), plans());
});

test("the next piece of knowledge waiting is claimed through ix_bot_knowledge_waiting, its 3 being read beside 2,000 ready as beside 6,000", async (context) => {
  const cleanup = cleanupStack(context);
  const { records, systemContext } = await startBotRecordsForChecks(knex, cleanup);
  const options = { context: systemContext("claim the knowledge waiting in a test") };
  const { homeId, anna } = await homeOf(cleanup, "Knowledge");
  const [chef, other] = await botsIn(homeId, anna, 2);
  const piece = (botId, state, leaseUntil = null) => ({
    workspace_id: homeId, bot_id: botId, title: "Recipes", kind: "text", text: "Soup.", chars: 5, state, lease_until: leaseUntil && knex.raw(leaseUntil), lease_by: leaseUntil && "another run"
  });
  const ready = (count) => insertAll("bot_knowledge", Array.from({ length: count }, (_, index) => piece(index % 2 ? chef : other, "ready")));
  // The bots' older pieces, ready; then the piece just added, waiting, and two another server is reading now.
  await ready(2000);
  const [waiting] = await knex("bot_knowledge").insert(piece(chef, "indexing")).returning("id");
  await knex("bot_knowledge").insert([piece(other, "reading", "now() + interval '5 minutes'"), piece(other, "indexing", "now() + interval '10 minutes'")]);
  const claimed = async () => {
    await knex.raw("vacuum analyze bot_knowledge");
    let answer = null;
    const [claim] = await sent(async () => (answer = await records.knowledge.claim("queue-reads", 60, options)), CLAIM);
    await knex("bot_knowledge").where({ id: waiting.id }).update({ lease_until: null, lease_by: null });
    const [next] = await sent(() => records.knowledge.nextDue(options), /^\s*select\b[\s\S]*\bmin\(/iu);
    return { claimed: answer.id, claim: readOf(await planOf(knex, claim)), next: readOf(await planOf(knex, next)) };
  };
  const few = await claimed();
  await ready(4000);
  const many = await claimed();
  assert.deepEqual([few, many], Array(2).fill({
    claimed: String(waiting.id),
    claim: [["ix_bot_knowledge_waiting"], 3],
    next: [["ix_bot_knowledge_waiting"], 3]
  }), plans());
});
