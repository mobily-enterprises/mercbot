import assert from "node:assert/strict";
import { mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { text } from "node:stream/consumers";
import test from "node:test";
import { gunzipSync } from "node:zlib";
import { ACCOUNT_OWNS } from "../../packages/account/src/server/AccountFeature.js";
import { createReports, csvCell, csvDollars } from "../../packages/account/src/server/reports.js";
import { HOMES_PER_FILE, createRetention } from "../../packages/account/src/server/retention.js";
import { createSpending } from "../../packages/account/src/server/spending.js";
import { createMeter, createMeteredFetch } from "../../packages/account/src/server/meter.js";
import { createTaskRuns, createUsageRecorder } from "../../packages/account/src/server/usage.js";
import { ownedHandles } from "../support/ownedHandles.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";
import { tempFolder } from "../support/tempFolder.mjs";

// What work uses (D-56, D-73), on the database every server shares (D-15): Mercbot's own recorder counts each AI call,
// a computer's and commands' seconds for the home, person and bot they were for, with what each cost at its
// provider, and never holds, refuses or pauses anything; who sees which spending; and old daily totals archived once
// by many servers.

/**
 * A home of its own with an owner, a member and two bots (the member's named like a spreadsheet formula), so each
 * test's figures are its own.
 */
async function setup(context) {
  const knex = await connectTestDatabase();
  const stamp = `${Date.now()}${Math.floor(Math.random() * 1000)}`;
  const [owner, member] = await knex("users").insert([
    { auth_provider: "test", auth_provider_user_sid: `own-${stamp}`, email: `own-${stamp}@example.com`, username: `own${stamp}`, display_name: "Olive" },
    { auth_provider: "test", auth_provider_user_sid: `mem-${stamp}`, email: `mem-${stamp}@example.com`, username: `mem${stamp}`, display_name: "Max" }
  ]).returning("id");
  const [home] = await knex("workspaces").insert({ slug: `usage-${stamp}`, name: `Usage ${stamp}`, owner_user_id: owner.id, is_personal: false }).returning("id");
  await knex("workspace_memberships").insert([
    { workspace_id: home.id, user_id: owner.id, role_sid: "owner", status: "active" },
    { workspace_id: home.id, user_id: member.id, role_sid: "member", status: "active" }
  ]);
  const [bot, formula] = await knex("bots").insert([
    { made_by: owner.id, workspace_id: home.id, name: "Scout", color: "#1E86FC" },
    { made_by: member.id, workspace_id: home.id, name: "=HYPERLINK(\"x\")", color: "#1E86FC" }
  ]).returning("*");
  const { features, profiles } = await ownedHandles(knex, context, { "mercbot.account": ACCOUNT_OWNS });
  const { resources, systemContext } = features["mercbot.account"];
  // Database clean-ups a test adds run before the connection closes: a test's own after hooks would run after it.
  const cleanups = [];
  context.after(async () => {
    for (const cleanup of cleanups.reverse()) await cleanup();
    await knex.destroy();
  });
  const directory = {
    botMaker: async (botId) => {
      const found = [bot, formula].find((entry) => String(entry.id) === String(botId));
      return found ? { madeBy: String(found.made_by), workspaceId: String(home.id), name: found.name } : null;
    }
  };
  const recorder = (now) => createUsageRecorder({ resources, systemContext, directory, ...(now ? { now } : {}) });
  return {
    knex, resources, systemContext, profiles, recorder, cleanup: (step) => cleanups.push(step),
    homeId: String(home.id), ownerId: String(owner.id), memberId: String(member.id), botId: String(bot.id), formulaBot: String(formula.id)
  };
}

const NANO = 1e9;
const sum = async (knex, table, column, where) => Number((await knex(table).where(where).sum({ total: column }))[0].total) || 0;

test("every AI call, computer's time and command is recorded with what its provider reported it cost, else as unknown; nothing is held, refused or paused", async (context) => {
  const { knex, recorder: make, homeId, ownerId, memberId, botId } = await setup(context);
  const recorder = make();
  const since = new Date(Date.now() - 1000);
  const chat = { state: "done", cacheHit: 100, cacheMiss: 200, output: 50 };
  await recorder.finish(await recorder.open({ userId: ownerId, botId, work: "chat", provider: "together", requestChars: 3000, mostOutput: 1000 }), chat);
  await recorder.finish(await recorder.open({ userId: memberId, botId, work: "build", provider: "deepinfra", requestChars: 2000 }), { state: "done", reportedCost: 0.01 });
  const picture = { state: "done", cacheMiss: 10, output: 1290, images: 1 };
  await recorder.finish(await recorder.open({ userId: memberId, botId, provider: "gemini", pictures: 1 }), picture);
  const events = await knex("usage_events").where({ workspace_id: homeId }).orderBy("id");
  assert.deepEqual(
    events.map((event) => [event.kind, event.purpose, event.state, event.bot_name, event.cost_nano === null ? null : Number(event.cost_nano)]),
    [
      ["premium", "chat", "done", "Scout", null],
      ["economy", "build", "done", "Scout", 1e7],
      ["images", "chat", "done", "Scout", null]
    ],
    "the provider's own figure when it gives one, else unknown (D-272: Mercbot keeps no price list)"
  );
  assert.equal(await sum(knex, "usage_daily", "unknown_cost_calls", { workspace_id: homeId }), 2, "the totals count the calls of unknown cost apart");
  assert.equal(await sum(knex, "usage_daily", "cost_nano", { workspace_id: homeId }), 1e7, "and add only the known costs");

  // Work that names nobody (a chat's summary) is recorded on its bot for no one, never for the bot's maker (R8).
  await recorder.finish(await recorder.open({ botId, work: "background", provider: "together", requestChars: 100 }), { state: "done", reportedCost: 0.001 });
  const summary = await knex("usage_events").where({ workspace_id: homeId }).orderBy("id", "desc").first("bot_id", "user_id");
  assert.deepEqual([String(summary.bot_id), summary.user_id], [botId, null], "the bot's, for no one");

  // A computer's time is never stopped for what it uses, and is counted in seconds awake, at no cost of its own: each
  // block as it renews, and the rest when it sleeps.
  const computer = await recorder.startComputerTime({ computerId: "1", botId });
  for (let block = 0; block < 2; block += 1) assert.equal(await recorder.renewComputerTime(computer, 600), true);
  assert.equal(await recorder.finishComputerTime(computer, 50), true);
  assert.equal(await recorder.release(await recorder.startComputerTime({ computerId: "2", botId })), true, "one that couldn't start is let go (D-206)");
  assert.equal(await sum(knex, "usage_daily", "seconds", { workspace_id: homeId, kind: "computer" }), 1250);
  assert.equal(await sum(knex, "usage_daily", "calls", { workspace_id: homeId, kind: "computer" }), 0);
  assert.equal(await sum(knex, "usage_daily", "cost_nano", { workspace_id: homeId, kind: "computer" }), 0);
  assert.deepEqual((await knex("usage_events").where({ workspace_id: homeId, kind: "computer" }).orderBy("id")).map((row) => row.seconds), [600, 600, 50], "a row for each block it was awake and the rest, none for one that couldn't start");

  // A command's computation is never stopped for what it uses, and is counted in seconds, without a row of its own.
  const command = await recorder.startComputation({ botId, userId: memberId });
  for (let block = 0; block < 3; block += 1) assert.equal(await recorder.renewComputation(command), true);
  assert.equal(await recorder.finishComputation(command, 700), true);
  assert.equal(await sum(knex, "usage_daily", "seconds", { workspace_id: homeId, kind: "computation" }), 700);
  assert.equal(await knex("usage_events").where({ workspace_id: homeId, kind: "computation" }).first(), undefined);

  // The totals add up the rows they count, and a goal's spending is the member's work on the bot since it began.
  for (const column of ["calls", "cost_nano", "unknown_cost_calls", "seconds"]) {
    assert.equal(await sum(knex, "usage_monthly", column, { workspace_id: homeId }), await sum(knex, "usage_daily", column, { workspace_id: homeId }), column);
  }
  assert.equal(await recorder.spentSince({ workspaceId: homeId, userId: memberId, botId, since }), 1e7 / 1e9, "the picture's unknown cost adds nothing");

  // However much a home has used, nothing is refused, held or paused: the largest call opens. (No other table keeps
  // anything for a home's use: everyTableOwned.integration.test.js finds every table a feature's.)
  await knex("usage_monthly").insert({ workspace_id: homeId, month: `${new Date().toISOString().slice(0, 7)}-01`, bot_id: 0, user_id: 0, kind: "premium", calls: 1, cost_nano: 1e15 });
  const largest = await recorder.open({ userId: memberId, botId, provider: "together", requestChars: 3e9, mostOutput: 1e9 });
  assert.equal(await recorder.finish(largest, { state: "failed" }), true);
  assert.equal(await recorder.pausedMessage(homeId), null);
});

test("a computer's block that crosses midnight (UTC) counts each part on the day it fell", async (context) => {
  const { knex, recorder: make, homeId, botId } = await setup(context);
  const midnight = new Date(`${new Date().toISOString().slice(0, 10)}T00:00:00.000Z`);
  const recorder = make(() => new Date(midnight.getTime() + 4 * 60 * 1000));
  const computer = await recorder.startComputerTime({ computerId: "3", botId });
  assert.equal(await recorder.renewComputerTime(computer, 600), true);
  const days = await knex("usage_daily").where({ workspace_id: homeId, kind: "computer" }).orderBy("day")
    .select(knex.raw("to_char(day, 'YYYY-MM-DD') as day"), "seconds");
  const yesterday = new Date(midnight.getTime() - 1).toISOString().slice(0, 10);
  assert.deepEqual(days.map((row) => [row.day, Number(row.seconds)]), [
    [yesterday, 360],
    [midnight.toISOString().slice(0, 10), 240]
  ]);
});

test("work a routine or a watch runs is counted for its task too: its AI calls and commands, never a computer's time", async (context) => {
  const { knex, recorder: make, resources, systemContext, homeId, ownerId, memberId, botId, cleanup } = await setup(context);
  cleanup(() => knex("usage_tasks_daily").where({ workspace_id: homeId }).del());
  const recorder = make();
  const routine = { kind: "routine", id: "71" };
  const chat = { state: "done", cacheHit: 100, cacheMiss: 200, output: 50 };
  await recorder.finish(await recorder.open({ userId: ownerId, botId, task: routine, work: "background", provider: "together" }), chat);
  await recorder.finish(await recorder.open({ userId: ownerId, botId, task: routine, work: "background", provider: "together" }), chat);
  await recorder.finishComputation(await recorder.startComputation({ userId: ownerId, botId, task: routine }), 30);
  await recorder.finishComputerTime(await recorder.startComputerTime({ computerId: "9", userId: ownerId, botId, task: routine }), 60);
  // Not a task: a chat reply, and a task of a kind Mercbot doesn't count.
  await recorder.finish(await recorder.open({ userId: ownerId, botId, provider: "together" }), chat);
  await recorder.finish(await recorder.open({ userId: ownerId, botId, task: { kind: "goal", id: "3" }, provider: "together" }), chat);
  const rows = await knex("usage_tasks_daily").where({ workspace_id: homeId });
  assert.deepEqual(
    rows.map((row) => [row.task_kind, row.task_id, String(row.user_id), row.runs, row.calls, Number(row.cost_nano), row.unknown_cost_calls]),
    [["routine", "71", ownerId, 0, 2, 0, 2]],
    "both calls reported no cost: unknown, counted apart"
  );

  // Runs are counted once each, whoever records the work.
  const runs = createTaskRuns({ resources, systemContext });
  await Promise.all([runs.countRun({ ...routine, workspaceId: homeId, userId: ownerId }), runs.countRun({ ...routine, workspaceId: homeId, userId: ownerId })]);
  await runs.countRun({ kind: "watch", id: "5", workspaceId: homeId, userId: memberId });
  assert.equal(await runs.countRun({ kind: "goal", id: "5", workspaceId: homeId }), false);
  const counted = await knex("usage_tasks_daily").where({ workspace_id: homeId }).orderBy("task_kind");
  assert.deepEqual(counted.map((row) => [row.task_kind, row.runs]), [["routine", 2], ["watch", 1]]);

  // The reader sees what it may: owners and admins every task, a member those that run as them.
  const spending = createSpending({ resources, systemContext });
  const whole = await spending.tasks(homeId, { userId: ownerId, manages: true });
  assert.deepEqual(whole.map((row) => [row.kind, row.id, row.runs, row.calls]), [["routine", "71", 2, 2], ["watch", "5", 1, 0]]);
  const own = await spending.tasks(homeId, { userId: memberId, manages: false });
  assert.deepEqual(own.map((row) => row.id), ["5"]);
});

test("a task's day keeps only the kinds Mercbot counts, never a negative count, and two servers' first calls on it both count", async (context) => {
  const { knex, recorder: make, homeId, ownerId, botId, cleanup } = await setup(context);
  cleanup(() => knex("usage_tasks_daily").where({ workspace_id: homeId }).del());
  const row = (fields) => ({ workspace_id: homeId, day: "2026-11-24", task_kind: "routine", task_id: "1", ...fields });
  await assert.rejects(knex("usage_tasks_daily").insert(row({ task_kind: "goal" })), /ck_usage_tasks_daily_kind/u);
  for (const column of ["runs", "calls", "cost_nano"]) {
    await assert.rejects(knex("usage_tasks_daily").insert(row({ [column]: -1 })), /ck_usage_tasks_daily_counts/u, column);
  }
  // Two calls of one run finishing at once on different servers: the day's row is made once, and both count.
  const recorder = make();
  const routine = { kind: "routine", id: "88" };
  const done = { state: "done", cacheHit: 0, cacheMiss: 100, output: 10 };
  const tickets = await Promise.all([1, 2].map(() => recorder.open({ userId: ownerId, botId, task: routine, provider: "together" })));
  await Promise.all(tickets.map((ticket) => recorder.finish(ticket, done)));
  const days = await knex("usage_tasks_daily").where({ workspace_id: homeId, task_id: "88" });
  assert.deepEqual(days.map((day) => day.calls), [2]);
});

test("an AI call that sent the start every home's bots share is recorded so, and one that didn't isn't (D-274)", async (context) => {
  const { knex, recorder: make, homeId, ownerId, botId } = await setup(context);
  const recorder = make();
  await recorder.finish(await recorder.open({ userId: ownerId, botId, work: "chat", provider: "together", sharedStart: true }), { state: "done" });
  await recorder.finish(await recorder.open({ userId: ownerId, botId, work: "chat", provider: "together" }), { state: "done" });
  const events = await knex("usage_events").where({ workspace_id: homeId }).orderBy("id");
  assert.deepEqual(events.map((event) => event.shared_start), [true, false]);
});

test("the meter carries the task a run is for to each AI call made inside it", async (context) => {
  const opened = [];
  const recorder = { open: async (call) => (opened.push(call), call), finish: async () => true };
  const meter = createMeter({ recorder });
  const real = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({ usage: { prompt_tokens: 1, completion_tokens: 1 } }), { headers: { "content-type": "application/json" } });
  context.after(() => {
    globalThis.fetch = real;
  });
  const send = createMeteredFetch({}, "together");
  await meter.track({ userId: "1", botId: "2", workspaceId: "3", task: { kind: "watch", id: "8" }, work: "background" }, async () => {
    await send("https://example.com", { method: "POST", body: "{}" });
    // Work started inside carries on counting for it.
    await meter.track({ botId: "4" }, () => send("https://example.com", { method: "POST", body: "{}" }));
  });
  await meter.track({ userId: "1", botId: "2", workspaceId: "3" }, () => send("https://example.com", { method: "POST", body: "{}" }));
  assert.deepEqual(opened.map((call) => call.task ?? null), [{ kind: "watch", id: "8" }, { kind: "watch", id: "8" }, null]);
});

