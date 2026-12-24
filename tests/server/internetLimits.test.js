import assert from "node:assert/strict";
import test from "node:test";
import { __testables as shellTestables } from "../../packages/files/src/server/shell.js";
import { __testables, INTERNET_ENV, createInternetUsage, dayMessage, internetLimits, minuteMessage } from "../../packages/files/src/server/internetUsage.js";

const { untilText } = __testables;
const MB = 1024 ** 2;

// Bots' commands' internet limits (D-127): set by Env names, each with a default when it's unset.
test("the limits' defaults apply when their Env names are unset: 2 GB in and 200 MB out a command, 120 connections a minute a bot, 20 GB a day a home", () => {
  assert.deepEqual(Object.keys(INTERNET_ENV), [
    "MERCBOT_INTERNET_COMMAND_IN_MB", "MERCBOT_INTERNET_COMMAND_OUT_MB", "MERCBOT_INTERNET_CONNECTIONS_PER_MINUTE", "MERCBOT_INTERNET_HOME_DAY_MB"
  ]);
  const limits = { commandIn: 2048 * MB, commandOut: 200 * MB, perMinute: 120, homeDay: 20480 * MB };
  assert.deepEqual({ ...internetLimits({}) }, limits);
  assert.deepEqual({ ...internetLimits({ MERCBOT_INTERNET_COMMAND_IN_MB: "", MERCBOT_INTERNET_HOME_DAY_MB: "  " }) }, limits);
  assert.deepEqual({ ...shellTestables.LIMITS.internet }, limits, "the command line's own limits, without a server's env");
});

test("each Env name sets its limit, in MB or connections a minute; one that isn't a positive number keeps its default and says so", (context) => {
  assert.deepEqual({ ...internetLimits({
    MERCBOT_INTERNET_COMMAND_IN_MB: "100", MERCBOT_INTERNET_COMMAND_OUT_MB: "0.5", MERCBOT_INTERNET_CONNECTIONS_PER_MINUTE: "30",
    MERCBOT_INTERNET_HOME_DAY_MB: "1024"
  }) }, { commandIn: 100 * MB, commandOut: 0.5 * MB, perMinute: 30, homeDay: 1024 * MB });
  const said = [];
  context.mock.method(console, "warn", (line) => said.push(line));
  assert.equal(internetLimits({ MERCBOT_INTERNET_CONNECTIONS_PER_MINUTE: "lots" }).perMinute, 120);
  assert.equal(internetLimits({ MERCBOT_INTERNET_HOME_DAY_MB: "0" }).homeDay, 20480 * MB);
  assert.equal(internetLimits({ MERCBOT_INTERNET_COMMAND_OUT_MB: "-5" }).commandOut, 200 * MB);
  assert.deepEqual(said, [
    'MERCBOT_INTERNET_CONNECTIONS_PER_MINUTE is "lots", which isn\'t a positive number, so its default, 120, applies.',
    'MERCBOT_INTERNET_HOME_DAY_MB is "0", which isn\'t a positive number, so its default, 20480, applies.',
    'MERCBOT_INTERNET_COMMAND_OUT_MB is "-5", which isn\'t a positive number, so its default, 200, applies.'
  ]);
});

test("a bot told its home's day is spent hears when it starts again; one that opened too many connections, when to try again", () => {
  const at = new Date("2026-11-23T20:54:30.000Z");
  assert.equal(dayMessage(20480 * MB, at, "refused"),
    "Mercbot's gateway refused a connection: this home's commands have used 20 GB of internet today, the most a home's " +
    "commands may use in a day. It starts again at midnight UTC, in 3 h 6 min.");
  assert.equal(dayMessage(20480 * MB, at, "ended"),
    "Mercbot's gateway ended this command's internet connections: this home's commands have used 20 GB of internet today, " +
    "the most a home's commands may use in a day. It starts again at midnight UTC, in 3 h 6 min.");
  assert.equal(minuteMessage(120, at),
    "Mercbot's gateway refused a connection: slow down. This bot opened 120 new internet connections this minute, the most a bot may; try again in 30 s.");
  assert.equal(untilText(45 * 1000), "less than a minute");
  assert.equal(untilText(12 * 60 * 1000), "12 min");
  assert.equal(untilText(3 * 3600 * 1000), "3 h");
  assert.equal(untilText(3 * 3600 * 1000 + 5 * 60 * 1000 + 1), "3 h 6 min");
});

