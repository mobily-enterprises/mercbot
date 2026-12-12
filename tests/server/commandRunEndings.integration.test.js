import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test, { after } from "node:test";
import { createShellRuns } from "../../packages/files/src/server/shellRuns.js";
import { startChatRecords } from "../support/botRecords.mjs";
import { seedChat } from "../support/chatFixtures.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";

// A command run's record (shellRuns.js, D-15, D-222), on this file's own copy of the migrated test database: its ending
// is written once, while it's still running, so a run the sweep already stopped (its server stopped heartbeating, as
// another server saw it) keeps what the sweep wrote; and the sweep's loop reads when the first running run, in every
// home, goes stale, by the database's clock.

const knex = await connectTestDatabase();
after(() => knex.destroy());

/** A home of its own with a bot in one chat (its seat), and the runs' records, as the files feature makes them. */
async function homeWithRuns(context) {
  const { systemContext, files } = await startChatRecords(knex, context);
  const [anna] = (await knex("users").orderBy("id").limit(1).pluck("id")).map(String);
  const [row] = await knex("workspaces").insert({ slug: `run-endings-${randomBytes(5).toString("hex")}`, name: "Endings", owner_user_id: anna, is_personal: false }).returning("id");
  const homeId = String(row.id);
  context.after(() => knex("workspaces").where({ id: homeId }).del());
  const bot = String((await knex("bots").insert({ workspace_id: homeId, made_by: anna, name: "Busy", color: "#1E86FC" }).returning("id"))[0].id);
  const chat = await seedChat(knex, { homeId, kind: "public", title: "Work", people: [anna], bots: [bot] });
  const runs = createShellRuns({ shellRuns: files.shellRuns, systemContext });
  const begin = (script) => runs.begin(homeId, { chatBotId: String(chat.chatBotIds.get(bot)), userId: anna, why: "test", script, server: "here" });
  return { runs, begin };
}

test("a run the sweep stopped first isn't ended again by its own server: the sweep's ending stays", async (context) => {
  const { runs, begin } = await homeWithRuns(context);
  const run = await begin("sleep 600");
  await knex("shell_runs").where({ id: run.id }).update({ heartbeat_at: knex.raw("now() - interval '10 minutes'") });
  const [stopped] = (await runs.stopStale(90)).filter((row) => row.id === run.id);
  assert.equal(stopped.status, "stopped");

  assert.equal(await runs.finish(run, { status: "done", exitCode: 0, output: "finished late", changed: ["/files/chat/late.txt"] }), null);
  const kept = await knex("shell_runs").where({ id: run.id }).first();
  assert.deepEqual(
    [kept.status, kept.exit_code, kept.output, kept.changed, kept.finished_at.toISOString()],
    ["stopped", null, "", [], new Date(stopped.finished_at).toISOString()]
  );
});

test("a run's ending is written once: a second ending of the same run is refused and the first stays", async (context) => {
  const { runs, begin } = await homeWithRuns(context);
  const run = await begin("echo once");
  const ended = await runs.finish(run, { status: "done", exitCode: 0, output: "once\n", changed: [] });
  assert.deepEqual([ended.id, ended.status, ended.exit_code, ended.output], [run.id, "done", 0, "once\n"]);
  assert.equal(await runs.finish(run, { status: "failed", exitCode: 1, output: "twice\n", changed: [] }), null);
  const kept = await knex("shell_runs").where({ id: run.id }).first();
  assert.deepEqual([kept.status, kept.exit_code, kept.output], ["done", 0, "once\n"]);
});

test("the first running run, in every home, goes stale its last heartbeat and the stale seconds on; with none running, never", async (context) => {
  // Every run running in this database copy is this test's: none before it begins any.
  await knex("shell_runs").where({ status: "running" }).update({ status: "stopped" });
  const { runs, begin } = await homeWithRuns(context);
  const other = await homeWithRuns(context);
  assert.equal(await runs.nextStale(90), null);

  const older = await other.begin("sleep 600");
  const newer = await begin("sleep 600");
  await knex("shell_runs").where({ id: older.id }).update({ heartbeat_at: knex.raw("now() - interval '40 seconds'") });
  await knex("shell_runs").where({ id: newer.id }).update({ heartbeat_at: knex.raw("now() - interval '10 seconds'") });
  // A run that ended, however old its last heartbeat, never goes stale.
  const ended = await begin("true");
  await runs.finish(ended, { status: "done", exitCode: 0, output: "", changed: [] });
  await knex("shell_runs").where({ id: ended.id }).update({ heartbeat_at: knex.raw("now() - interval '1 hour'") });

  const { heartbeat_at: heartbeat } = await knex("shell_runs").where({ id: older.id }).first("heartbeat_at");
  assert.equal((await runs.nextStale(90)).toISOString(), new Date(heartbeat.getTime() + 90_000).toISOString());
});