test("recurring tasks' days older than 13 months are deleted by the upkeep", async (context) => {
  const { knex, resources, systemContext, homeId, cleanup } = await setup(context);
  cleanup(() => knex("usage_tasks_daily").where({ workspace_id: homeId }).del());
  const now = new Date();
  const old = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 13, 15)).toISOString().slice(0, 10);
  const kept = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 12, 1)).toISOString().slice(0, 10);
  await knex("usage_tasks_daily").insert([
    { workspace_id: homeId, day: old, task_kind: "routine", task_id: "1", runs: 1 },
    { workspace_id: homeId, day: kept, task_kind: "routine", task_id: "1", runs: 1 }
  ]);
  const retention = createRetention({ resources, systemContext, env: {}, knex, archivedColumns: [], filesSync: () => null });
  await retention.dropOldTaskDays();
  const days = (await knex("usage_tasks_daily").where({ workspace_id: homeId }).select(knex.raw("to_char(day, 'YYYY-MM-DD') as day"))).map((row) => row.day);
  assert.deepEqual(days, [kept]);
});

test("owners and admins see the whole home's spending; a member sees their own use", async (context) => {
  const { knex, resources, systemContext, profiles, recorder: make, homeId, ownerId, memberId, botId } = await setup(context);
  const recorder = make();
  const spending = createSpending({ resources, systemContext });
  const reports = createReports({ resources, systemContext, profiles });
  await recorder.finish(await recorder.open({ userId: ownerId, botId, provider: "together" }), { state: "done", reportedCost: 0.5 });
  await recorder.finish(await recorder.open({ userId: memberId, botId, provider: "deepinfra" }), { state: "done", reportedCost: 0.25 });
  const picture = { state: "done", cacheMiss: 10, output: 1290, images: 2 };
  await recorder.finish(await recorder.open({ userId: memberId, botId, provider: "gemini", pictures: 2 }), picture);
  // Gemini reports no cost: the pictures' is unknown (D-272), counted apart and never as $0.
  const pictures = 0;

  const owner = { userId: ownerId, manages: true };
  const member = { userId: memberId, manages: false };
  const month = new Date().toISOString().slice(0, 7);
  assert.deepEqual(await spending.summary(homeId, owner), { scope: "home", month, monthNano: 5e8 + 2.5e8 + pictures, unknownCalls: 1, note: null, attention: false, action: null });
  assert.deepEqual(await spending.summary(homeId, member), { scope: "own", month, monthNano: 2.5e8 + pictures, unknownCalls: 1, note: null, attention: false, action: null });

  const whole = await reports.report(homeId, owner);
  assert.deepEqual([whole.totalNano, whole.unknownCalls], [7.5e8 + pictures, 1]);
  assert.deepEqual(whole.byKind.map((row) => [row.name, row.spentNano, row.images, row.unknownCalls]), [["AI", 7.5e8, 0, 0], ["Pictures", pictures, 2, 1]], "the premium and the economy AI, one line (Q32); the pictures' cost unknown");
  assert.deepEqual(whole.byBot, [{ botId, name: "Scout", spentNano: 7.5e8 + pictures, calls: 3, unknownCalls: 1 }]);
  assert.deepEqual(whole.byPerson.map((row) => [row.name, row.spentNano]), [["Olive", 5e8], ["Max", 2.5e8 + pictures]]);
  assert.deepEqual(whole.byDay.filter((day) => day.spentNano).map((day) => day.day), [new Date().toISOString().slice(0, 10)], "days are UTC's");
  const own = await reports.report(homeId, member);
  assert.deepEqual([own.scope, own.totalNano, own.byPerson], ["own", 2.5e8 + pictures, []], "only the member's own use, and no one else's");

  const { stream } = reports.exportCsv(homeId, owner);
  const lines = (await text(stream)).trim().split("\r\n");
  assert.equal(lines[0], "Day,Bot,Person,Kind,Uses,Pictures,Seconds,Spent (USD),Uses of unknown cost");
  assert.ok(lines.includes(`${new Date().toISOString().slice(0, 10)},Scout,Olive,AI,1,0,0,0.5,0`), lines.join("\n"));
  assert.ok(lines.includes(`${new Date().toISOString().slice(0, 10)},Scout,Max,Pictures,1,2,0,,1`), "the pictures' cost unknown, never $0");
  assert.equal(lines.length, 4);

  // A copy built on Mercbot names the kinds its way: kinds given their own names are their own lines, and the CSV
  // says those names.
  const named = createReports({ resources, systemContext, profiles, kindNames: { premium: "Quick AI", economy: "Patient AI", images: "Pictures" } });
  const apart = await named.report(homeId, owner);
  assert.deepEqual(apart.byKind.map((row) => [row.name, row.spentNano, row.calls]).sort(), [["Patient AI", 2.5e8, 1], ["Pictures", pictures, 1], ["Quick AI", 5e8, 1]]);
  const namedLines = (await text(named.exportCsv(homeId, owner).stream)).trim().split("\r\n");
  assert.ok(namedLines.includes(`${new Date().toISOString().slice(0, 10)},Scout,Olive,Quick AI,1,0,0,0.5,0`), namedLines.join("\n"));
  assert.equal(await knex("usage_events").where({ workspace_id: homeId }).count({ n: "*" }).first().then((row) => Number(row.n)), 3);
});

