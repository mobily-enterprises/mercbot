import assert from "node:assert/strict";
import test, { after } from "node:test";
import { createComputerRecords } from "../../packages/computer/src/server/computerRecords.js";
import { createComputerStarts } from "../../packages/computer/src/server/computerStarts.js";
import { startChatRecords } from "../support/botRecords.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";
import { testBot } from "../support/homes.mjs";

// A chat's computer's starts (D-280), against the disposable test database: each start's record (its phases with their
// moments, cold or warm, how long it took and how it ended), what a start is expected to take from the recent ones of
// its kind, the one start a computer has under way across servers, and a person's Retry taken once. The clock is the
// test's own, moved as the start's steps would take their time.

const knex = await connectTestDatabase();
after(() => knex.destroy());
const userId = String((await knex("users").orderBy("id").first("id")).id);
const T0 = Date.parse("2026-12-07T09:00:00.000Z");

/** The starts' records on the test's own clock (`clock.now`), with the computers' records for which servers are alive. */
async function startsFor(context) {
  const { computer: resources, systemContext } = await startChatRecords(knex, context);
  const system = () => ({ context: systemContext("record computer starts in a test") });
  const homeOf = async (computerId) => String((await knex("conversations").where({ id: computerId }).first("workspace_id"))?.workspace_id ?? "") || null;
  const records = createComputerRecords({ resources, system, homeOf });
  const clock = { now: T0 };
  const starts = createComputerStarts({ resources, system, homeOf, liveServer: records.liveServer, clock: () => clock.now });
  return { starts, records, clock };
}

/** A chat of the test's own, with its computer: its id, the chat's; the home goes when the test ends. */
async function computerOf(context) {
  const bot = await testBot(knex, userId, { name: "Starter" });
  context.after(() => knex("workspaces").where({ id: bot.workspace_id }).del());
  return { computerId: String(bot.conversation_id), homeId: String(bot.workspace_id) };
}

/** A server seen now, by the database's clock, which goes when the test ends. */
async function liveServer(context, id) {
  await knex("mercbot_servers").insert({ id, url: `http://${id}.test` });
  context.after(() => knex("mercbot_servers").where({ id }).del());
}

/** The computer's starts as [id, server, cold, outcome] each: what a start just begun has recorded. */
const begunOf = async (computerId) => (await knex("computer_starts").where({ conversation_id: computerId }).orderBy("id")
  .select("id", "server_id", "cold", "outcome")).map((row) => [String(row.id), row.server_id, row.cold, row.outcome]);

const rowsOf = (computerId) => knex("computer_starts").where({ conversation_id: computerId }).orderBy("id")
  .select("server_id", "cold", "phase", "phases", "started_at", "ended_at", "outcome", "duration_ms", "error", "retry_claimed_at");

test("a start's record keeps each phase with its moment, whether it was cold, and how long it took once it started", async (context) => {
  const { starts, clock } = await startsFor(context);
  const { computerId } = await computerOf(context);
  const run = await starts.begin(computerId, { serverId: "starts-a", cold: true });
  clock.now += 4000;
  await run.phase("sandbox");
  clock.now += 11000;
  await run.phase("desktop");
  clock.now += 20000;
  await run.phase("tools");
  clock.now += 7500;
  await run.end(null);
  const [row] = await rowsOf(computerId);
  assert.deepEqual({ ...row, started_at: row.started_at.toISOString(), ended_at: row.ended_at.toISOString() }, {
    server_id: "starts-a",
    cold: true,
    phase: "tools",
    phases: [{ phase: "waking", ms: 0 }, { phase: "sandbox", ms: 4000 }, { phase: "desktop", ms: 15000 }, { phase: "tools", ms: 35000 }],
    started_at: "2026-12-07T09:00:00.000Z",
    ended_at: "2026-12-07T09:00:42.500Z",
    outcome: "started",
    duration_ms: 42500,
    error: "",
    retry_claimed_at: null
  });
});

