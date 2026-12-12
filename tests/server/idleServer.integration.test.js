import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import diagnosticsChannel from "node:diagnostics_channel";
import test, { after, before } from "node:test";
import { createServer } from "../../server.js";
import { moduleClock } from "../support/moduleClock.mjs";
import { SCHEMA_CHECK } from "../support/queryCount.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";
import { testServerEnv } from "../support/testEnv.mjs";
import { insertRows } from "./characterization/seed.mjs";
import { testBot, testHome } from "../support/homes.mjs";

// A web server nobody uses (D-15, D-222): its background loops wake on the notice their work's writer sends, and
// otherwise sleep until the work they know of falls due, at most a minute (packages/notices wakeLoop.js), so an idle
// server sends its database a few statements a minute, not a claim every few seconds from each loop. The real server
// boots in this process on this file's own copy of TEST_DB_NAME (npm test, `jskit test --databases`), and every timer
// its background loops set passes on a clock the test moves (moduleClock), never waited out.
const runtimeEnv = Object.freeze(testServerEnv({
  AUTH_LOCAL_SESSION_SECRET: "idle-server-test-only-session-secret",
  DB_CLIENT: "pg",
  HOST: "127.0.0.1",
  NODE_ENV: "test",
  APP_ENV: "test",
  PORT: "0",
  SERVER_SURFACE: "all"
}));

// The modules whose timers run a web server's background work: the loops, their leases and sweeps, and the servers'
// heartbeats. The notices' own listening connection keeps real time (its check every 30 s never comes in this test).
const BACKGROUND = [
  "packages/notices/src/server/wakeLoop.js",
  "@jskit-ai/agent-runtime/src/server/",
  "@jskit-ai/realtime/src/server/",
  // JSKIT's clean-up of the rate-limit windows that ended (rateLimits.js).
  "@jskit-ai/database-runtime/src/server/",
  "packages/bots/src/server/",
  "packages/apps/src/server/",
  "packages/files/src/server/",
  "packages/computer/src/server/",
  "packages/account/src/server/",
  // The apps' event streams (D-265): every web server sweeps for streams no server holds, and renews the leases of those
  // it holds.
  "packages/integrations/src/server/"
];

let knex;
let userId;
let homeId;
let bot;

before(async () => {
  knex = await connectTestDatabase();
  userId = String((await knex("users").orderBy("id").first("id")).id);
  homeId = String(await testHome(knex, userId));
  bot = await testBot(knex, userId, { name: "Idle" });
});

after(async () => {
  if (knex && bot) await knex("bots").where({ id: bot.id }).del();
  await knex?.destroy();
});

/** The server's statements as it sends them, by their SQL's start, AnyAPI's schema checks apart. */
function watchStatements() {
  const sent = [];
  const seen = (query) => {
    const sql = String(query?.sql || "");
    if (!SCHEMA_CHECK.test(sql)) sent.push(sql.replace(/\s+/gu, " ").trim().slice(0, 90));
  };
  diagnosticsChannel.subscribe("jskit:database:query", seen);
  return { sent, stop: () => diagnosticsChannel.unsubscribe("jskit:database:query", seen) };
}

/**
 * Until the server's work in hand is done: none of its connections is running a statement or holds a transaction open,
 * and it sent nothing new, three looks in a row. Each look is one read of pg_stat_activity, never a wait of its own.
 */
async function settle(statements) {
  for (let quiet = 0, seen = -1; quiet < 3;) {
    const { rows: [{ busy }] } = await knex.raw(
      "select count(*)::int as busy from pg_stat_activity where datname = current_database() and pid <> pg_backend_pid() and state in ('active', 'idle in transaction')"
    );
    await new Promise((resolve) => setImmediate(resolve));
    quiet = busy === 0 && statements.sent.length === seen ? quiet + 1 : 0;
    seen = statements.sent.length;
  }
}

/** Moves the clock `ms` on a second at a time, letting the work each second starts finish. */
async function pass(clock, statements, ms) {
  for (let moved = 0; moved < ms; moved += 1000) {
    await clock.advance(Math.min(1000, ms - moved));
    await settle(statements);
  }
}

