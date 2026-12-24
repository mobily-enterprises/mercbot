import assert from "node:assert/strict";
import test, { after } from "node:test";
import { createMeter } from "../../packages/account/src/server/meter.js";
import { createMediaGuard } from "../../packages/account/src/server/mediaCheck.js";
import { createComputerRecords } from "../../packages/computer/src/server/computerRecords.js";
import { createComputerStarts } from "../../packages/computer/src/server/computerStarts.js";
import { createComputers, PLACE_HERE } from "../../packages/computer/src/server/computers.js";
import { createMediaChecks } from "../../packages/files/src/server/mediaChecks.js";
import { createNotices } from "../../packages/notices/src/server/notices.js";
import { startChatRecords } from "../support/botRecords.mjs";
import { FREE_RECORDER } from "../support/freeRecorder.mjs";
import { fileStoreIn, tempFolder } from "../support/tempFolder.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";
import { testServerEnv } from "../support/testEnv.mjs";
import { testBot } from "../support/homes.mjs";
import { sealedValuesFor } from "../support/sealedValues.mjs";

// The servers that share bot computers (D-15, computers.js), against the disposable test database: a server registers
// where the others reach it and forgets those not seen for a day, another server's call is signed with the servers'
// secret, and a person's Retry of a start is taken once (D-280). Stand-in desktops replace the real computer manager,
// each saying what it was asked in `asked`, so nothing starts.

const knex = await connectTestDatabase();
after(() => knex.destroy());

// A copy that checks no pictures (Mercbot's own): nothing is queued.
const NO_CHECKS = createMediaChecks({ guard: createMediaGuard(null), mediaChecks: null, systemContext: null, store: null, records: null, notices: null });

/** Stand-in desktops: every computer asleep, each operation asked kept in `asked`; a restart resolves `restarted`. */
function standInDesktops() {
  const asked = [];
  let restarted;
  const restarting = new Promise((resolve) => {
    restarted = resolve;
  });
  const createManager = () => ({
    async wake(computerId) {
      asked.push(`wake ${computerId}`);
      return { computerId, profile: null };
    },
    async sleep(computerId) {
      asked.push(`sleep ${computerId}`);
    },
    async restart(computerId) {
      asked.push(`restart ${computerId}`);
      restarted();
      return { state: "awake", url: "", error: "" };
    },
    status: () => ({ state: "asleep", url: "", error: "" }),
    shutdown: async () => {}
  });
  return { asked, restarted: restarting, createManager };
}

/** A server's computers named `name` (MERCBOT_SERVER_ID), with `env` besides; shut down and forgotten when the test ends. */
async function computersOf(context, name, env = {}) {
  const { records, computer: resources, systemContext } = await startChatRecords(knex, context);
  const notices = createNotices({ knex });
  const desktops = standInDesktops();
  const computers = createComputers({
    resources,
    systemContext,
    directory: records.directory,
    chats: records.chats,
    messages: records.messages,
    env: testServerEnv({ MERCBOT_SERVER_ID: name, ...env }),
    notices,
    files: { store: fileStoreIn(await tempFolder(context, "mb-servers-")), media: NO_CHECKS },
    meter: createMeter({ recorder: FREE_RECORDER }),
    placement: PLACE_HERE,
    createManager: desktops.createManager, sealed: sealedValuesFor(testServerEnv({ MERCBOT_SERVER_ID: name, ...env })) });
  context.after(async () => {
    await computers.shutdown();
    await notices.close();
    await knex("mercbot_servers").where({ id: name }).del();
  });
  return { computers, asked: desktops.asked, restarted: desktops.restarted, resources, systemContext };
}

/** The servers named `ids` that the database still has, in order of their names. */
const serversNamed = async (ids) => (await knex("mercbot_servers").whereIn("id", ids).orderBy("id").select("id")).map((row) => row.id);

test("a server listening on a Unix socket without MERCBOT_SERVER_URL refuses to register, and isn't recorded", async (context) => {
  context.mock.method(console, "warn", () => {});
  const { computers } = await computersOf(context, "socket-without-url");
  await assert.rejects(computers.register("/run/mercbot/mercbot.sock"), {
    message: "A server listening on a Unix socket needs MERCBOT_SERVER_URL, where other servers reach it."
  });
  assert.deepEqual(await serversNamed(["socket-without-url"]), []);
});

test("a server registering forgets the servers not seen for a day, and keeps those seen within it", async (context) => {
  context.mock.method(console, "warn", () => {});
  await knex("mercbot_servers").insert([
    { id: "seen-25h-ago", url: "http://seen-25h-ago.test", seen_at: knex.raw("now() - interval '25 hours'") },
    { id: "seen-23h-ago", url: "http://seen-23h-ago.test", seen_at: knex.raw("now() - interval '23 hours'") }
  ]);
  context.after(() => knex("mercbot_servers").whereIn("id", ["seen-25h-ago", "seen-23h-ago"]).del());
  const { computers } = await computersOf(context, "registering-here");
  await computers.register({ address: "127.0.0.1", port: 4100 });
  assert.deepEqual(await serversNamed(["seen-25h-ago", "seen-23h-ago", "registering-here"]), ["registering-here", "seen-23h-ago"]);
});

