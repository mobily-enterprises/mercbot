import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test, { after } from "node:test";
import { createMeter } from "../../packages/account/src/server/meter.js";
import { createComputerRecords } from "../../packages/computer/src/server/computerRecords.js";
import { createComputers, PLACE_HERE } from "../../packages/computer/src/server/computers.js";
import { registerRoutes } from "../../packages/computer/src/server/registerRoutes.js";
import { createFileStore } from "../../packages/files/src/server/fileStore.js";
import { memberOptions, startChatRecords } from "../support/botRecords.mjs";
import { FREE_RECORDER } from "../support/freeRecorder.mjs";
import { queriesDuring, statementsDuring } from "../support/queryCount.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";
import { testServerEnv } from "../support/testEnv.mjs";

// What the computers' lists and sweeps cost (D-197): which chats have a computer, the live servers a placement chooses
// from, the hourly sweep of gone chats' folders and Settings → Reset each cost the same statements at a few chats,
// servers or folders as at a realistic number of them; what grows is named, and is the work itself.
assert.ok(process.env.TEST_DB_NAME?.trim(), "TEST_DB_NAME must identify a disposable test database.");
assert.equal(process.env.DB_NAME, process.env.TEST_DB_NAME, "DB_NAME must match the dedicated TEST_DB_NAME.");

const knex = await connectTestDatabase();
after(() => knex.destroy());

// What resetting one computer no live server holds costs: it's placed here (its row claimed), reset, and its saved
// browser forgotten.
const PER_COMPUTER = 11;

// A server's own heartbeat, every 15 s, is no request's work.
const NOT_THE_HEARTBEAT = /^(?!(update|insert into) "mercbot_servers")/u;

/** Desktops that only sleep and reset, in memory, logging each reset. */
function resettingDesktops(log) {
  return ({ changed }) => {
    const status = () => ({ state: "asleep", url: "", error: "" });
    return {
      async reset(computerId) {
        log.push(String(computerId));
        await changed(computerId, status());
      },
      async sleep(computerId) {
        await changed(computerId, status());
      },
      status,
      hold: () => {},
      screen: () => null,
      shutdown: async () => {}
    };
  };
}

/** One server's computers, its routes and its records, on a files folder of its own. */
async function startComputers(context, { register = false } = {}) {
  const { records, computer: resources, systemContext } = await startChatRecords(knex, context);
  const log = [];
  const volume = await mkdtemp(path.join(os.tmpdir(), "mercbot-computer-counts-"));
  context.after(() => rm(volume, { recursive: true, force: true }));
  const store = createFileStore({ root: "", fallback: volume, ownStorage: async () => null, settle: async () => {}, explain: async () => {} });
  const files = { store, media: { on: false }, shell: { available: () => false } };
  const notices = { publish: async () => {}, publishEach: async () => {}, subscribe: () => () => {} };
  const computers = createComputers({
    resources,
    systemContext,
    directory: records.directory,
    chats: records.chats,
    messages: records.messages,
    env: { ...testServerEnv(), MERCBOT_SERVER_ID: `computer-counts-${randomBytes(4).toString("hex")}` },
    notices,
    files,
    meter: createMeter({ recorder: FREE_RECORDER }),
    placement: PLACE_HERE,
    createManager: resettingDesktops(log)
  });
  if (register) await computers.register({ address: "127.0.0.1", port: 9 });
  context.after(() => computers.shutdown());
  const routes = new Map();
  const http = { router: { register: (method, route, _options, handler) => routes.set(`${method} ${route}`, handler) } };
  registerRoutes(http, { computer: computers, files, records, streams: new Set(), meter: { pausedMessage: async () => null } });
  const computerRecords = createComputerRecords({
    resources,
    system: () => ({ context: systemContext("read the computers' servers in the query-count tests") }),
    homeOf: async () => null
  });
  return { computers, computerRecords, routes, log, store, volume };
}

