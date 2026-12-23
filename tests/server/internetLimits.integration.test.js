import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { FILES_OWNS } from "../../packages/files/src/server/FilesFeature.js";
import { startGateway } from "../../packages/files/src/server/gateway.js";
import { createInternetUsage, internetLimits } from "../../packages/files/src/server/internetUsage.js";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { moduleClock } from "../support/moduleClock.mjs";
import { ownedHandles } from "../support/ownedHandles.mjs";
import { queriesDuring } from "../support/queryCount.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";

// Bots' commands' internet limits that outlast a command (D-127), on the database every server shares (D-15): a bot's
// new connections a minute and its home's internet a day, taken from the day a share at a time before a gateway lets
// bytes through, and counted by each command's gateway and written a batch at a time. Every gateway here is a real one on this machine, as a command's is; the "public" hosts are stand-ins on this
// machine (the gateway's `standIns`), so nothing reaches the internet. Two gateways on one database are two commands,
// on one server or two. A gateway takes the day 64 MB at a time and writes what it counted every 10 s or once 64 MB
// wait, as on every server: where a test needs that many bytes it counts them on the gateway's meter, as a gateway
// does for each chunk, rather than sending them, and the 10 s pass on the module's own clock (moduleClock).

const MB = 1024 ** 2;
const KB = 1024;
// Every test's clock stands at one moment, 10 s into a minute and 14 hours before midnight UTC, so its day is the same
// from its start to its end whenever it runs; a test moves it on itself.
const AT = Date.parse("2026-03-14T10:00:10Z");
const DAY = "2026-03-14";

/**
 * Two homes of their own, the first with two bots and the second with one, so each test's figures are its own; and
 * `cleanup`, where the test's stand-ins and gateways go, so they close (and write what they counted) before the
 * database connection does.
 */
async function setup(context) {
  const cleanup = cleanupStack(context);
  const knex = await connectTestDatabase();
  const stamp = `${Date.now()}${Math.floor(Math.random() * 1000)}`;
  const userId = String((await knex("users").orderBy("id").first()).id);
  const homes = await knex("workspaces").insert([
    { slug: `net-a-${stamp}`, name: `Net A ${stamp}`, owner_user_id: userId, is_personal: false },
    { slug: `net-b-${stamp}`, name: `Net B ${stamp}`, owner_user_id: userId, is_personal: false }
  ]).returning("id");
  const [home, other] = homes.map((row) => String(row.id));
  const bots = await knex("bots").insert([
    { made_by: userId, workspace_id: home, name: "Fetcher", color: "#1E86FC" },
    { made_by: userId, workspace_id: home, name: "Getter", color: "#1E86FC" },
    { made_by: userId, workspace_id: other, name: "Elsewhere", color: "#1E86FC" }
  ]).returning("id");
  const [bot, second, away] = bots.map((row) => String(row.id));
  const { features } = await ownedHandles(knex, context, { "mercbot.files": FILES_OWNS });
  const { resources, systemContext } = features["mercbot.files"];
  cleanup.after(async () => {
    await knex("workspaces").whereIn("id", [home, other]).del();
    await knex.destroy();
  });
  /** The home's internet records, with these limits and clock: what a server's files feature makes. */
  const usage = ({ limits = {}, now = () => new Date(AT), internetDays = resources.internetDays } = {}) => createInternetUsage({
    internetDays,
    internetMinutes: resources.internetMinutes,
    systemContext,
    limits: { ...internetLimits({}), ...limits },
    now
  });
  const dayRow = async (homeId) => knex("internet_days").where({ workspace_id: homeId, day: DAY }).first();
  const inHome = (homeId) => ({ context: systemContext("the internet limits tests' own reads").forWorkspace(homeId) });
  return { cleanup, knex, home, other, bot, second, away, usage, dayRow, inHome, internetDays: resources.internetDays };
}

