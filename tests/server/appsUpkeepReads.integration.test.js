import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test, { beforeEach } from "node:test";
import { createHomeZone } from "../../packages/apps/src/server/homeZone.js";
import { createLayerSchedule } from "../../packages/apps/src/server/layerSchedule.js";
import { createScriptConnected } from "../../packages/apps/src/server/scriptConnected.js";
import { appsHome, appsParts } from "../support/appsHome.mjs";
import { seedChat } from "../support/chatFixtures.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { planOf, statementsDuring } from "../support/queryCount.mjs";

// The apps platform's reads that run at every firing or look, in every home (D-15): a watch's tasks still waiting, which
// its limit counts at each firing (D-134), the homes whose look for linked calendars has come (D-254) and the connected
// apps' changes nobody confirmed in time (D-136). Each reads only its own rows through its index (migrations
// 20261130120000_app_jobs_waiting_watch, 20270108120000_layer_homes, 20261202120000_app_connected_confirms), the same
// rows beside a few others as beside thousands. Each read is the one the code sends, planned as it ran (planOf).

/** Inserts rows a thousand at a time. */
async function insertAll(knex, table, rows) {
  for (let from = 0; from < rows.length; from += 1000) await knex(table).insert(rows.slice(from, from + 1000));
}

/** The one statement `work` sends that `matching` matches. */
async function sentOnce(knex, work, matching) {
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

test("a watch's 5 runs in the hour and its tasks still waiting are counted in one read, its 3 through ix_app_jobs_waiting_watch beside 40 it ran as beside 2,040", async (context) => {
  const cleanup = cleanupStack(context);
  const home = await appsHome(cleanup, { slug: "waiting-reads" });
  const { knex, workspaceId, userId } = home;
  const { repository } = appsParts(home, { context });
  const [bot] = await knex("bots").insert({ workspace_id: workspaceId, made_by: userId, name: "Wendy", color: "#1E86FC" }).returning("id");
  const chat = await seedChat(knex, { homeId: workspaceId, kind: "public", title: "Posts", people: [userId], bots: [String(bot.id)] });
  const seat = chat.chatBotIds.get(String(bot.id));
  const [watch, other] = await knex("app_watches").insert(["New posts", "New orders"].map((name) => ({
    workspace_id: workspaceId, chat_bot_id: seat, name, table_id: "t1", on: "create", instructions: "Reply.", cursor: "0",
    runs_in_hour: 5, runs_hour_start: knex.raw("now() - interval '10 minutes'")
  }))).returning("id");
  const job = (watchId, status) => ({ workspace_id: workspaceId, kind: "watch", bot_id: bot.id, chat_bot_id: seat, watch_id: watchId, title: "Ran", prompt: "x", status });
  await insertAll(knex, "app_jobs", Array.from({ length: 3 }, () => job(watch.id, "queued")));
  // What the watch ran before (app jobs keep their history), and another watch's tasks waiting.
  const history = (count) => insertAll(knex, "app_jobs", Array.from({ length: count }, (_, index) => (index % 2 ? job(watch.id, "done") : job(other.id, "queued"))));
  const counted = async () => {
    await knex.raw("vacuum analyze app_jobs");
    let waiting = null;
    const read = await sentOnce(knex, async () => (waiting = await repository.countedInHour(String(watch.id), home.job)), /^\s*select\b[\s\S]*"app_jobs"/iu);
    return { waiting, read: readOf(await planOf(knex, read)) };
  };
  await history(40);
  const few = await counted();
  await history(2000);
  const many = await counted();
  // The watch's runs from its home's two watches (ix_app_watches_workspace), and its 3 tasks waiting.
  assert.deepEqual([few, many], Array(2).fill({ waiting: 8, read: [["ix_app_watches_workspace", "ix_app_jobs_waiting_watch"], 5] }), plans());
});

test("the home whose look for linked calendars has come is claimed through ix_layer_homes_due, the one due beside 40 homes as beside 1,040", async (context) => {
  const cleanup = cleanupStack(context);
  const home = await appsHome(cleanup, { slug: "layer-homes-reads" });
  const { knex, workspaceId, userId } = home;
  const { resources, registry, gate, systemContext } = appsParts(home, { context });
  const connected = () => ({ run: async () => assert.fail("a home with no linked calendar asks no provider") });
  const homes = { findById: async () => ({ ownerUserId: userId }) };
  const schedule = createLayerSchedule({ resources, gate, registry, connected, systemContext, homes, homeZone: createHomeZone({ resources }), webhooks: { seal: () => "seal", base: () => "https://copy.test" } });
  // Other homes looked at a while ago, whose next look is in the hour.
  const stamp = randomBytes(5).toString("hex");
  let made = 0;
  const looked = async (count) => {
    const rows = Array.from({ length: count }, () => ({ slug: `looks-${stamp}-${(made += 1)}`, name: "Looks", owner_user_id: userId, is_personal: false }));
    const ids = [];
    for (let from = 0; from < rows.length; from += 1000) ids.push(...(await knex("workspaces").insert(rows.slice(from, from + 1000)).returning("id")).map((row) => row.id));
    cleanup.after(() => knex("workspaces").whereIn("id", ids).del());
    await insertAll(knex, "layer_homes", ids.map((id) => ({ workspace_id: id, next_look_at: knex.raw("now() + interval '30 minutes'") })));
  };
  const due = () => knex("layer_homes").insert({ workspace_id: workspaceId, next_look_at: knex.raw("now() - interval '1 minute'") });
  const claimed = async () => {
    await due();
    await knex.raw("vacuum analyze layer_homes");
    // Its claim, and the next one, which finds no other home due and ends the looks.
    const claims = await statementsDuring(knex, () => schedule.runDue(), /"layer_homes"[\s\S]*\bskip locked\b/iu);
    assert.deepEqual(claims.map(({ sql }) => sql), Array(2).fill(claims[0]?.sql));
    const [claim] = claims;
    // With no old Calendar, the home leaves the looks once looked at.
    const left = await knex("layer_homes").where({ workspace_id: workspaceId }).pluck("id");
    await due();
    const read = readOf(await planOf(knex, claim));
    await knex("layer_homes").where({ workspace_id: workspaceId }).del();
    return { left, read };
  };
  await looked(40);
  const few = await claimed();
  await looked(1000);
  const many = await claimed();
  assert.deepEqual([few, many], Array(2).fill({ left: [], read: [["ix_layer_homes_due"], 1] }), plans());
});

test("the connected accounts' changes nobody confirmed in time are found by ix_app_connected_confirms_created, the 3 beside 40 waiting as beside 2,040", async (context) => {
  const cleanup = cleanupStack(context);
  const home = await appsHome(cleanup, { slug: "confirms-reads" });
  const { knex, workspaceId, userId } = home;
  const appId = `app_${randomBytes(6).toString("hex")}`;
  await knex("apps").insert({ id: appId, workspace_id: workspaceId, slug: "orders", name: "Orders" });
  const confirms = createScriptConnected({ resources: home.handles, systemContext: () => home.systemContext, connected: () => null });
  const confirm = (createdAt) => ({
    workspace_id: workspaceId, app_id: appId, script_key: "send", user_id: userId, plugin_id: "gmail", action_id: "send_email", args: {}, question: "Send it?",
    created_at: knex.raw(createdAt)
  });
  // Changes asked about a moment ago, still waiting for their person.
  const waiting = (count) => insertAll(knex, "app_connected_confirms", Array.from({ length: count }, () => confirm("now() - interval '1 minute'")));
  const stale = () => insertAll(knex, "app_connected_confirms", Array.from({ length: 3 }, () => confirm("now() - interval '1 hour'")));
  const pruned = async () => {
    await stale();
    await knex.raw("vacuum analyze app_connected_confirms");
    // The prune first reads which changes are stale, then deletes those.
    const read = await sentOnce(knex, () => confirms.prune({ context: home.systemContext }), /^\s*select\b[\s\S]*from "app_connected_confirms"[\s\S]*"created_at" < /iu);
    const left = Number((await knex("app_connected_confirms").where({ workspace_id: workspaceId }).whereRaw("created_at < now() - interval '15 minutes'").count({ n: "*" }))[0].n);
    await stale();
    const plan = readOf(await planOf(knex, read));
    await knex("app_connected_confirms").where({ workspace_id: workspaceId }).whereRaw("created_at < now() - interval '15 minutes'").del();
    return { left, read: plan };
  };
  await waiting(40);
  const few = await pruned();
  await waiting(2000);
  const many = await pruned();
  assert.deepEqual([few, many], Array(2).fill({ left: 0, read: [["ix_app_connected_confirms_created"], 3] }), plans());
});