/** A home of its owner's with a bot and `count` chats only that person is in, the first `withComputer` of them with a computer that ran. */
async function homeOfChats(context, userId, count, withComputer = 0) {
  const [row] = await knex("workspaces").insert({ slug: `counts-${randomBytes(5).toString("hex")}`, name: "Counts", owner_user_id: userId, is_personal: false }).returning("id");
  const homeId = String(row.id);
  context.after(() => knex("workspaces").where({ id: homeId }).del());
  await knex("workspace_memberships").insert({ workspace_id: homeId, user_id: userId, role_sid: "owner", status: "active" });
  const bot = String((await knex("bots").insert({ workspace_id: homeId, made_by: userId, name: "Chef", color: "#1E86FC" }).returning("id"))[0].id);
  const chats = (await knex("conversations")
    .insert(Array.from({ length: count }, (_, index) => ({ workspace_id: homeId, kind: "public", title: `Notes ${index}`, made_by: userId })))
    .returning("id")).map((chat) => String(chat.id));
  await knex("chat_people").insert(chats.map((id) => ({ workspace_id: homeId, conversation_id: id, user_id: userId })));
  await knex("chat_bots").insert(chats.map((id) => ({ workspace_id: homeId, conversation_id: id, bot_id: bot, position: 0 })));
  if (withComputer) {
    await knex("chat_computers").insert(chats.slice(0, withComputer).map((id) => ({ conversation_id: id, workspace_id: homeId, server_id: "gone", state: "asleep" })));
  }
  return { homeId, chats };
}

test("which chats have a computer is two statements for 3 chats as for 200", async (context) => {
  const { computers } = await startComputers(context);
  const [anna] = (await knex("users").orderBy("id").limit(1).pluck("id")).map(String);
  const { homeId, chats } = await homeOfChats(context, anna, 200, 2);
  await knex("chat_browser_state").insert({ conversation_id: chats[150], workspace_id: homeId });
  let found = null;
  const few = await queriesDuring(knex, async () => {
    found = await computers.existing(chats.slice(0, 3));
  });
  assert.deepEqual([...found].sort(), chats.slice(0, 2).sort());
  const many = await queriesDuring(knex, async () => {
    found = await computers.existing(chats);
  });
  assert.deepEqual([...found].sort(), [chats[0], chats[1], chats[150]].sort());
  assert.deepEqual([few, many], [2, 2]);
});

test("the live servers a placement chooses from, with their awake computers, are two statements for 2 servers as for 40", async (context) => {
  const { computerRecords } = await startComputers(context);
  const [anna] = (await knex("users").orderBy("id").limit(1).pluck("id")).map(String);
  const { homeId, chats } = await homeOfChats(context, anna, 80);
  const tag = randomBytes(4).toString("hex");
  const addServers = async (from, to) => {
    const ids = Array.from({ length: to - from }, (_, index) => `counts-${tag}-${from + index}`);
    await knex("mercbot_servers").insert(ids.map((id) => ({ id, url: `http://${id}.test`, seen_at: knex.fn.now() })));
    // Two awake computers on each.
    await knex("chat_computers").insert(ids.flatMap((id, index) => [0, 1].map((one) => ({
      conversation_id: chats[2 * (from + index) + one], workspace_id: homeId, server_id: id, state: "awake"
    }))));
    return ids;
  };
  context.after(() => knex("mercbot_servers").where("id", "like", `counts-${tag}-%`).del());
  await addServers(0, 2);
  let live = null;
  const few = await queriesDuring(knex, async () => {
    live = await computerRecords.liveServers();
  });
  assert.deepEqual(live.filter((server) => server.id.startsWith(`counts-${tag}`)).map((server) => server.awake), [2, 2]);
  await addServers(2, 40);
  const many = await queriesDuring(knex, async () => {
    live = await computerRecords.liveServers();
  });
  assert.equal(live.filter((server) => server.id.startsWith(`counts-${tag}`) && server.awake === 2).length, 40);
  assert.deepEqual([few, many], [2, 2]);
});

// Every server beats every 15 s whatever its work (D-15), so a beat is one write of its row: a transaction of 3 statements
// (JSKIT writes in one), not a read of the row, a lock and a write (5). The first beat of a server not yet listed lists it.
test("a server's heartbeat marks it seen at its address, by the database's clock, with one update of its row", async (context) => {
  const { computerRecords } = await startComputers(context);
  const id = `beat-${randomBytes(4).toString("hex")}`;
  context.after(() => knex("mercbot_servers").where({ id }).del());
  const first = await queriesDuring(knex, () => computerRecords.seen(id, "http://10.0.0.1:3000"));
  await knex("mercbot_servers").where({ id }).update({ seen_at: knex.raw("now() - interval '40 seconds'") });
  const again = await queriesDuring(knex, () => computerRecords.seen(id, "http://10.0.0.2:3000"));
  const { rows: [row] } = await knex.raw("select url, seen_at > now() - interval '1 second' as now from mercbot_servers where id = ?", [id]);
  assert.deepEqual(row, { url: "http://10.0.0.2:3000", now: true });
  assert.deepEqual([first, again], [7, 3]);
  const writes = await statementsDuring(knex, () => computerRecords.seen(id, "http://10.0.0.2:3000"), /mercbot_servers/u);
  assert.deepEqual(writes.map((statement) => statement.sql.split(" ")[0]), ["update"]);
});

