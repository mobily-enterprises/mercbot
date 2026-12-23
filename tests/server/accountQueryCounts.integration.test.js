import assert from "node:assert/strict";
import { text } from "node:stream/consumers";
import test from "node:test";
import { ACCOUNT_OWNS } from "../../packages/account/src/server/AccountFeature.js";
import { createReports } from "../../packages/account/src/server/reports.js";
import { createUsageRecorder } from "../../packages/account/src/server/usage.js";
import { ownedHandles } from "../support/ownedHandles.mjs";
import { plansDuring, queriesAndAnswer, queriesDuring } from "../support/queryCount.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";

// What a home's usage costs to read and write (D-73, D-76) at the sizes a busy home reaches: its spending report and CSV
// over many bots and people, a goal's spending in a home whose other work goes on beside it, and each finished piece of
// work counted, the same statements and rows for a few as for many.

const DAY_MS = 24 * 60 * 60 * 1000;
// The tests' own instant, never the clock's, so which partitions of the usage tables hold rows, and which are read, is
// the same at every hour of every run: the per-call days a goal's window reads and the day after, and the month's totals.
const NOW = new Date("2031-03-10T12:00:00.000Z");
const MONTH = "2031-03";
/** The per-call days around NOW (8 to 11 March), and its month's totals, as the copy's upkeep makes them. */
async function partitionsAroundNow(knex) {
  // A partition's bounds are written into its statement (PostgreSQL takes no parameters there): the test's own days.
  const dd = (day) => String(day).padStart(2, "0");
  for (const day of [8, 9, 10, 11]) {
    await knex.raw(`create table if not exists usage_events_203103${dd(day)} partition of usage_events for values from ('${MONTH}-${dd(day)}T00:00:00Z') to ('${MONTH}-${dd(day + 1)}T00:00:00Z')`);
  }
  await knex.raw("select mercbot_usage_daily_partition(?::date)", [`${MONTH}-01`]);
}

/** A home of its own with an owner and a bot, the account feature's handles, and a recorder on them. */
async function setup(context) {
  const knex = await connectTestDatabase();
  const stamp = `${Date.now()}${Math.floor(Math.random() * 1000)}`;
  const [owner] = await knex("users")
    .insert({ auth_provider: "test", auth_provider_user_sid: `acq-${stamp}`, email: `acq-${stamp}@example.com`, username: `acq${stamp}`, display_name: "Olive" })
    .returning("id");
  const [home] = await knex("workspaces").insert({ slug: `acq-${stamp}`, name: `Counts ${stamp}`, owner_user_id: owner.id, is_personal: false }).returning("id");
  await knex("workspace_memberships").insert({ workspace_id: home.id, user_id: owner.id, role_sid: "owner", status: "active" });
  const [bot] = await knex("bots").insert({ made_by: owner.id, workspace_id: home.id, name: "Scout", color: "#1E86FC" }).returning("*");
  const { features, profiles } = await ownedHandles(knex, context, { "mercbot.account": ACCOUNT_OWNS });
  const { resources, systemContext } = features["mercbot.account"];
  const homeId = Number(home.id);
  await partitionsAroundNow(knex);
  context.after(async () => {
    for (const table of ["usage_events", "usage_daily", "usage_monthly"]) await knex(table).where({ workspace_id: homeId }).delete();
    await knex.destroy();
  });
  const directory = {
    botMaker: async (botId) => (String(botId) === String(bot.id) ? { madeBy: String(owner.id), workspaceId: String(homeId), name: bot.name } : null)
  };
  const recorder = (now) => createUsageRecorder({ resources, systemContext, directory, now });
  return { knex, resources, systemContext, profiles, recorder, homeId, ownerId: Number(owner.id), botId: Number(bot.id) };
}