test("a gateway whose day writes keep failing tries again after a pause, 10 s and twice as long each time up to 5 min, not at once", async (context) => {
  context.mock.timers.enable({ apis: ["setTimeout"] });
  context.mock.method(console, "warn", () => {});
  // The home's day on a database that refuses every write, a turn of the event loop after it's asked, as a real one
  // answers; once `down` is false it takes them.
  let down = true;
  const attempts = [];
  const written = [];
  let at = 0;
  const answer = (value) => new Promise((resolve, reject) => setImmediate(() => (down ? reject(new Error("the database is down")) : resolve(value))));
  const internetDays = {
    raw: (sql, [, amount]) => amount,
    column: (field) => field,
    patchWhere: (where, added) => {
      // Taking a share of the day, which this database grants: not a write of what was used.
      if ("takenBelow" in where) return Promise.resolve([{ bytesTaken: added.bytesTaken }]);
      attempts.push(at);
      if (!down) written.push(added);
      return answer([{ bytesIn: 0, bytesOut: 0, ...added }]);
    },
    createMany: () => answer(0)
  };
  const usage = createInternetUsage({
    internetDays,
    internetMinutes: {},
    systemContext: () => ({ forWorkspace: () => ({}) }),
    limits: internetLimits({})
  });
  const gateway = usage.forGateway({ workspaceId: "7" });
  const settled = async () => {
    for (let turn = 0; turn < 3; turn += 1) await new Promise((resolve) => setImmediate(resolve));
  };
  /** Moves the clock on a second at a time, a megabyte arriving each second when `arriving`. */
  const runFor = async (seconds, { arriving = false } = {}) => {
    for (let second = 0; second < seconds; second += 1) {
      await settled();
      if (arriving) gateway.add(MB, 0);
      at += 1;
      context.mock.timers.tick(1000);
    }
    await settled();
  };
  // 64 MB waiting is written at once; while the writes fail, more arriving doesn't ask again before the pause ends.
  gateway.add(__testables.FLUSH_BYTES, 0);
  await runFor(600, { arriving: true });
  assert.deepEqual(attempts, [0, 10, 30, 70, 150, 310], "ten minutes of failing: a write at once, then 10, 20, 40, 80 and 160 s later");
  // Paused 5 min at most: the next try is 300 s after the last, and it writes everything that waited.
  down = false;
  await runFor(310);
  assert.deepEqual(attempts.slice(6), [610]);
  assert.deepEqual(written, [{ bytesIn: __testables.FLUSH_BYTES + 600 * MB, bytesOut: 0, connections: 0 }]);
});

// D-127: a share the database can't give is the gateway's own, so as it closes nothing of it goes back to the day.
test("a gateway whose share of the day couldn't be taken gives none of it back as it closes", async (context) => {
  context.mock.method(console, "warn", () => {});
  const written = [];
  const internetDays = {
    raw: (_sql, [, amount]) => amount,
    column: (field) => field,
    patchWhere: async (where, added) => {
      if ("takenBelow" in where) throw new Error("the database is down");
      written.push(added);
      return 1;
    },
    createMany: async () => {
      throw new Error("the database is down");
    }
  };
  const usage = createInternetUsage({ internetDays, internetMinutes: {}, systemContext: () => ({ forWorkspace: () => ({}) }), limits: internetLimits({}) });
  const gateway = usage.forGateway({ workspaceId: "7" });

  assert.equal(await gateway.connection(), null, "the connection goes on");
  assert.equal(await gateway.add(MB, 0), null, "its bytes pass");
  await gateway.close();
  assert.deepEqual(written, [{ bytesIn: MB, bytesOut: 0, connections: 1 }]);
});

// D-127 (amended 2026-12-23): while the database can't give a share, a gateway lets through one share of its own at
// most, then refuses new connections and ends its open ones, saying Mercbot can't count the home's internet.
test("a gateway the database can't give a share lets through one share of its own, then refuses, saying Mercbot can't count the home's internet", async (context) => {
  context.mock.method(console, "warn", () => {});
  const internetDays = {
    raw: (_sql, [, amount]) => amount,
    column: (field) => field,
    patchWhere: async () => {
      throw new Error("the database is down");
    },
    createMany: async () => {
      throw new Error("the database is down");
    }
  };
  const usage = createInternetUsage({ internetDays, internetMinutes: {}, systemContext: () => ({ forWorkspace: () => ({}) }), limits: internetLimits({}) });
  const gateway = usage.forGateway({ workspaceId: "7" });

  assert.equal(await gateway.connection(), null, "the first connection goes on, on the gateway's own share");
  assert.equal(await gateway.add(__testables.SHARE_BYTES - 1, 0), null, "the share's bytes pass");
  assert.deepEqual(await gateway.add(2, 0), {
    passes: 1,
    ended: "Mercbot's gateway ended this command's internet connections: Mercbot can't count this home's internet right now. Try again in a few minutes.",
    key: "uncounted"
  }, "past its own share, what's left of it passes and the connections end");
  assert.deepEqual(await gateway.connection(), {
    status: "503 Service Unavailable",
    key: "uncounted",
    message: "Mercbot's gateway refused a connection: Mercbot can't count this home's internet right now. Try again in a few minutes."
  });
  await gateway.close();
});