test("a report adds up any range of days by day, kind, bot and person from the totals, and its CSV streams the same, safe to open", async (context) => {
  const { knex, resources, systemContext, profiles, recorder: make, homeId, ownerId, memberId, botId, formulaBot } = await setup(context);
  const recorder = make();
  const owner = { userId: ownerId, manages: true };
  const member = { userId: memberId, manages: false };
  const reports = createReports({ resources, systemContext, profiles });
  await recorder.finish(await recorder.open({ userId: ownerId, botId, provider: "together" }), { state: "done", reportedCost: 0.5 });
  await recorder.finish(await recorder.open({ userId: memberId, botId: formulaBot, provider: "deepinfra" }), { state: "done", reportedCost: 0.25 });

  const whole = await reports.report(homeId, owner);
  assert.equal(whole.scope, "home");
  assert.equal(whole.totalNano, 0.75 * NANO);
  assert.deepEqual(whole.byBot.map((row) => [row.name, row.spentNano]), [["Scout", 0.5 * NANO], ["=HYPERLINK(\"x\")", 0.25 * NANO]]);
  assert.deepEqual(whole.byPerson.map((row) => [row.name, row.spentNano]), [["Olive", 0.5 * NANO], ["Max", 0.25 * NANO]]);
  assert.equal(whole.byDay.length, Number(whole.to.slice(8)), "every day of the month so far");
  assert.equal(whole.byDay.at(-1).spentNano, 0.75 * NANO);
  const own = await reports.report(homeId, member);
  assert.deepEqual([own.scope, own.totalNano, own.byPerson], ["own", 0.25 * NANO, []], "a member, their own use");

  const today = whole.to;
  assert.equal(today, new Date().toISOString().slice(0, 10), "days are UTC's");
  const day = await reports.report(homeId, { ...owner, from: today, to: today });
  assert.deepEqual(day.byDay, [{ day: today, spentNano: 0.75 * NANO, unknownCalls: 0 }]);
  // The daily totals are kept for this month and the twelve before it: any range of up to a year starting then.
  const now = new Date();
  const kept = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 12, 1));
  const longest = await reports.report(homeId, { ...owner, from: kept.toISOString().slice(0, 10), to: new Date(kept.getTime() + 365 * 86_400_000).toISOString().slice(0, 10) });
  assert.deepEqual([longest.daysKept, longest.byDay.length], [true, 366]);
  // An older month is read whole from the monthly totals, kept for good, without its days.
  const old = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 14, 1));
  const oldMonth = old.toISOString().slice(0, 7);
  const oldLast = new Date(Date.UTC(old.getUTCFullYear(), old.getUTCMonth() + 1, 0)).toISOString().slice(0, 10);
  await knex("usage_monthly").insert({
    workspace_id: homeId, month: `${oldMonth}-01`, bot_id: botId, user_id: ownerId, kind: "premium", bot_name: "Scout", calls: 4, cost_nano: 3 * NANO
  });
  const archived = await reports.report(homeId, { ...owner, from: `${oldMonth}-01`, to: oldLast });
  assert.deepEqual([archived.daysKept, archived.byDay, archived.totalNano], [false, [], 3 * NANO]);
  assert.deepEqual(archived.byPerson.map((row) => [row.name, row.spentNano, row.calls]), [["Olive", 3 * NANO, 4]]);
  const tooOld = (error) => error.statusCode === 400 && error.code === "report_range_too_old";
  await assert.rejects(reports.report(homeId, { ...owner, from: `${oldMonth}-02`, to: oldLast }), tooOld, "part of a month older than the days kept");
  const invalid = (error) => error.statusCode === 400 && error.code === "report_range_invalid";
  await assert.rejects(reports.report(homeId, { ...owner, from: "2026-02-02", to: "2026-02-01" }), invalid);
  await assert.rejects(reports.report(homeId, { ...owner, from: "2024-01-01", to: "2025-01-01" }), invalid, "a year and a day at most");
  await assert.rejects(reports.report(homeId, { ...owner, from: "2026-02-30", to: "2026-03-01" }), invalid);

  const csv = reports.exportCsv(homeId, { ...owner, from: today, to: today });
  assert.equal(csv.fileName, `mercbot-spending-${today}-to-${today}.csv`);
  assert.deepEqual((await text(csv.stream)).split("\r\n"), [
    "Day,Bot,Person,Kind,Uses,Pictures,Seconds,Spent (USD),Uses of unknown cost",
    `${today},Scout,Olive,AI,1,0,0,0.5,0`,
    `${today},"'=HYPERLINK(""x"")",Max,AI,1,0,0,0.25,0`,
    ""
  ]);
  assert.deepEqual((await text(reports.exportCsv(homeId, { ...member, from: today, to: today }).stream)).split("\r\n").slice(1), [
    `${today},"'=HYPERLINK(""x"")",Max,AI,1,0,0,0.25,0`,
    ""
  ], "a member's CSV is their own use");
  assert.deepEqual((await text(reports.exportCsv(homeId, { ...owner, from: `${oldMonth}-01`, to: oldLast }).stream)).split("\r\n"), [
    "Month,Bot,Person,Kind,Uses,Pictures,Seconds,Spent (USD),Uses of unknown cost",
    `${oldMonth},Scout,Olive,AI,4,0,0,3,0`,
    ""
  ], "an older month, a line per bot, person and kind");
  // A CSV longer than a page reads every row once, in order.
  await knex("usage_daily").insert(Array.from({ length: 250 }, (_, index) => ({
    workspace_id: homeId, day: today, bot_id: 100_000 + index, user_id: ownerId, kind: "images", bot_name: `Bot ${index}`, calls: 1, images: 1, cost_nano: NANO
  })));
  const long = (await text(reports.exportCsv(homeId, { ...owner, from: today, to: today }).stream)).split("\r\n").slice(3, -1);
  assert.deepEqual(long, Array.from({ length: 250 }, (_, index) => `${today},Bot ${index},Olive,Pictures,1,1,0,1,0`));
  assert.deepEqual([csvDollars(1), csvDollars("123456789012"), csvDollars(-5e8), csvDollars(0)], ["0.000000001", "123.456789012", "-0.5", "0"]);
  assert.deepEqual([csvCell("+1"), csvCell("@a"), csvCell("-2"), csvCell(-2), csvCell("a,b"), csvCell(null)], ["'+1", "'@a", "'-2", "-2", "\"a,b\"", ""]);
});