test("a goal's spending reads its own bot's and person's calls, however busy the rest of its home is", async (context) => {
  const { knex, recorder, homeId, ownerId, botId } = await setup(context);
  const now = NOW;
  const since = new Date(now.getTime() - 2 * DAY_MS);
  // Calls half a minute apart, back from now, inside the days whose per-call rows are kept.
  async function calls(count, { bot, user, cost }) {
    await knex.raw(`
      insert into usage_events (workspace_id, created_at, user_id, bot_id, kind, cost_nano)
      select ?, ?::timestamptz - make_interval(secs => n * 30), ?, ?, 'premium', ?
      from generate_series(1, ?) n`, [homeId, now.toISOString(), user, bot, cost, count]);
  }
  /** The goal's spending, and the rows its statement read. */
  async function spentAndRead() {
    let spent = null;
    const plans = await plansDuring(knex, async () => {
      spent = await recorder(() => now).spentSince({ workspaceId: String(homeId), userId: String(ownerId), botId: String(botId), since });
    });
    // Each partition's index on the goal's bot and person (ix_usage_events_goal's, or ix_usage_events_goal_chat's, which
    // leads with them too), whatever it was named when made.
    const byGoal = plans.every((plan) => [...plan.indexes].length > 0 &&
      [...plan.indexes].every((name) => /_goal$|_goal_chat$|bot_id_user_id_created|user_id_chat_id/u.test(name)));
    return { spent, statements: plans.length, rowsRead: plans.reduce((sum, plan) => sum + plan.rowsRead, 0), byGoal };
  }
  await calls(10, { bot: botId, user: ownerId, cost: 1_000_000 });
  // The home's other bots and people: a few hundred of their calls, then a busy two days' worth. With a handful, the
  // day's whole partition is as cheap to read through its created_at index as through the goal's, and PostgreSQL may
  // pick either.
  await calls(300, { bot: botId + 1_000_000, user: ownerId + 1_000_000, cost: 7 });
  await knex.raw("analyze usage_events");
  const few = await spentAndRead();
  assert.deepEqual([few.spent, few.byGoal], [0.01, true], "ten calls of a thousandth of a dollar, read by the goal's bot and person");
  await calls(3000, { bot: botId + 1_000_000, user: ownerId + 1_000_000, cost: 7 });
  await knex.raw("analyze usage_events");
  assert.deepEqual(await spentAndRead(), few, "beside 3,000 more calls of the home's other bots and people: the same spending, statements and rows read");
});