test("another server's call signed with a wrong secret of the same length runs nothing: refused as a 403 with its code", async (context) => {
  context.mock.method(console, "warn", () => {});
  const { computers, asked } = await computersOf(context, "internal-secret");
  await computers.register({ address: "127.0.0.1", port: 4101 });
  const secret = (await knex("mercbot_settings").where({ name: "internal_secret" }).first()).value;
  const wrong = `${secret[0] === "a" ? "b" : "a"}${secret.slice(1)}`;
  await assert.rejects(computers.answer({ "x-mercbot-internal": wrong }, { operation: "sleep", computerId: "5" }), {
    statusCode: 403,
    code: "computer_internal_forbidden",
    message: "Not allowed."
  });
  assert.deepEqual(asked, []);
});

test("another server's call with no secret, an empty one, or one shorter or longer than the servers' runs nothing: each a 403", async (context) => {
  context.mock.method(console, "warn", () => {});
  const { computers, asked } = await computersOf(context, "internal-secret-shapes");
  await computers.register({ address: "127.0.0.1", port: 4103 });
  const secret = (await knex("mercbot_settings").where({ name: "internal_secret" }).first()).value;
  const tried = {
    "no header": {},
    "an empty header": { "x-mercbot-internal": "" },
    "one character short": { "x-mercbot-internal": secret.slice(1) },
    "one character long": { "x-mercbot-internal": `${secret}a` },
    "the secret twice, as a list": { "x-mercbot-internal": [secret, secret] }
  };
  for (const [what, headers] of Object.entries(tried)) {
    await assert.rejects(computers.answer(headers, { operation: "sleep", computerId: "5" }), {
      statusCode: 403,
      code: "computer_internal_forbidden",
      message: "Not allowed."
    }, what);
  }
  assert.deepEqual(asked, []);
});

test("a server that hasn't registered, and so has no secret yet, answers no other server's call, even an unsigned one", async (context) => {
  context.mock.method(console, "warn", () => {});
  const { computers, asked } = await computersOf(context, "internal-unregistered");
  for (const headers of [{}, { "x-mercbot-internal": "" }, { "x-mercbot-internal": "null" }, { "x-mercbot-internal": "undefined" }]) {
    await assert.rejects(computers.answer(headers, { operation: "sleep", computerId: "5" }), {
      statusCode: 403,
      code: "computer_internal_forbidden"
    }, JSON.stringify(headers));
  }
  assert.deepEqual(asked, []);
});

test("another server's call for an operation computers don't have runs nothing: refused as a 400 with its code", async (context) => {
  context.mock.method(console, "warn", () => {});
  const { computers, asked } = await computersOf(context, "internal-operation");
  await computers.register({ address: "127.0.0.1", port: 4102 });
  const secret = (await knex("mercbot_settings").where({ name: "internal_secret" }).first()).value;
  for (const operation of ["shutdown", "constructor"]) {
    await assert.rejects(computers.answer({ "x-mercbot-internal": secret }, { operation, computerId: "5" }), {
      statusCode: 400,
      code: "computer_internal_operation_unknown",
      message: "Unknown operation."
    }, operation);
  }
  assert.deepEqual(asked, []);
});

test("a second Retry of the same failed start is refused as a 409 with its code, and starts nothing again", async (context) => {
  context.mock.method(console, "warn", () => {});
  const { computers, asked, restarted, resources, systemContext } = await computersOf(context, "retrying-here");
  await computers.register({ address: "127.0.0.1", port: 4103 });
  const [user] = await knex("users").insert({
    auth_provider: "test", auth_provider_user_sid: "retry-twice", email: "retry-twice@example.com", username: "retrytwice", display_name: "Rae"
  }).returning("id");
  const bot = await testBot(knex, String(user.id), { name: "Starter" });
  context.after(async () => {
    await knex("workspaces").where({ id: bot.workspace_id }).del();
    await knex("users").where({ id: user.id }).del();
  });
  const computerId = String(bot.conversation_id);
  // The computer's start failed on this server, as its live view shows it with its Retry.
  const system = () => ({ context: systemContext("record a failed start in a test") });
  const homeOf = async () => String(bot.workspace_id);
  const starts = createComputerStarts({ resources, system, homeOf, liveServer: createComputerRecords({ resources, system, homeOf }).liveServer });
  const failed = await starts.begin(computerId, { serverId: "retrying-here", cold: true });
  await failed.end(new Error("The bot's browser didn't start."));

  await computers.retry(computerId, failed.id);
  await restarted;
  await assert.rejects(computers.retry(computerId, failed.id), {
    statusCode: 409,
    code: "computer_start_retried",
    message: "This start was already retried, or has ended."
  });
  assert.deepEqual(asked, [`restart ${computerId}`]);
});
