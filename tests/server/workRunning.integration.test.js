import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test, { after } from "node:test";
import { createShellRuns } from "../../packages/files/src/server/shellRuns.js";
import { startChatRecords } from "../support/botRecords.mjs";
import { seedChat } from "../support/chatFixtures.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";

// Whether a bot's command still runs is asked after every reply (D-184, its working folder waits for it): its cost
// follows the running commands, never the bot's history of finished ones. On the migrated test database.
assert.ok(process.env.TEST_DB_NAME?.trim(), "TEST_DB_NAME must identify a disposable test database.");
assert.equal(process.env.DB_NAME, process.env.TEST_DB_NAME, "DB_NAME must match the dedicated TEST_DB_NAME.");

const knex = await connectTestDatabase();
after(() => knex.destroy());

/** The plan of the statement `work` sends, as PostgreSQL runs it: its rows read beyond those it answers. */
async function planOf(work) {
  const seen = [];
  const listen = (query) => /from "shell_runs"/u.test(query.sql) && seen.push(query);
  knex.on("query", listen);
  try {
    await work();
  } finally {
    knex.removeListener("query", listen);
  }
  const [{ "QUERY PLAN": [plan] }] = (await knex.raw(`EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) ${seen[0].sql.replace(/\$\d+/gu, "?")}`, seen[0].bindings)).rows;
  const nodes = [];
  const walk = (node) => (nodes.push(node), (node.Plans || []).forEach(walk));
  walk(plan.Plan);
  return {
    removed: nodes.reduce((sum, node) => sum + (node["Rows Removed by Filter"] || 0) + (node["Rows Removed by Index Recheck"] || 0), 0),
    read: nodes.reduce((sum, node) => sum + (node["Actual Rows"] || 0), 0),
    text: JSON.stringify(nodes.map((node) => [node["Node Type"], node["Index Name"], node["Actual Rows"], node["Rows Removed by Filter"]]))
  };
}

test("asking whether a bot's command runs reads its running commands, not its history", async (context) => {
  const { systemContext } = await startChatRecords(knex, context);
  const [anna] = (await knex("users").orderBy("id").limit(1).pluck("id")).map(String);
  const [row] = await knex("workspaces").insert({ slug: `running-${randomBytes(5).toString("hex")}`, name: "Running", owner_user_id: anna, is_personal: false }).returning("id");
  const homeId = String(row.id);
  context.after(() => knex("workspaces").where({ id: homeId }).del());
  const bot = String((await knex("bots").insert({ workspace_id: homeId, made_by: anna, name: "Busy", color: "#1E86FC" }).returning("id"))[0].id);
  const chat = await seedChat(knex, { homeId, kind: "public", title: "Work", people: [anna], bots: [bot] });
  const seat = chat.chatBotIds.get(bot);
  const runs = createShellRuns({ shellRuns: (await startChatRecords(knex, context)).files.shellRuns, systemContext });
  const finished = (count) => Array.from({ length: count }, () => ({ workspace_id: homeId, chat_bot_id: seat, user_id: anna, script: "true", server: "s1", status: "done" }));

  await knex.batchInsert("shell_runs", finished(50), 500);
  await knex.raw("ANALYZE shell_runs");
  const few = await planOf(() => runs.running(seat));
  await knex.batchInsert("shell_runs", finished(2950), 500);
  await knex.raw("ANALYZE shell_runs");
  const many = await planOf(() => runs.running(seat));
  // A few rows may be read whole; 3,000 finished runs are never read to find none running (ix_shell_runs_status).
  assert.ok(few.removed + few.read <= 50, few.text);
  assert.ok(many.removed + many.read <= 50, `${many.text}: the bot's history was read`);
  assert.equal(await runs.running(seat), false);
  await knex("shell_runs").insert({ workspace_id: homeId, chat_bot_id: seat, user_id: anna, script: "sleep 9", server: "s2", status: "running" });
  assert.equal(await runs.running(seat), true, "a command running on another server counts");
});

// The hourly sweep asks for all its old folders' bots at once (D-184): one statement whichever number it asks about,
// reading the running commands, not their history.
test("asking which of many bots have a command running is one statement that reads the running commands", async (context) => {
  const { systemContext, files } = await startChatRecords(knex, context);
  const [anna] = (await knex("users").orderBy("id").limit(1).pluck("id")).map(String);
  const [row] = await knex("workspaces").insert({ slug: `among-${randomBytes(5).toString("hex")}`, name: "Among", owner_user_id: anna, is_personal: false }).returning("id");
  const homeId = String(row.id);
  context.after(() => knex("workspaces").where({ id: homeId }).del());
  const bots = [];
  for (let at = 0; at < 3; at += 1) bots.push(String((await knex("bots").insert({ workspace_id: homeId, made_by: anna, name: `Bot ${at}`, color: "#1E86FC" }).returning("id"))[0].id));
  const chat = await seedChat(knex, { homeId, kind: "public", title: "Sweep", people: [anna], bots });
  const seats = bots.map((bot) => String(chat.chatBotIds.get(bot)));
  const runs = createShellRuns({ shellRuns: files.shellRuns, systemContext });
  const history = seats.flatMap((seat) => Array.from({ length: 1000 }, () => ({ workspace_id: homeId, chat_bot_id: seat, user_id: anna, script: "true", server: "s1", status: "done" })));
  await knex.batchInsert("shell_runs", history, 500);
  await knex("shell_runs").insert({ workspace_id: homeId, chat_bot_id: seats[1], user_id: anna, script: "sleep 9", server: "s2", status: "running" });
  await knex.raw("ANALYZE shell_runs");

  const statements = [];
  const listen = (query) => /from "shell_runs"/u.test(query.sql) && statements.push(query.sql);
  knex.on("query", listen);
  let few;
  let many;
  try {
    few = await runs.runningAmong(seats.slice(0, 2));
    many = await runs.runningAmong([...seats, ...Array.from({ length: 300 }, (_, at) => String(900000000 + at))]);
  } finally {
    knex.removeListener("query", listen);
  }
  assert.deepEqual([[...few], [...many]], [[seats[1]], [seats[1]]]);
  assert.equal(statements.length, 2, "one statement each, at 2 bots and at 303");
  const plan = await planOf(() => runs.runningAmong(seats));
  assert.ok(plan.removed + plan.read <= 50, `${plan.text}: 3,000 finished runs were read`);
  assert.deepEqual([...(await runs.runningAmong([]))], [], "asked about none, it answers none");
});