// A goal's spending counts its own chat's calls alone (D-48, amended 2026-12-12): its read narrows to the chat too, so the
// person's calls with the same bot in their other chats aren't read on the way (ix_usage_events_goal_chat).
test("a goal's spending in its chat reads that chat's calls alone, however many the person made with its bot in other chats", async (context) => {
  const { knex, recorder, homeId, ownerId, botId } = await setup(context);
  const now = NOW;
  const since = new Date(now.getTime() - 2 * DAY_MS);
  // The goal's person's calls with its bot in a room, half a minute apart, back from now, inside the days kept.
  async function calls(count, chatId, cost) {
    await knex.raw(`
      insert into usage_events (workspace_id, created_at, user_id, bot_id, chat_id, chat_kind, kind, cost_nano)
      select ?, ?::timestamptz - make_interval(secs => n * 30), ?, ?, ?, 'room', 'premium', ?
      from generate_series(1, ?) n`, [homeId, now.toISOString(), ownerId, botId, chatId, cost, count]);
  }
  /**
   * The rows a plan's node and those under it read before any were kept: what its index scans return (a bitmap heap
   * scan's rows are those its index scan found, so whichever scan the planner takes counts them once) and what every
   * filter took away.
   */
  const readBy = (node) => (/Index/u.test(node["Node Type"]) ? node["Actual Rows"] * node["Actual Loops"] : 0) +
    (node["Rows Removed by Filter"] || 0) * (node["Actual Loops"] || 1) +
    (node.Plans || []).reduce((sum, child) => sum + readBy(child), 0);
  /** The indexes under a plan's node that read at least one row (found by their scan, or taken away by a filter). */
  const indexesThatRead = (node) => [
    ...(node["Index Name"] && (node["Actual Rows"] * (node["Actual Loops"] || 1) + (node["Rows Removed by Filter"] || 0)) > 0 ? [node["Index Name"]] : []),
    ...(node.Plans || []).flatMap(indexesThatRead)
  ];
  /** The goal's spending in chat 41, and the rows its statement read. */
  async function spentAndRead() {
    let spent = null;
    const plans = await plansDuring(knex, async () => {
      spent = await recorder(() => now).spentSince({ workspaceId: String(homeId), userId: String(ownerId), botId: String(botId), chatId: "41", since });
    });
    return { spent, statements: plans.length, rowsRead: plans.reduce((sum, plan) => sum + readBy(plan.plan), 0), reading: plans.flatMap((plan) => indexesThatRead(plan.plan)) };
  }
  // A few hundred calls in the other chat from the start: with a handful, the day's whole partition is as cheap to read
  // through its created_at index as through the chat's, and PostgreSQL may pick either.
  await calls(10, 41, 1_000_000);
  await calls(300, 42, 7);
  await knex.raw("analyze usage_events");
  // The goal's chat's calls are all on NOW's day: its partition's own copy of ix_usage_events_goal_chat reads them, and
  // nothing else reads a row (the window's earlier days have no calls of the chat's).
  const { rows: [byChat] } = await knex.raw(`
    select c.relname as name from pg_inherits i join pg_class c on c.oid = i.inhrelid join pg_index x on x.indexrelid = c.oid
    where i.inhparent = 'ix_usage_events_goal_chat'::regclass and x.indrelid = 'usage_events_20310310'::regclass`);
  const few = await spentAndRead();
  assert.deepEqual([few.spent, few.statements, few.rowsRead, few.reading], [0.01, 1, 10, [byChat.name]], "ten calls of a thousandth of a dollar, read by the goal's chat");
  await calls(3000, 42, 7);
  await knex.raw("analyze usage_events");
  assert.deepEqual(await spentAndRead(), few, "beside 3,000 more of the person's calls with the bot in another chat: the same spending, statements and rows read");
});

test("every day's partition of the per-call rows has the goal's index, the days made before it and after", async (context) => {
  const { knex } = await setup(context);
  const day = "usage_events_29990101";
  await knex.raw("create table ?? partition of usage_events for values from ('2999-01-01') to ('2999-01-02')", [day]);
  const { rows: [parent] } = await knex.raw("select indisvalid as valid from pg_index where indexrelid = 'ix_usage_events_goal'::regclass");
  const { rows } = await knex.raw(`
    select count(*)::int as days, count(attached.inhrelid)::int as indexed
    from pg_inherits i
    left join (select ii.inhrelid, x.indrelid from pg_inherits ii join pg_index x on x.indexrelid = ii.inhrelid
      where ii.inhparent = 'ix_usage_events_goal'::regclass) attached on attached.indrelid = i.inhrelid
    where i.inhparent = 'usage_events'::regclass`);
  await knex.raw("drop table ??", [day]);
  assert.equal(parent.valid, true, "whole: every partition has its own");
  assert.equal(rows[0].indexed, rows[0].days, `each of the ${rows[0].days} days, the one made now among them`);
});

/** Each of `days` days of a home's totals for `bots` bots, `people` people and three kinds, and its month's. */
async function writeTotals(knex, homeId, { from, days, bots, people }) {
  await knex.raw(`
    insert into usage_daily (workspace_id, day, bot_id, user_id, kind, bot_name, calls, images, seconds, cost_nano)
    select ?, ?::date + d, b, u, k, 'Bot ' || b, 1, 0, 0, 1000
    from generate_series(0, ? - 1) d, generate_series(1, ?) b, generate_series(1, ?) u, unnest(array['premium', 'economy', 'images']) k
    on conflict do nothing`, [homeId, from, days, bots, people]);
  await knex.raw("analyze usage_daily");
}