test("a warm start that failed is recorded with the words it failed with, in the phase it reached", async (context) => {
  const { starts, clock } = await startsFor(context);
  const { computerId } = await computerOf(context);
  const run = await starts.begin(computerId, { serverId: "starts-a", cold: false });
  clock.now += 3000;
  await run.phase("sandbox");
  clock.now += 2000;
  await run.end(new Error("The bot's browser didn't start."));
  const [row] = await rowsOf(computerId);
  assert.deepEqual([row.cold, row.phase, row.outcome, row.duration_ms, row.error], [false, "sandbox", "failed", 5000, "The bot's browser didn't start."]);
});

test("the live view is shown the start under way: its phase and step, cold, when it began and the server's time now", async (context) => {
  const { starts, clock } = await startsFor(context);
  const { computerId } = await computerOf(context);
  const run = await starts.begin(computerId, { serverId: "starts-a", cold: true });
  clock.now += 61000;
  await run.phase("desktop");
  clock.now += 2000;
  assert.deepEqual(await starts.shown(computerId), {
    id: run.id,
    phase: "desktop",
    step: 3,
    steps: 4,
    cold: true,
    startedAt: "2026-12-07T09:00:00.000Z",
    now: "2026-12-07T09:01:03.000Z",
    expectedMinutes: null,
    boundMs: 120000,
    retrying: false,
    failed: false,
    error: ""
  });
});

test("the live view is shown a start that failed with its words until a Retry takes it, and no start once one started", async (context) => {
  const { starts } = await startsFor(context);
  const { computerId } = await computerOf(context);
  const failing = await starts.begin(computerId, { serverId: "starts-a", cold: false });
  await failing.end(new Error("All 3 computers are in use right now. Try again in a moment."));
  const failed = await starts.shown(computerId);
  assert.deepEqual([failed.failed, failed.error, failed.phase], [true, "All 3 computers are in use right now. Try again in a moment.", "waking"]);
  assert.equal(await starts.claimRetry(computerId, failing.id), true);
  assert.equal(await starts.shown(computerId), null, "a failed start a Retry took");
  const started = await starts.begin(computerId, { serverId: "starts-a", cold: false });
  await started.end(null);
  assert.equal(await starts.shown(computerId), null, "a start that started");
});

/** `durations` (seconds) recorded as starts of `computerId` that ended as `outcome`, `cold` or warm, a minute apart. */
async function measured(computerId, homeId, durations, { cold, outcome = "started", from = T0 }) {
  await knex("computer_starts").insert(durations.map((seconds, at) => ({
    conversation_id: computerId,
    workspace_id: homeId,
    server_id: "starts-seeded",
    cold,
    phase: "tools",
    started_at: new Date(from + at * 60000).toISOString(),
    ended_at: new Date(from + at * 60000 + seconds * 1000).toISOString(),
    outcome,
    duration_ms: seconds * 1000
  })));
}

test("a cold start is expected to take the median of the last 20 cold starts that started, rounded up to the minute", async (context) => {
  const { starts } = await startsFor(context);
  // Every start any test of this file's database measured goes first: the expectation is across all of them. Emptying
  // the table is safe here: the file's database is its own copy (jskit test --databases), and its tests run in turn.
  await knex("computer_starts").del();
  const { computerId, homeId } = await computerOf(context);
  // The oldest cold start, 10 seconds, is the 21st newest: left out. The last 20 are ten of 40 seconds and ten of 130,
  // whose median is 85 seconds: 2 minutes, rounded up. Warm starts and cold starts that failed aren't counted.
  await measured(computerId, homeId, [10], { cold: true, from: T0 - 86400000 });
  await measured(computerId, homeId, Array.from({ length: 20 }, (_, at) => (at % 2 ? 130 : 40)), { cold: true });
  await measured(computerId, homeId, [5, 5, 5, 5, 5], { cold: false });
  await measured(computerId, homeId, [900, 900, 900], { cold: true, outcome: "failed", from: T0 + 86400000 });
  assert.deepEqual(await starts.expected(true), { minutes: 2, boundMs: 120000 });
  assert.deepEqual(await starts.expected(false), { minutes: 1, boundMs: 60000 });
});