/** How many of each statement, the most sent first. */
const tally = (sent) => Object.entries(Object.groupBy(sent, (sql) => sql)).map(([sql, list]) => `${list.length} ${sql}`).sort((a, b) => parseInt(b) - parseInt(a));

/** An Apps hand-off for the test's bot, as queueTask writes it, with `fields` over it. */
async function appJob(fields = {}) {
  const [job] = await insertRows(knex, "app_jobs", {
    kind: "handoff",
    bot_id: bot.id,
    chat_bot_id: bot.chat_bot_id,
    user_id: userId,
    title: "Hand-off",
    prompt: "Carry on",
    status: "queued",
    ...fields
  }, homeId);
  return job;
}

test("a web server left idle", async (context) => {
  // The loops' Date.now() reads the moved clock from the moment it was made.
  const clockStart = Date.now();
  const clock = moduleClock(context, BACKGROUND, { dates: true });
  const loopsNow = () => clockStart + clock.now();
  const statements = watchStatements();
  const app = await createServer({ runtimeEnv, gate: false, role: "web" });
  try {
    await app.listen({ host: "127.0.0.1", port: 0 });
    await settle(statements);
    // A first minute for what a server does once after it starts (the sweeps' first hourly clear-out), then to just past
    // the next whole minute, when the loops that look on the minute (routines', the apps' timetables) have looked: the
    // minute counted then holds exactly one look of each loop.
    await pass(clock, statements, 60_000);
    await pass(clock, statements, Math.ceil((loopsNow() + 1) / 60_000) * 60_000 + 1000 - loopsNow());

    // Mercbot's own 80: the layers' schedule (D-254) looks once a minute for a home due a look and for a calendar or
    // address book due, and the apps' event streams (D-265) sweep for a stream no server holds every 30 seconds: each a
    // claim in its own transaction. JSKIT's realtime fan-out between servers (@jskit-ai/realtime 0.2.183) reads nothing
    // while idle: only its one look a minute on its own listening connection, which this count doesn't see, and its
    // deletes of old events happen when a server publishes. JSKIT's rate-limit clean-up (database-runtime, every 5
    // minutes) doesn't fall in this minute.
    await context.test("sends its database 80 statements over a minute, all of them Mercbot's own", async () => {
      const from = statements.sent.length;
      await pass(clock, statements, 60_000);
      const sent = statements.sent.slice(from);
      const own = sent.filter((sql) => !sql.includes('"realtime_deliveries"'));
      assert.deepEqual([sent.length, own.length], [80, 80], `statements over an idle minute:\n${tally(sent).join("\n")}`);
    });

    await context.test("claims a task queued meanwhile as soon as the notice its writer sends arrives, the clock unmoved", async () => {
      const job = await appJob();
      await knex.raw("select pg_notify('mercbot_notices', ?)", [JSON.stringify({ topic: "apps-jobs", key: "all", event: {} })]);
      for (let looks = 0; looks < 200 && (await knex("app_jobs").where({ id: job.id }).first("status")).status === "queued"; looks += 1) {
        await new Promise((resolve) => setImmediate(resolve));
      }
      const claimed = await knex("app_jobs").where({ id: job.id }).first("status", "run_id", "attempts");
      assert.deepEqual([claimed.status, claimed.attempts], ["running", 1], "claimed: running, its first attempt");
      assert.match(claimed.run_id, /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u, "under a run of its own");
      await settle(statements);
    });

    await context.test("takes over a task whose server's lease ran out, unannounced, at its slow look a minute after its last", async () => {
      const runId = randomUUID();
      const job = await appJob({ status: "running", run_id: runId, attempts: 1, claimed_at: new Date(Date.now() - 300_000).toISOString(), lease_until: knex.raw("now() - interval '1 second'") });
      const runOf = async () => (await knex("app_jobs").where({ id: job.id }).first("run_id")).run_id;
      await pass(clock, statements, 59_000);
      assert.equal(await runOf(), runId, "left to its lapsed lease until the runner's slow look");
      await pass(clock, statements, 1000);
      assert.notEqual(await runOf(), runId, "taken over under a new run");
    });
  } finally {
    await app.close();
    statements.stop();
  }
});