test("the sweep of gone chats' computer folders asks about 3 folders in as many statements as about 200", async (context) => {
  const { computers, volume } = await startComputers(context);
  const [anna] = (await knex("users").orderBy("id").limit(1).pluck("id")).map(String);
  const { chats } = await homeOfChats(context, anna, 200);
  const folder = (id) => path.join(volume, "rooms", String(id));
  const make = (ids) => Promise.all(ids.map((id) => mkdir(path.join(folder(id), "screenshots"), { recursive: true })));
  // A chat that's gone: a computer folder no conversation names.
  const gone = String(900000000 + Number(chats.at(-1)));

  await make([...chats.slice(0, 2), gone]);
  const few = await queriesDuring(knex, () => computers.sweepFiles());
  assert.equal(existsSync(folder(gone)), false, "a gone chat's folder goes");
  assert.ok(existsSync(folder(chats[0])), "a live chat's stays");

  await make([...chats, gone]);
  const many = await queriesDuring(knex, () => computers.sweepFiles());
  assert.equal(existsSync(folder(gone)), false);
  assert.ok(chats.every((id) => existsSync(folder(id))), "every live chat's folder stays");
  assert.deepEqual([few, many], [1, 1]);
});

test("Settings → Reset reads 6 chats and 250 in the same statements, and each computer it resets costs the same however many chats", async (context) => {
  const { routes, log } = await startComputers(context, { register: true });
  const [, carla] = (await knex("users").orderBy("id").limit(2).pluck("id")).map(String);
  const handler = routes.get("POST /api/w/:workspaceSlug/computers/reset");
  const reset = async ({ homeId }) => {
    const reply = {
      statusCode: 200,
      body: undefined,
      code(status) {
        this.statusCode = status;
        return this;
      },
      send(sent) {
        this.body = sent;
        return this;
      }
    };
    const options = memberOptions({ userId: carla, homeId, role: "owner" });
    const request = { params: { workspaceSlug: `home-${homeId}` }, body: {}, query: {}, workspace: { id: homeId }, user: { id: carla }, permissions: [], callOptions: async () => options };
    const statements = await queriesDuring(knex, () => handler(request, reply), { matching: NOT_THE_HEARTBEAT });
    return { statements, reset: reply.body?.reset };
  };
  // 250 chats are more than two pages of her chat list (100 a page): the chats she's alone in are one read however many.
  const homes = {
    fewChatsTwo: await homeOfChats(context, carla, 6, 2),
    manyChatsTwo: await homeOfChats(context, carla, 250, 2),
    fewChatsSix: await homeOfChats(context, carla, 6, 6),
    manyChatsSix: await homeOfChats(context, carla, 250, 6)
  };
  const ran = {};
  for (const [name, home] of Object.entries(homes)) ran[name] = await reset(home);
  assert.deepEqual(Object.values(ran).map((one) => one.reset), [2, 2, 6, 6]);
  const computersThere = Object.values(homes).flatMap(({ chats }, index) => chats.slice(0, index < 2 ? 2 : 6));
  assert.deepEqual([...log].sort((a, b) => a - b), computersThere.sort((a, b) => a - b), "every computer there was, once");
  assert.equal(ran.manyChatsTwo.statements, ran.fewChatsTwo.statements, "250 chats read as 6 are");
  assert.equal(ran.manyChatsSix.statements, ran.fewChatsSix.statements);
  // What grows is the computers reset: each is routed to the server holding it, and costs the same few statements.
  const fourMore = ran.fewChatsSix.statements - ran.fewChatsTwo.statements;
  assert.equal(fourMore, 4 * PER_COMPUTER, `four computers more took ${fourMore} statements more`);
  assert.equal(ran.fewChatsTwo.statements, 3 + 2 * PER_COMPUTER, "the chats she's alone in and which have a computer: three statements");
});