test("a home's spending report takes the same statements, each reading its home's range alone, for 2 bots and people as for 40 and 30", async (context) => {
  const { knex, resources, systemContext, profiles, homeId } = await setup(context);
  const reports = createReports({ resources, systemContext, profiles });
  const month = MONTH;
  const range = { from: `${month}-01`, to: `${month}-20` };
  const owner = { userId: "1", manages: true, ...range };
  async function reportAndCount() {
    const { answer: report, queries: statements } = await queriesAndAnswer(knex, () => reports.report(String(homeId), owner));
    return { statements, days: report.byDay.length, total: report.totalNano };
  }
  await writeTotals(knex, homeId, { from: `${month}-01`, days: 20, bots: 2, people: 2 });
  const few = await reportAndCount();
  // Its days, kinds, bots and people from the totals, and the people's names.
  assert.deepEqual(few, { statements: 5, days: 20, total: 20 * 2 * 2 * 3 * 1000 });
  await writeTotals(knex, homeId, { from: `${month}-01`, days: 20, bots: 40, people: 30 });
  const many = await reportAndCount();
  assert.deepEqual(many, { ...few, total: 20 * 40 * 30 * 3 * 1000 }, "the same statements for 72,000 totals rows as for 240");
});

test("the spending CSV reads a page of rows a statement, however far into a busy home's range it is", async (context) => {
  const { knex, resources, systemContext, profiles, homeId } = await setup(context);
  const reports = createReports({ resources, systemContext, profiles });
  const month = MONTH;
  const owner = { userId: "1", manages: true, from: `${month}-01`, to: `${month}-10` };
  const size = resources.usageDaily.pageLimits().request;
  /** The export's lines, and the most rows one of its statements read. */
  async function exported() {
    let lines = 0;
    const plans = await plansDuring(knex, async () => {
      const { stream } = await reports.exportCsv(String(homeId), owner);
      lines = (await text(stream)).trim().split("\r\n").length - 1;
    });
    const reads = plans.filter((plan) => /usage_daily/u.test(plan.sql)).map((plan) => plan.rowsRead);
    return { lines, pages: reads.length, mostRead: Math.max(...reads) };
  }
  await writeTotals(knex, homeId, { from: `${month}-01`, days: 10, bots: 2, people: 2 });
  const few = await exported();
  // The premium and the economy AI are one line (Q32): 2 lines a day, bot and person.
  assert.equal(few.lines, 10 * 2 * 2 * 2);
  await writeTotals(knex, homeId, { from: `${month}-01`, days: 10, bots: 20, people: 20 });
  const many = await exported();
  assert.equal(many.lines, 10 * 20 * 20 * 2);
  // A statement a page of rows, the last one short, each reading as many rows for 12,000 as for 120.
  assert.equal(many.pages, Math.floor((10 * 20 * 20 * 3) / size) + 1);
  assert.equal(many.mostRead, few.mostRead, "a page reads its own rows, however far into the range");
});

test("counting a piece of work takes the same statements in a home with a long history as in a new one", async (context) => {
  const { knex, recorder, homeId, ownerId, botId } = await setup(context);
  const now = NOW;
  const counted = recorder(() => now);
  const call = async () => {
    const ticket = await counted.open({ userId: String(ownerId), botId: String(botId), workspaceId: String(homeId), provider: "together", requestChars: 400 });
    return queriesDuring(knex, () => counted.finish(ticket, { state: "done", cacheHit: 1, cacheMiss: 2, output: 3 }));
  };
  await call();
  const few = await call();
  const month = now.toISOString().slice(0, 7);
  await writeTotals(knex, homeId, { from: `${month}-01`, days: Number(now.toISOString().slice(8, 10)), bots: 30, people: 30 });
  assert.equal(await call(), few, "the same statements beside a month of 30 bots' and 30 people's totals");
});