test("the premium and the economy AI's work is one \"AI\" line in a report and in its CSV, the other kinds their own", async (context) => {
  const { knex, resources, systemContext, profiles, homeId, ownerId, botId } = await setup(context);
  const reports = createReports({ resources, systemContext, profiles });
  const today = new Date().toISOString().slice(0, 10);
  const row = (kind, calls, costNano, extra = {}) => ({ workspace_id: homeId, day: today, bot_id: botId, user_id: ownerId, kind, bot_name: "Scout", calls, cost_nano: costNano, ...extra });
  await knex("usage_daily").insert([
    row("premium", 3, 0.5 * NANO),
    row("economy", 2, 0.25 * NANO),
    row("images", 1, 0.125 * NANO, { images: 1 }),
    row("computation", 0, 0, { seconds: 42 })
  ]);
  const owner = { userId: ownerId, manages: true, from: today, to: today };
  const { byKind } = await reports.report(homeId, owner);
  assert.deepEqual(byKind.map((line) => [line.name, line.calls, line.spentNano]), [
    ["Commands", 0, 0],
    ["AI", 5, 0.75 * NANO],
    ["Pictures", 1, 0.125 * NANO]
  ]);
  assert.deepEqual((await text(reports.exportCsv(homeId, owner).stream)).split("\r\n"), [
    "Day,Bot,Person,Kind,Uses,Pictures,Seconds,Spent (USD),Uses of unknown cost",
    `${today},Scout,Olive,Commands,0,0,42,0,0`,
    `${today},Scout,Olive,AI,5,0,0,0.75,0`,
    `${today},Scout,Olive,Pictures,1,1,0,0.125,0`,
    ""
  ]);

  // A bot's AI line whose economy row ends a page and premium row starts the next is still one line.
  const size = resources.usageDaily.pageLimits().request;
  await knex("usage_daily").where({ workspace_id: homeId }).del();
  await knex("usage_daily").insert([
    ...Array.from({ length: size - 1 }, (_, index) => row("images", 1, NANO, { bot_id: 100_000 + index, bot_name: `Bot ${index}`, images: 1 })),
    row("economy", 2, 0.25 * NANO, { bot_id: 200_000, bot_name: "Last" }),
    row("premium", 3, 0.5 * NANO, { bot_id: 200_000, bot_name: "Last" })
  ]);
  const lines = (await text(reports.exportCsv(homeId, owner).stream)).split("\r\n").slice(1, -1);
  assert.deepEqual([lines.length, lines.at(-1)], [size, `${today},Last,Olive,AI,5,0,0,0.75,0`]);
});