/** A stand-in that sends `bytes` to whoever connects, in 16 KB pieces, as fast as it can, then ends. */
async function sender(cleanup, bytes) {
  const server = net.createServer((socket) => {
    socket.on("error", () => {});
    let left = bytes;
    const piece = Buffer.alloc(16 * KB, 7);
    const more = () => {
      while (left > 0 && !socket.destroyed) {
        left -= piece.length;
        const wrote = socket.write(left >= 0 ? piece : piece.subarray(0, piece.length + left));
        if (!wrote) return socket.once("drain", more);
      }
      socket.end();
    };
    more();
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  cleanup.after(() => new Promise((resolve) => server.close(resolve)));
  return server.address().port;
}

/** A command's gateway with its meter, on a socket of the test's own, reaching the stand-in as files.example.test. */
async function commandGateway(cleanup, port, meter) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "mb-net-"));
  const socketPath = path.join(dir, "gateway.sock");
  const gateway = await startGateway({
    socketPath,
    standIns: new Map([["files.example.test:443", { address: "127.0.0.1", port }]]),
    limits: { commandIn: 64 * MB, commandOut: 64 * MB },
    meter
  });
  let closed = false;
  const close = async () => {
    if (closed) return;
    closed = true;
    await gateway.close();
    await rm(dir, { recursive: true, force: true });
  };
  cleanup.after(close);
  return { gateway, socketPath, close };
}

/** CONNECTs through the gateway and reads to the end: { status, bytes, text }. */
const fetchThrough = (socketPath) => new Promise((resolve) => {
  const socket = net.connect(socketPath);
  let answer = Buffer.alloc(0);
  socket.on("data", (chunk) => (answer = Buffer.concat([answer, chunk])));
  socket.on("error", () => {});
  socket.on("close", () => {
    const end = answer.indexOf("\r\n\r\n");
    const head = answer.subarray(0, Math.max(0, end)).toString("latin1");
    resolve({ status: Number(/^HTTP\/1\.1 (\d+)/u.exec(head)?.[1] || 0), bytes: end < 0 ? 0 : answer.length - end - 4, text: answer.toString("latin1") });
  });
  socket.write("CONNECT files.example.test:443 HTTP/1.1\r\n\r\n");
});

// A chunk as a gateway counts it, one socket read.
const CHUNK = 64 * KB;

/**
 * A command's download of `bytes` on its gateway's meter, a connection and then a chunk at a time, each counted before
 * it passes as the gateway counts what it receives: how much passed, and why the home's day ended it (null when it
 * didn't).
 */
async function download(meter, bytes) {
  assert.equal(await meter.connection(), null);
  let passed = 0;
  while (passed < bytes) {
    const verdict = await meter.add(CHUNK, 0);
    if (verdict) return { passed: passed + verdict.passes, ended: verdict.ended };
    passed += CHUNK;
  }
  return { passed, ended: null };
}

/** The clock stopped at AT, so a test's connections all fall in that minute; `tick` moves it on. */
function stoppedClock() {
  let at = AT;
  return { now: () => new Date(at), tick: (ms) => (at += ms) };
}