test("with fewer than 5 measured cold starts there's no number, and the stated 2 minutes is the bound", async (context) => {
  const { starts } = await startsFor(context);
  // As above: the file's own database copy, its tests in turn.
  await knex("computer_starts").del();
  const { computerId, homeId } = await computerOf(context);
  await measured(computerId, homeId, [200, 200, 200, 200], { cold: true });
  assert.deepEqual(await starts.expected(true), { minutes: null, boundMs: 120000 });
});

test("a second start of a computer while one is under way on a live server is refused, and none is recorded", async (context) => {
  const { starts } = await startsFor(context);
  const { computerId } = await computerOf(context);
  await liveServer(context, "starts-live");
  const first = await starts.begin(computerId, { serverId: "starts-live", cold: true });
  assert.deepEqual(await begunOf(computerId), [[first.id, "starts-live", true, null]], "the first is recorded, under way");
  assert.equal(await starts.begin(computerId, { serverId: "starts-other", cold: false }), null);
  assert.deepEqual((await rowsOf(computerId)).map((row) => [row.server_id, row.outcome]), [["starts-live", null]]);
});

test("two servers starting a computer at once claim one start between them", async (context) => {
  const { starts } = await startsFor(context);
  const { computerId } = await computerOf(context);
  await liveServer(context, "starts-one");
  await liveServer(context, "starts-two");
  const runs = await Promise.all([
    starts.begin(computerId, { serverId: "starts-one", cold: true }),
    starts.begin(computerId, { serverId: "starts-two", cold: true })
  ]);
  assert.equal(runs.filter(Boolean).length, 1);
  assert.equal((await rowsOf(computerId)).length, 1);
});

test("a start whose server is gone is ended, abandoned, and the next start begins", async (context) => {
  const { starts } = await startsFor(context);
  const { computerId } = await computerOf(context);
  const gone = await starts.begin(computerId, { serverId: "starts-gone", cold: true });
  const next = await starts.begin(computerId, { serverId: "starts-here", cold: false });
  assert.deepEqual(await begunOf(computerId), [[gone.id, "starts-gone", true, "abandoned"], [next.id, "starts-here", false, null]]);
  assert.deepEqual((await rowsOf(computerId)).map((row) => [row.server_id, row.outcome]), [["starts-gone", "abandoned"], ["starts-here", null]]);
});

test("a person's Retry of a start under way is taken once however many ask at once, and the next start ends it, retried", async (context) => {
  const { starts } = await startsFor(context);
  const { computerId } = await computerOf(context);
  await liveServer(context, "starts-retry");
  const run = await starts.begin(computerId, { serverId: "starts-retry", cold: true });
  const claims = await Promise.all([1, 2, 3].map(() => starts.claimRetry(computerId, run.id)));
  assert.deepEqual(claims.toSorted(), [false, false, true]);
  assert.equal((await starts.shown(computerId)).retrying, true);
  const again = await starts.begin(computerId, { serverId: "starts-retry", cold: false });
  assert.deepEqual(await begunOf(computerId), [[run.id, "starts-retry", true, "retried"], [again.id, "starts-retry", false, null]],
    "a start a Retry took no longer holds the computer");
  await run.end(new Error("A Retry started the computer again."), "retried");
  assert.deepEqual((await rowsOf(computerId)).map((row) => row.outcome), ["retried", null]);
});

test("a start that started, or another computer's, isn't retried", async (context) => {
  const { starts } = await startsFor(context);
  const { computerId } = await computerOf(context);
  const other = await computerOf(context);
  const run = await starts.begin(computerId, { serverId: "starts-a", cold: false });
  assert.equal(await starts.claimRetry(other.computerId, run.id), false);
  await run.end(null);
  assert.equal(await starts.claimRetry(computerId, run.id), false);
  assert.equal((await rowsOf(computerId))[0].retry_claimed_at, null);
});

test("a server starting again ends the starts it had under way, abandoned", async (context) => {
  const { starts } = await startsFor(context);
  const { computerId } = await computerOf(context);
  await liveServer(context, "starts-restarted");
  await starts.begin(computerId, { serverId: "starts-restarted", cold: true });
  await starts.abandonServer("starts-restarted");
  assert.deepEqual((await rowsOf(computerId)).map((row) => row.outcome), ["abandoned"]);
});