test("a CSV line whose cost is unknown says so: its known spending, its uses of unknown cost beside it, and no $0 for a cost not known at all", async (context) => {
  const { knex, resources, systemContext, profiles, homeId, ownerId, botId } = await setup(context);
  const reports = createReports({ resources, systemContext, profiles });
  const today = new Date().toISOString().slice(0, 10);
  const row = (kind, calls, costNano, unknown, extra = {}) => ({
    workspace_id: homeId, day: today, bot_id: botId, user_id: ownerId, kind, bot_name: "Scout", calls, cost_nano: costNano, unknown_cost_calls: unknown, ...extra
  });
  await knex("usage_daily").insert([
    row("premium", 3, 0.5 * NANO, 1),
    row("economy", 2, 0.25 * NANO, 0),
    row("images", 1, 0, 1, { images: 1 }),
    row("computation", 0, 0, 0, { seconds: 42 })
  ]);
  const owner = { userId: ownerId, manages: true, from: today, to: today };
  assert.deepEqual((await text(reports.exportCsv(homeId, owner).stream)).split("\r\n"), [
    "Day,Bot,Person,Kind,Uses,Pictures,Seconds,Spent (USD),Uses of unknown cost",
    `${today},Scout,Olive,Commands,0,0,42,0,0`,
    `${today},Scout,Olive,AI,5,0,0,0.75,1`,
    `${today},Scout,Olive,Pictures,1,1,0,,1`,
    ""
  ]);
});

