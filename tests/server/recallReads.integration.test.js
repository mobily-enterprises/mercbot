import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test from "node:test";
import { startBotRecords } from "../support/botRecords.mjs";
import { seedChat, seedMessages } from "../support/chatFixtures.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { planOf, statementsDuring } from "../support/queryCount.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";

// A bot's recall (D-113, roomsMemoryRepository.js `recall`) finds the lines that say the words through the messages'
// recall index (migrations/20261122140000_bot_memory.cjs, ix_messages_recall), reading only those lines, as many beside
// thousands of other lines as beside a few hundred. The read is the one the code sends, planned as it ran (planOf), on
// statistics as the database keeps them (ANALYZE, as autovacuum runs it).

/** Rows a plan node read: those it returned and those its filters removed, times its loops. */
const rowsOf = (node) => ((node["Actual Rows"] || 0) + (node["Rows Removed by Filter"] || 0) + (node["Rows Removed by Index Recheck"] || 0)) * (node["Actual Loops"] || 1);
/** The plan's nodes that read the messages table itself (a bitmap's index entries aside, which its heap scan reads again). */
const messageScans = (node) => [
  ...(node["Relation Name"] === "messages" ? [node] : []),
  ...(node.Plans || []).flatMap(messageScans)
];
/** Each node of a plan, with its index or table and the rows it read, for a failure's message. */
const nodeLines = (node, depth = 0) => [
  `${"  ".repeat(depth)}${node["Node Type"]} ${node["Index Name"] || node["Relation Name"] || ""} ${rowsOf(node)}`,
  ...(node.Plans || []).flatMap((child) => nodeLines(child, depth + 1))
];

test("recall reads the 3 lines that say the word through ix_messages_recall, beside 1,000 other lines as beside 30,000", async (context) => {
  const knex = await connectTestDatabase();
  const cleanup = cleanupStack(context);
  cleanup.after(() => knex.destroy());
  const records = await startBotRecords(knex, cleanup);
  const [anna, ben] = (await knex("users").orderBy("id").limit(2).pluck("id")).map(String);
  const [home] = await knex("workspaces").insert({ slug: `recall-reads-${randomBytes(5).toString("hex")}`, name: "Recall", owner_user_id: anna, is_personal: false }).returning("id");
  const homeId = String(home.id);
  cleanup.after(() => knex("workspaces").where({ id: homeId }).del());
  await knex("workspace_memberships").insert([
    { workspace_id: homeId, user_id: anna, role_sid: "owner", status: "active" },
    { workspace_id: homeId, user_id: ben, role_sid: "member", status: "active" }
  ]);
  const [chef] = (await knex("bots").insert({ workspace_id: homeId, made_by: anna, name: "Chef", color: "#1E86FC" }).returning("id")).map((row) => String(row.id));
  const kitchen = (await seedChat(knex, { homeId, kind: "public", title: "Kitchen", people: [anna, ben], bots: [chef] })).id;
  const larder = (await seedChat(knex, { homeId, kind: "public", title: "Larder", people: [anna, ben], bots: [chef] })).id;
  await seedMessages(knex, { homeId, chatId: kitchen, rows: ["The giraffe eats leaves.", "A giraffe sleeps standing.", "Giraffes live in Africa."].map((text) => ({ body: { text }, userId: anna })) });
  // Lines that say other things, half in each of the two chats the bot reads.
  let said = 0;
  const others = async (count) => {
    for (let from = 0; from < count; from += 1000) {
      for (const chatId of [kitchen, larder]) {
        await seedMessages(knex, { homeId, chatId, rows: Array.from({ length: 500 }, () => ({ body: { text: `Soup number ${(said += 1)} is ready.` }, userId: ben })) });
      }
    }
  };
  const reader = { context: records.readers.forBot({ homeId, botId: chef, chatId: kitchen, askerId: anna }) };
  const recalled = async () => {
    await knex.raw("analyze messages");
    let lines = null;
    const sent = await statementsDuring(knex, async () => (lines = await records.roomsMemory.recall("giraffe", { limit: 8 }, reader)), /\bplainto_tsquery\b/iu);
    assert.equal(sent.length, 1);
    const { plan, indexes } = await planOf(knex, sent[0]);
    const scans = messageScans(plan);
    return {
      lines: lines.map((line) => line.text).sort(),
      read: [scans.map((node) => node["Index Name"] || node.Plans?.[0]?.["Index Name"] || node["Node Type"]), scans.reduce((sum, node) => sum + rowsOf(node), 0)],
      shown: [...indexes, ...nodeLines(plan)].join("\n")
    };
  };
  await others(1000);
  const few = await recalled();
  await others(29000);
  const many = await recalled();
  assert.deepEqual([few, many].map(({ lines, read }) => ({ lines, read })), Array(2).fill({
    lines: ["A giraffe sleeps standing.", "Giraffes live in Africa.", "The giraffe eats leaves."],
    read: [["ix_messages_recall"], 3]
  }), `${few.shown}\n\n${many.shown}`);
});
