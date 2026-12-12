import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test, { after, beforeEach } from "node:test";
import { memberOptions, startBotRecordsForChecks } from "../support/botRecords.mjs";
import { seedChat } from "../support/chatFixtures.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { planOf, statementsDuring } from "../support/queryCount.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";

// What a bot searches and lists at a realistic size: its knowledge's parts (D-107) and the GitHub repositories a person
// let it use (D-128). Each reads only the rows it answers, through its index (migrations 20261121140000_bot_knowledge,
// 20261123160000_bot_github_repos), the same rows beside a few others as beside thousands. The search's GIN index pays
// once there's enough to search: below a few thousand parts PostgreSQL reads the bot's parts one by one through the bot's
// own index, which costs it less, so the search is tried beside thousands. Each read is the one the code sends, planned
// as it ran (planOf).

const knex = await connectTestDatabase();
after(() => knex.destroy());

/** A home of Anna's with Ben in it and two bots, Chef and Shopper, in its public Kitchen, gone when the test ends. */
async function kitchen(cleanup) {
  const [anna, ben] = (await knex("users").orderBy("id").limit(2).pluck("id")).map(String);
  const [home] = await knex("workspaces").insert({ slug: `search-reads-${randomBytes(5).toString("hex")}`, name: "Search", owner_user_id: anna, is_personal: false }).returning("id");
  const homeId = String(home.id);
  cleanup.after(() => knex("workspaces").where({ id: homeId }).del());
  await knex("workspace_memberships").insert([
    { workspace_id: homeId, user_id: anna, role_sid: "owner", status: "active" },
    { workspace_id: homeId, user_id: ben, role_sid: "member", status: "active" }
  ]);
  const [chef, shopper] = (await knex("bots").insert(["Chef", "Shopper"].map((name) => ({ workspace_id: homeId, made_by: anna, name, color: "#1E86FC" }))).returning("id")).map((row) => String(row.id));
  const chat = await seedChat(knex, { homeId, kind: "public", title: "Kitchen", people: [anna, ben], bots: [chef, shopper] });
  return { homeId, anna, ben, chef, shopper, chatId: chat.id };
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

test("a bot's knowledge search finds the parts that say the words through ix_bot_knowledge_parts_search, its 3 beside 2,000 other parts of its own as beside 6,000", async (context) => {
  const cleanup = cleanupStack(context);
  const { records } = await startBotRecordsForChecks(knex, cleanup);
  const { homeId, anna, chef, shopper } = await kitchen(cleanup);
  const options = memberOptions({ userId: anna, homeId, role: "owner" });
  const piece = async (botId, title) => String((await knex("bot_knowledge").insert({ workspace_id: homeId, bot_id: botId, title, kind: "text", state: "ready" }).returning("id"))[0].id);
  const book = await piece(chef, "Animals");
  const part = (knowledgeId, botId, position, text) => ({ workspace_id: homeId, bot_id: botId, knowledge_id: knowledgeId, position, heading: "Notes", text });
  await insertAll("bot_knowledge_parts", ["The giraffe eats leaves.", "A giraffe sleeps standing.", "Giraffes live in Africa."].map((text, index) => part(book, chef, index, text)));
  // The rest of Chef's book, and Shopper's lists, say other things.
  let position = 3;
  const lists = await piece(shopper, "Lists");
  const more = (count) => insertAll("bot_knowledge_parts", Array.from({ length: count }, (_, index) => (index % 2
    ? part(book, chef, (position += 1), `Soup number ${index} is ready.`)
    : part(lists, shopper, index, `Buy bread number ${index}.`))));
  const searched = async () => {
    await knex.raw("vacuum analyze bot_knowledge_parts");
    let parts = null;
    const read = await sentOnce(async () => (parts = await records.knowledge.search(chef, "giraffe", { limit: 8 }, options)), /\bto_tsquery\b|\bplainto_tsquery\b/iu);
    return { parts: parts.map((found) => found.text).sort(), read: readOf(await planOf(knex, read)) };
  };
  await more(4000);
  const few = await searched();
  await knex("bot_knowledge_parts").where({ knowledge_id: lists }).del();
  await more(8000);
  const many = await searched();
  assert.deepEqual([few, many], Array(2).fill({
    parts: ["A giraffe sleeps standing.", "Giraffes live in Africa.", "The giraffe eats leaves."],
    read: [["ix_bot_knowledge_parts_search"], 3]
  }), plans());
});

test("the repositories a person lets a bot use are listed through ix_bot_github_repos_person, their 3 beside 40 others as beside 2,040", async (context) => {
  const cleanup = cleanupStack(context);
  const { records } = await startBotRecordsForChecks(knex, cleanup);
  const { homeId, anna, ben, chef, shopper } = await kitchen(cleanup);
  const grant = (userId, botId, repositoryId) => ({ workspace_id: homeId, bot_id: botId, user_id: userId, repository_id: repositoryId, full_name: `rossi/repo-${repositoryId}` });
  await knex("bot_github_repos").insert([1, 2, 3].map((repositoryId) => grant(anna, chef, repositoryId)));
  // Ben's yeses for Chef, and Anna's for Shopper.
  let next = 100;
  const others = (count) => insertAll("bot_github_repos", Array.from({ length: count }, (_, index) => grant(index % 2 ? ben : anna, index % 2 ? chef : shopper, (next += 1))));
  const listed = async () => {
    await knex.raw("vacuum analyze bot_github_repos");
    let grants = null;
    const read = await sentOnce(async () => (grants = await records.githubRepos.listFor(chef, memberOptions({ userId: anna, homeId }))), /^\s*select\b[\s\S]*"bot_github_repos"/iu);
    return { grants: grants.map((one) => one.fullName), read: readOf(await planOf(knex, read)) };
  };
  await others(40);
  const few = await listed();
  await others(2000);
  const many = await listed();
  assert.deepEqual([few, many], Array(2).fill({
    grants: ["rossi/repo-3", "rossi/repo-2", "rossi/repo-1"],
    read: [["ix_bot_github_repos_person"], 3]
  }), plans());
});