test("a report's bots and people carry their uses of unknown cost beside what they spent", async (context) => {
  const { knex, resources, systemContext, profiles, homeId, ownerId, botId } = await setup(context);
  const reports = createReports({ resources, systemContext, profiles });
  const today = new Date().toISOString().slice(0, 10);
  await knex("usage_daily").insert([
    { workspace_id: homeId, day: today, bot_id: botId, user_id: ownerId, kind: "premium", bot_name: "Scout", calls: 3, cost_nano: 0.5 * NANO, unknown_cost_calls: 1 },
    { workspace_id: homeId, day: today, bot_id: botId, user_id: ownerId, kind: "images", bot_name: "Scout", calls: 1, images: 1, cost_nano: 0, unknown_cost_calls: 1 }
  ]);
  const { byBot, byPerson } = await reports.report(homeId, { userId: ownerId, manages: true, from: today, to: today });
  assert.deepEqual(byBot, [{ botId, name: "Scout", spentNano: 0.5 * NANO, calls: 4, unknownCalls: 2 }]);
  assert.deepEqual(byPerson.map((line) => [line.name, line.spentNano, line.unknownCalls]), [["Olive", 0.5 * NANO, 2]]);
});

test("a report's days carry their uses of unknown cost beside what they spent, for the chart", async (context) => {
  const { knex, resources, systemContext, profiles, homeId, ownerId, botId } = await setup(context);
  const reports = createReports({ resources, systemContext, profiles });
  const today = new Date().toISOString().slice(0, 10);
  await knex("usage_daily").insert([
    { workspace_id: homeId, day: today, bot_id: botId, user_id: ownerId, kind: "premium", bot_name: "Scout", calls: 3, cost_nano: 0.5 * NANO, unknown_cost_calls: 1 },
    { workspace_id: homeId, day: today, bot_id: botId, user_id: ownerId, kind: "images", bot_name: "Scout", calls: 1, images: 1, cost_nano: 0, unknown_cost_calls: 1 }
  ]);
  const { byDay } = await reports.report(homeId, { userId: ownerId, manages: true, from: today, to: today });
  assert.deepEqual(byDay, [{ day: today, spentNano: 0.5 * NANO, unknownCalls: 2 }]);
});