test("a bot's connections past its minute's are refused with \"slow down\", on every gateway of the bot, until the next minute", async (context) => {
  const { cleanup, bot, second, home, usage } = await setup(context);
  const port = await sender(cleanup, 10);
  const clock = stoppedClock();
  const records = usage({ limits: { perMinute: 5 }, now: clock.now });
  // Two commands of the bot at once, which may be on two servers, and one of another bot of the home.
  const first = await commandGateway(cleanup, port, records.forGateway({ workspaceId: home, botId: bot }));
  const again = await commandGateway(cleanup, port, usage({ limits: { perMinute: 5 }, now: clock.now }).forGateway({ workspaceId: home, botId: bot }));
  const other = await commandGateway(cleanup, port, records.forGateway({ workspaceId: home, botId: second }));
  const statuses = [];
  for (const gateway of [first, first, first, again, again]) statuses.push((await fetchThrough(gateway.socketPath)).status);
  assert.deepEqual(statuses, [200, 200, 200, 200, 200]);
  const refused = await fetchThrough(again.socketPath);
  assert.equal(refused.status, 429);
  assert.match(refused.text, /\r\n\r\nMercbot's gateway refused a connection: slow down\. This bot opened 5 new internet connections this minute, the most a bot may; try again in 50 s\.$/u);
  assert.equal((await fetchThrough(first.socketPath)).status, 429, "the bot's other command too");
  assert.equal((await fetchThrough(other.socketPath)).status, 200, "another bot of the home has its own minute");
  assert.deepEqual(first.gateway.notes(), [
    "Mercbot's gateway refused a connection: slow down. This bot opened 5 new internet connections this minute, the most a bot may; try again in 50 s."
  ]);
  // The next minute, the bot connects again.
  clock.tick(60000);
  assert.equal((await fetchThrough(first.socketPath)).status, 200);
});

test("connections a command took but didn't use go back to its bot's minute when it ends", async (context) => {
  const { cleanup, bot, home, usage, knex } = await setup(context);
  const port = await sender(cleanup, 10);
  const clock = stoppedClock();
  const records = usage({ limits: { perMinute: 20 }, now: clock.now });
  // Seven connections take 1, 2 and 4 of the bot's minute; then 8 more are taken for the eighth, and 7 go back.
  const busy = await commandGateway(cleanup, port, records.forGateway({ workspaceId: home, botId: bot }));
  for (let count = 0; count < 8; count += 1) assert.equal((await fetchThrough(busy.socketPath)).status, 200);
  assert.equal(Number((await knex("internet_minutes").where({ bot_id: bot }).first()).connections), 15);
  await busy.close();
  assert.equal(Number((await knex("internet_minutes").where({ bot_id: bot }).first()).connections), 8, "only what it used counts");
  // So twelve more this minute, not five.
  const next = await commandGateway(cleanup, port, records.forGateway({ workspaceId: home, botId: bot }));
  const statuses = [];
  for (let count = 0; count < 13; count += 1) statuses.push((await fetchThrough(next.socketPath)).status);
  assert.deepEqual(statuses, [...Array(12).fill(200), 429]);
});

test("two commands of a home share its day: past it, their connections end and new ones are refused until midnight UTC", async (context) => {
  const { cleanup, home, other, bot, second, away, usage, dayRow } = await setup(context);
  const port = await sender(cleanup, 700 * KB);
  // A day of 1 MB, each gateway with internet records of its own, as on two servers, taking the day 64 MB at a time: the
  // share is cut to what the day has left.
  const limits = { homeDay: MB };
  const one = await commandGateway(cleanup, port, usage({ limits }).forGateway({ workspaceId: home, botId: bot }));
  const two = await commandGateway(cleanup, port, usage({ limits }).forGateway({ workspaceId: home, botId: second }));
  const elsewhere = await commandGateway(cleanup, port, usage({ limits }).forGateway({ workspaceId: other, botId: away }));
  const read = await fetchThrough(one.socketPath);
  assert.equal(read.bytes, 700 * KB, "the first command's whole download, within the day");
  await one.close();
  assert.equal(Number((await dayRow(home)).bytes_in), 700 * KB, "written as the command ended");
  // The second command has what the first left of the day, 324 KB, and its download ends there.
  const cut = await fetchThrough(two.socketPath);
  assert.equal(cut.status, 200);
  assert.equal(cut.bytes, 324 * KB);
  const refused = await fetchThrough(two.socketPath);
  assert.equal(refused.status, 403);
  const ended = "Mercbot's gateway ended this command's internet connections: this home's commands have used 1 MB of internet today, the most a home's commands may use in a day. It starts again at midnight UTC, in 14 h.";
  assert.ok(refused.text.endsWith(`\r\n\r\n${ended}`), refused.text);
  assert.deepEqual(two.gateway.notes(), [ended]);
  await two.close();
  const day = await dayRow(home);
  assert.deepEqual([Number(day.bytes_in), Number(day.bytes_out)], [MB, 0], "the home used its day, and not a byte more");
  // A new command of the home is refused before it connects; the other home's day is its own.
  const later = await commandGateway(cleanup, port, usage({ limits }).forGateway({ workspaceId: home, botId: bot }));
  const after = await fetchThrough(later.socketPath);
  assert.equal(after.status, 403);
  assert.ok(after.text.endsWith("\r\n\r\nMercbot's gateway refused a connection: this home's commands have used 1 MB of internet today, the most a home's commands may use in a day. It starts again at midnight UTC, in 14 h."), after.text);
  assert.equal((await fetchThrough(elsewhere.socketPath)).bytes, 700 * KB);
});

test("two commands at once use exactly the home's day between them, however late their counts are written", async (context) => {
  const { home, bot, second, usage, dayRow, internetDays } = await setup(context);
  // A busy machine's database at its slowest: what the gateways received and sent isn't written until both downloads
  // have ended, so neither learns from those writes what the other used.
  let release = () => {};
  const released = new Promise((resolve) => (release = resolve));
  const counts = (fields) => "bytesIn" in fields || "bytesOut" in fields;
  const late = (write, fieldsOf) => async (...args) => {
    if (counts(fieldsOf(args))) await released;
    return write(...args);
  };
  const lateDays = {
    ...internetDays,
    patchWhere: late(internetDays.patchWhere, ([, patch]) => patch),
    createMany: late(internetDays.createMany, ([rows]) => rows[0])
  };
  // The module's own writes every 10 s don't come: its clock stays where it is.
  moduleClock(context, "internetUsage.js");
  // A day of two shares and a half; each command downloads two shares' worth. Neither alone passes the day; together
  // they would.
  const limits = { homeDay: 160 * MB };
  const one = usage({ limits, internetDays: lateDays }).forGateway({ workspaceId: home, botId: bot });
  const two = usage({ limits, internetDays: lateDays }).forGateway({ workspaceId: home, botId: second });
  const downloads = await Promise.all([download(one, 128 * MB), download(two, 128 * MB)]);
  release();
  await Promise.all([one.close(), two.close()]);
  // Each took a share, then the first to need another got the half share the day had left and the other none.
  const ended = "Mercbot's gateway ended this command's internet connections: this home's commands have used 160 MB of internet today, the most a home's commands may use in a day. It starts again at midnight UTC, in 14 h.";
  assert.deepEqual(downloads.sort((a, b) => a.passed - b.passed), [{ passed: 64 * MB, ended }, { passed: 96 * MB, ended }]);
  const day = await dayRow(home);
  assert.deepEqual([Number(day.bytes_in), Number(day.bytes_out), Number(day.bytes_taken)], [160 * MB, 0, 160 * MB],
    "the day counts what they received, and what was taken past it went back");
});

test("a gateway writes its home's day twice however many connections it opens: its share as it starts and its count as it ends", async (context) => {
  const { cleanup, knex, home, other, bot, away, usage, dayRow } = await setup(context);
  const port = await sender(cleanup, 1 * KB);
  // Its writes while bytes move (every 10 s, or each 64 MB) are left out: these commands move far less than 64 MB and
  // the module's clock doesn't move, so what they write is what they write as they end.
  moduleClock(context, "internetUsage.js");
  const clock = stoppedClock();
  const records = usage({ limits: { perMinute: 1000 }, now: clock.now });
  // Every statement on the table but a plain read (a SELECT ... FOR UPDATE before an UPDATE is one).
  const DAY_WRITES = /^(?!\s*select\b)[^]*\binternet_days\b/iu;
  const MINUTE_WRITES = /^(?!\s*select\b)[^]*\binternet_minutes\b/iu;
  /** A command of `connections` downloads, ended: the statements that wrote its home's day and its bot's minute. */
  async function command(homeId, botId, connections) {
    const gateway = await commandGateway(cleanup, port, records.forGateway({ workspaceId: homeId, botId }));
    let minuteWrites = 0;
    const dayWrites = await queriesDuring(knex, async () => {
      minuteWrites = await queriesDuring(knex, async () => {
        for (let count = 0; count < connections; count += 1) assert.equal((await fetchThrough(gateway.socketPath)).bytes, KB);
        await gateway.close();
      }, { matching: MINUTE_WRITES });
    }, { matching: DAY_WRITES });
    return { dayWrites, minuteWrites };
  }
  // A day's first command makes its row as it takes its share: the change finds none to change, and writes nothing,
  // then the INSERT.
  const firsts = [await command(other, away, 1), await command(home, bot, 1)];
  const one = await command(home, bot, 1);
  const forty = await command(home, bot, 40);
  assert.equal(one.dayWrites, 2, "a command of one connection: its share as it starts, its count as it ends");
  assert.equal(forty.dayWrites, 2, "a command of forty: the same two writes");
  assert.deepEqual(firsts.map((first) => first.dayWrites), [2, 2], "a day's first command: the INSERT, and its count");
  const row = await dayRow(home);
  assert.equal(Number(row.bytes_in), 42 * KB);
  assert.equal(Number(row.connections), 42);
  // The bot's minute is taken a few at a time (1, 2, 4, 8, then 16), and what's left goes back once: never once a
  // connection.
  assert.equal(one.minuteWrites, 1);
  assert.equal(forty.minuteWrites, 7, "forty connections took the bot's minute in 1, 2, 4, 8, 16 and 16, and gave back the rest once");
  context.diagnostic(`internet writes: a day's first command ${firsts.map((first) => first.dayWrites).join(" and ")} day write(s); ` +
    `one connection ${one.dayWrites} day writes and ${one.minuteWrites} minute write; ` +
    `forty connections ${forty.dayWrites} day writes and ${forty.minuteWrites} minute writes`);
});

/**
 * The home's day as a server's files feature has it, with every write of what a gateway counted (received, sent,
 * connections) kept as it starts in `counted`, a promise of its end: the moment a write is asked for, and when it has
 * landed.
 */
function countedDays(internetDays) {
  const counted = [];
  const kept = (write, fieldsOf) => (...args) => {
    const written = write(...args);
    const fields = fieldsOf(args);
    if ("bytesIn" in fields || "connections" in fields) counted.push(written);
    return written;
  };
  return {
    counted,
    internetDays: {
      ...internetDays,
      patchWhere: kept(internetDays.patchWhere, ([, patch]) => patch),
      createMany: kept(internetDays.createMany, ([rows]) => rows[0])
    }
  };
}

test("what a gateway lets through is written 10 s after it began, not before", async (context) => {
  const { home, bot, usage, dayRow, internetDays } = await setup(context);
  const clock = moduleClock(context, "internetUsage.js");
  const { counted, internetDays: days } = countedDays(internetDays);
  const meter = usage({ internetDays: days }).forGateway({ workspaceId: home, botId: bot });
  assert.equal(await meter.connection(), null);
  assert.equal(meter.add(MB, 0), null, "within the share it took");
  await clock.advance(10_000 - 1);
  assert.equal(counted.length, 0, "nothing written before the 10 s");
  await clock.advance(1);
  assert.equal(counted.length, 1, "written as the 10 s end");
  await Promise.all(counted);
  const day = await dayRow(home);
  assert.deepEqual([Number(day.bytes_in), Number(day.bytes_out), Number(day.connections)], [MB, 0, 1]);
  await meter.close();
});

test("64 MB waiting is written at once, without waiting for the 10 s", async (context) => {
  const { home, bot, usage, dayRow, internetDays } = await setup(context);
  const clock = moduleClock(context, "internetUsage.js");
  const { counted, internetDays: days } = countedDays(internetDays);
  const meter = usage({ internetDays: days }).forGateway({ workspaceId: home, botId: bot });
  assert.equal(await meter.connection(), null);
  assert.equal(meter.add(64 * MB - 1, 0), null);
  assert.equal(counted.length, 0, "a byte short of 64 MB waits");
  assert.equal(meter.add(1, 0), null);
  assert.equal(counted.length, 1, "64 MB is written as it gathers");
  assert.equal(clock.now(), 0, "and the module's clock never moved");
  await Promise.all(counted);
  const day = await dayRow(home);
  assert.deepEqual([Number(day.bytes_in), Number(day.bytes_out), Number(day.connections), Number(day.bytes_taken)],
    [64 * MB, 0, 1, 64 * MB], "what it counted, and the one share of 64 MB it took");
  await meter.close();
});

/** The home's days in internet_days: today's, one 16 days old and one 14 days old. */
async function homeDays(knex, home) {
  const days = { today: DAY, old: "2026-02-27", recent: "2026-03-01" };
  await knex("internet_days").insert([
    { workspace_id: home, day: days.today, bytes_in: 3 * MB, bytes_out: MB, connections: 12 },
    { workspace_id: home, day: days.old, bytes_in: 1, bytes_out: 0, connections: 1 },
    { workspace_id: home, day: days.recent, bytes_in: 1, bytes_out: 0, connections: 1 }
  ]);
  return days;
}

test("Settings → Spending reads the home's figures for today and its limits", async (context) => {
  const { knex, home, usage, inHome } = await setup(context);
  const records = usage({ limits: { homeDay: 5 * MB } });
  await homeDays(knex, home);
  assert.deepEqual(await records.today(inHome(home), home), {
    day: DAY, received: 3 * MB, sent: MB, connections: 12, homeDay: 5 * MB, commandIn: 2048 * MB, commandOut: 200 * MB, perMinute: 120,
    startsAgainAt: "2026-03-15T00:00:00.000Z"
  });
});

test("days older than two weeks go, and the others stay", async (context) => {
  const { knex, home, usage } = await setup(context);
  const { today, recent } = await homeDays(knex, home);
  await usage().removeOld();
  const kept = await knex("internet_days").where({ workspace_id: home }).orderBy("day").select(knex.raw("day::text AS day"));
  assert.deepEqual(kept.map((row) => row.day), [recent, today]);
});
