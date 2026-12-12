import assert from "node:assert/strict";
import test, { after } from "node:test";
import { createComputerRecords } from "../../packages/computer/src/server/computerRecords.js";
import { createComputerStarts } from "../../packages/computer/src/server/computerStarts.js";
import { WAKE_MS } from "../../packages/computer/src/server/wakeLimits.js";
import { startChatRecords } from "../support/botRecords.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";
import { testBot } from "../support/homes.mjs";

// A start recorded as under way on a server that's still alive, but for longer than any start takes (D-280,
// computerStarts.js: the wake's limit and two minutes more), isn't under way: its server lost it without ending it. The
// next start ends it, abandoned, and begins. The clock is the test's own; the server is seen now, by the database's.

const knex = await connectTestDatabase();
after(() => knex.destroy());
const T0 = Date.parse("2026-12-07T09:00:00.000Z");
// How long a start may be under way: the wake's limit, and two minutes more (computerStarts.js LONGEST_START_MS).
const LONGEST_START_MS = WAKE_MS + 2 * 60000;

/** A chat of the test's own with its computer, a start's records on the test's clock, and a live server. */
async function startsFor(context, serverId) {
  const { computer: resources, systemContext } = await startChatRecords(knex, context);
  const system = () => ({ context: systemContext("record computer starts in a test") });
  const homeOf = async (computerId) => String((await knex("conversations").where({ id: computerId }).first("workspace_id"))?.workspace_id ?? "") || null;
  const records = createComputerRecords({ resources, system, homeOf });
  const clock = { now: T0 };
  const starts = createComputerStarts({ resources, system, homeOf, liveServer: records.liveServer, clock: () => clock.now });
  const [user] = await knex("users").insert({
    auth_provider: "test", auth_provider_user_sid: `overrun-${serverId}`, email: `overrun-${serverId}@example.com`, username: `overrun${serverId.replace(/-/gu, "")}`, display_name: "Ola"
  }).returning("id");
  const bot = await testBot(knex, String(user.id), { name: "Starter" });
  await knex("mercbot_servers").insert({ id: serverId, url: `http://${serverId}.test` });
  context.after(async () => {
    await knex("workspaces").where({ id: bot.workspace_id }).del();
    await knex("users").where({ id: user.id }).del();
    await knex("mercbot_servers").where({ id: serverId }).del();
  });
  return { starts, clock, computerId: String(bot.conversation_id) };
}

/** The computer's starts as [server, outcome, ended at] each, in the order they began. */
const startsOf = async (computerId) => (await knex("computer_starts").where({ conversation_id: computerId }).orderBy("id")
  .select("server_id", "outcome", "ended_at")).map((row) => [row.server_id, row.outcome, row.ended_at?.toISOString() ?? null]);

test("a start under way on a live server for longer than any start takes is ended, abandoned, and the next start begins", async (context) => {
  const { starts, clock, computerId } = await startsFor(context, "overrun-live-a");
  await starts.begin(computerId, { serverId: "overrun-live-a", cold: true });
  clock.now += LONGEST_START_MS + 1;
  const next = await starts.begin(computerId, { serverId: "overrun-here", cold: false });
  assert.notEqual(next, null, "the next start begins");
  assert.deepEqual(await startsOf(computerId), [
    ["overrun-live-a", "abandoned", "2026-12-07T09:04:30.001Z"],
    ["overrun-here", null, null]
  ]);
});

test("a start under way on a live server for exactly as long as a start may take still refuses another", async (context) => {
  const { starts, clock, computerId } = await startsFor(context, "overrun-live-b");
  await starts.begin(computerId, { serverId: "overrun-live-b", cold: true });
  clock.now += LONGEST_START_MS;
  assert.equal(await starts.begin(computerId, { serverId: "overrun-here", cold: false }), null);
  assert.deepEqual(await startsOf(computerId), [["overrun-live-b", null, null]]);
});