test("daily totals older than 13 months are archived by home range once, by servers sweeping together, then dropped", async (context) => {
  const { knex, resources, systemContext, homeId, botId, cleanup } = await setup(context);
  const folder = await tempFolder(context, "mercbot-archive-");
  await writeFile(path.join(folder, ".mercbot-files"), "");
  const now = new Date();
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 14, 1));
  const month = start.toISOString().slice(0, 7);
  const table = `usage_daily_${month.replace("-", "")}`;
  await knex.raw("select mercbot_usage_daily_partition(?::date)", [start.toISOString().slice(0, 10)]);
  const far = Number(homeId) + HOMES_PER_FILE;
  const rows = Array.from({ length: 25 }, (_, index) => ({
    workspace_id: index === 24 ? far : homeId, day: new Date(start.getTime() + index * 86400000).toISOString().slice(0, 10), bot_id: botId, user_id: 0,
    kind: "premium", bot_name: index === 3 ? "Quote \"and\", comma\nline" : "Scout", calls: 1, cost_nano: 1000 + index
  }));
  await knex("usage_daily").insert(rows);
  const env = { MERCBOT_FILES_DIR: folder };
  const retention = (server) => createRetention({ resources, systemContext, env, knex, archivedColumns: [], filesSync: () => null, server });
  const [one, two] = await Promise.all([retention("one").sweep(), retention("two").sweep()]);
  assert.deepEqual([...one, ...two], [month], "one server archived it");
  assert.equal((await knex.raw("select to_regclass(?) as found", [table])).rows[0].found, null, "its partition was dropped whole");

  const place = path.join(folder, "usage-archive", "daily", month);
  const files = (await readdir(place)).sort();
  assert.equal(files.length, 2, "a file for each range of homes");
  const csv = gunzipSync(await readFile(path.join(place, files[0]))).toString();
  assert.equal(csv.split("\n")[0], "workspace_id,day,bot_id,user_id,kind,bot_name,calls,estimated_calls,cache_hit_tokens,cache_miss_tokens,output_tokens,images,seconds,cost_nano,unknown_cost_calls");
  assert.match(csv, new RegExp(`\n${homeId},${month}-01,${botId},0,premium,Scout,1,`, "u"), "days as written, UTC's");
  assert.match(csv, /"Quote ""and"", comma\nline"/u, "a name with commas, quotes and a line break is kept whole");
  const job = await knex("usage_jobs").where({ job: "archive", period: month }).first();
  assert.equal(job.state, "done");
  assert.deepEqual(job.details.files.map((file) => file.rows).sort(), [1, 24]);
  assert.equal(job.details.files.reduce((total, file) => total + file.sums.cost_nano, 0), rows.reduce((total, row) => total + row.cost_nano, 0));
  assert.deepEqual(await retention("three").sweep(), [], "a later sweep finds nothing to do");

  // Archives older than seven years are deleted; younger ones stay.
  await mkdir(path.join(folder, "usage-archive", "daily", "2001-02"), { recursive: true });
  await writeFile(path.join(folder, "usage-archive", "daily", "2001-02", "homes-000000000000-000000099999.csv.gz"), "");
  await retention("three").sweep();
  await assert.rejects(readdir(path.join(folder, "usage-archive", "daily", "2001-02")), { code: "ENOENT" });
  assert.equal((await readdir(place)).length, 2);

  // An unmounted files volume is never written to, and nothing is dropped.
  await rm(path.join(folder, ".mercbot-files"));
  const older = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 15, 1)).toISOString().slice(0, 10);
  await knex.raw("select mercbot_usage_daily_partition(?::date)", [older]);
  cleanup(() => knex.raw("drop table if exists ??", [`usage_daily_${older.slice(0, 7).replace("-", "")}`]));
  await knex("usage_daily").insert({ ...rows[0], day: older });
  assert.deepEqual(await retention("four").sweep(), []);
  assert.equal(await knex("usage_daily").where({ workspace_id: homeId, day: older }).first().then(Boolean), true);
});
