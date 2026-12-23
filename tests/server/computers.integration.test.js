import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import http from "node:http";
import path from "node:path";
import test from "node:test";
import { AppError } from "@jskit-ai/kernel/server/runtime/errors";
import { seedChat } from "../support/chatFixtures.mjs";
import { FREE_RECORDER } from "../support/freeRecorder.mjs";
import { memberOptions, startChatRecords } from "../support/botRecords.mjs";
import { fileStoreIn, tempFolder } from "../support/tempFolder.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";
import { createNotices } from "../../packages/notices/src/server/notices.js";
import { createMeter, refusalOf, refuseWork } from "../../packages/account/src/server/meter.js";
import { createComputerRecords } from "../../packages/computer/src/server/computerRecords.js";
import { createComputers, PLACE_HERE } from "../../packages/computer/src/server/computers.js";
import { createMediaGuard } from "../../packages/account/src/server/mediaCheck.js";
import { createMediaChecks } from "../../packages/files/src/server/mediaChecks.js";
import { separateHome, testBot } from "../support/homes.mjs";
import { moduleClock } from "../support/moduleClock.mjs";
import { testServerEnv } from "../support/testEnv.mjs";
import { within } from "../support/within.mjs";
import { lockWaiters, waitingOn } from "../support/lockWaits.mjs";
import { sealedValuesFor } from "../support/sealedValues.mjs";

// A copy that checks no pictures (Mercbot's own): nothing is queued.
const NO_CHECKS = createMediaChecks({ guard: createMediaGuard(null), mediaChecks: null, systemContext: null, store: null, records: null, notices: null });

// Bot computers shared by several servers (D-15), against the disposable test database.
// A stand-in replaces the real desktop, so this needs no Xvfb or Chrome.

/**
 * Desktops that stand in for the real computer manager, saying what they do in `log`. `profile` is the browser profile
 * an awake computer has, where a coding tool's sign-in is kept (codingRuns.js).
 */
function fakeDesktops(log, name, profile = null) {
  return ({ changed, store }) => {
    const states = new Map();
    const status = (computerId) => ({ state: states.get(computerId) || "asleep", url: "", error: "" });
    return {
      async wake(computerId) {
        log.push(`${name} woke ${computerId}`);
        states.set(computerId, "awake");
        await changed(computerId, status(computerId));
        return { computerId, profile };
      },
      async sleep(computerId) {
        if (states.get(computerId) === "awake") log.push(`${name} slept ${computerId}`);
        states.set(computerId, "asleep");
        await changed(computerId, status(computerId));
      },
      // A deleted chat's computer: put to sleep, and this server's copy of its profile gone (D-19).
      async removed(computerId) {
        log.push(`${name} removed ${computerId}`);
        await this.sleep(computerId);
      },
      async browse(computerId, url) {
        log.push(`${name} browsed ${url}`);
        return { url, title: "Page", text: "", screenshot: await store(computerId, Buffer.from("jpeg")) };
      },
      act: async () => ({ success: true }),
      // As the real fill answers: which fields were typed, never their values, on the page in front.
      async fill(computerId, { url = "https://www.login.example.org/sign-in", ...values }) {
        log.push(`${name} filled ${computerId}`);
        return { filled: ["username", "password"].filter((field) => values[field]), url };
      },
      async startSignIn(computerId, url) {
        log.push(`${name} started a sign-in at ${url}`);
        return { url, title: "Sign in", text: "", screenshot: await store(computerId, Buffer.from("jpeg")) };
      },
      async signInPage(computerId) {
        log.push(`${name} read the page in front of ${computerId}`);
        return { url: "https://login.example.com/code", inChain: true, startedFrom: "https://example.com/sign-in" };
      },
      async endSignIn(computerId) {
        log.push(`${name} ended the sign-in on ${computerId}`);
      },
      screenshot: (computerId) => store(computerId, Buffer.from("jpeg")),
      hold: (computerId, held) => {
        log.push(`${name} ${held ? "held" : "let go of"} ${computerId}`);
      },
      async open(computerId, virtualPath) {
        // As a computer refuses, with its own status and code: a file its desktop's check turned down.
        if (virtualPath.endsWith("refused.docx")) throw new AppError(409, `${virtualPath} wasn't opened.`, { code: "computer_test_refused", params: { file: virtualPath } });
        log.push(`${name} opened ${virtualPath}`);
        return { opened: virtualPath };
      },
      screen: (computerId) => (states.get(computerId) === "awake" ? { socketPath: "/tmp/x11vnc.sock", opened() {}, closed() {} } : null),
      status,
      shutdown: async () => {}
    };
  };
}

/** Waits for `done` to hold, failing the test after five seconds without it. */
async function until(done, what) {
  for (const deadline = Date.now() + 5000; !(await done());) {
    if (Date.now() > deadline) assert.fail(`${what} didn't happen within five seconds.`);
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

/** Waits until `notices` hears what's published: its LISTEN connection opens a moment after it's made. */
async function listening(notices) {
  let heard = false;
  const stop = notices.subscribe("computers-test", "ready", () => {
    heard = true;
  });
  await until(async () => {
    await notices.publish("computers-test", "ready", {});
    return heard;
  }, "Hearing notices");
  stop();
}

/** A person of the test's own, named `name`. */
async function person(knex, name) {
  const sid = `${name.toLowerCase()}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  const [row] = await knex("users")
    .insert({ auth_provider: "test", auth_provider_user_sid: sid, email: `${sid}@example.com`, username: sid.replace(/-/gu, ""), display_name: name })
    .returning("id");
  return String(row.id);
}

/**
 * The computers' tables owned as ComputerFeature owns them, beside the bots' records whose chat rule their row policies
 * read (startChatRecords), and what createComputers reads from those records: a computer's bot in its chat
 * (records.directory), the chat's people and their names (records.chats), and where its lines go (records.messages).
 */
async function computerParts(knex, context) {
  const { records, computer: resources, systemContext } = await startChatRecords(knex, context);
  return { resources, systemContext, directory: records.directory, chats: records.chats, messages: records.messages };
}

async function startServer(knex, context, name, log, store, { placement = PLACE_HERE, events = undefined, media = NO_CHECKS, profile = null } = {}) {
  const notices = createNotices({ knex });
  const parts = await computerParts(knex, context);
  const computers = createComputers({
    ...parts, env: testServerEnv({ MERCBOT_SERVER_ID: name }), notices, files: { store, media }, meter: createMeter({ recorder: FREE_RECORDER }),
    createManager: fakeDesktops(log, name, profile), placement, events, sealed: sealedValuesFor(testServerEnv({ MERCBOT_SERVER_ID: name })) });
  const httpServer = http.createServer(async (request, response) => {
    let raw = "";
    for await (const chunk of request) raw += chunk;
    try {
      const result = await computers.answer(request.headers, JSON.parse(raw));
      response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ result: result ?? null }));
    } catch (error) {
      // As the internal route answers (registerRoutes.js): a refusal with its code and params.
      const refusal = error instanceof AppError ? { code: error.code, params: error.params } : {};
      response.writeHead(error.statusCode || 500, { "content-type": "application/json" }).end(JSON.stringify({ error: error.message, ...refusal }));
    }
  });
  await new Promise((resolve) => httpServer.listen(0, "127.0.0.1", resolve));
  await computers.register(httpServer.address());
  return {
    computers,
    notices,
    // Call options for work done on no one's behalf, as the bots' own calls are made.
    system: (reason) => ({ context: parts.systemContext(reason) }),
    url: `http://127.0.0.1:${httpServer.address().port}`,
    // A crash: nothing answers any more, but the server's row is still fresh.
    crash: () => new Promise((resolve) => {
      httpServer.closeAllConnections();
      httpServer.close(resolve);
    }),
    async stop() {
      await computers.shutdown();
      httpServer.close();
      await notices.close();
    }
  };
}

/** The files store on a volume of the test's own, removed when it ends. */
async function volumeFor(context) {
  const volume = await tempFolder(context, "mercbot-volume-");
  return { volume, store: fileStoreIn(volume) };
}

/** A server's files without a command line: its store, no pictures checked, and no shell to detach. */
const filesWithoutShell = (store) => ({ store, media: NO_CHECKS, shell: { available: () => false, detach: async () => {} } });

/** The test database's first user, who makes each test's bots. */
async function firstUser(knex) {
  const userId = (await knex("users").orderBy("id").first())?.id;
  assert.ok(userId, "the test database needs a user row");
  return userId;
}

/**
 * Two servers sharing one files volume, as they do in production, and a bot computer both asked to wake at once, which
 * runs on one of them (`here`, the owner; `there`, the other); another bot's computer, asleep. A copy that checks
 * pictures (D-90) checks only the screenshots a reply shows, queued once its turn is over (botTools.js): `queued` keeps
 * any a computer queued. Stopped and removed when the test ends.
 */
async function sharedComputer(context) {
  const knex = await connectTestDatabase();
  const log = [];
  const { volume, store } = await volumeFor(context);
  const queued = [];
  const media = {
    on: true,
    screenshotLater: async (screenshot) => {
      queued.push(screenshot);
    }
  };
  const a = await startServer(knex, context, "integration-A", log, store, { media });
  const b = await startServer(knex, context, "integration-B", log, store, { media });
  const userId = await firstUser(knex);
  const bot = await testBot(knex, userId, { name: "Shared" });
  const other = await testBot(knex, userId, { name: "Other" });
  // A computer is its chat's (D-197): its id is the chat's.
  const computerId = String(bot.conversation_id);
  context.after(async () => {
    await a.stop().catch(() => {});
    await b.stop().catch(() => {});
    await knex("bots").whereIn("id", [bot.id, other.id]).del();
    await knex("mercbot_servers").whereIn("id", ["integration-A", "integration-B"]).del();
    await knex.destroy();
  });
  const woken = await Promise.all([a.computers.wake(computerId), b.computers.wake(computerId)]);
  const owner = (await knex("chat_computers").where({ conversation_id: computerId }).first()).server_id;
  const [here, there] = owner === "integration-A" ? [a, b] : [b, a];
  // A computer awake nowhere: no chat has it.
  const nowhere = String(Number(computerId) + 1_000_000);
  return { knex, log, volume, queued, bot, other, computerId, woken, owner, here, there, nowhere };
}

test("two servers asking at once wake a bot computer on one of them, and both see it awake", async (context) => {
  const { log, computerId, woken, owner } = await sharedComputer(context);
  assert.deepEqual(woken.map((status) => status.state), ["awake", "awake"]);
  const wakers = new Set(log.filter((line) => line.endsWith(`woke ${computerId}`)).map((line) => line.split(" ")[0]));
  assert.deepEqual([...wakers], [owner]);
});

test("another server's work on a computer runs on the server that owns it, and its screenshot is readable from either", async (context) => {
  const { log, computerId, owner, there } = await sharedComputer(context);
  const page = await there.computers.browse(computerId, "example.com");
  assert.ok(log.includes(`${owner} browsed example.com`));
  assert.deepEqual(await there.computers.screenshotData(computerId, page.screenshot), Buffer.from("jpeg"));
});

test("a computer's screenshots are files on the shared volume, never in the database (D-50)", async (context) => {
  const { knex, volume, computerId, there } = await sharedComputer(context);
  const page = await there.computers.browse(computerId, "example.com");
  assert.ok(existsSync(path.join(volume, "rooms", computerId, "screenshots", page.screenshot)));
  assert.equal(await knex.schema.hasTable("bot_screenshots"), false);
});

test("a screenshot is read only by its own name, and only for its own computer", async (context) => {
  const { other, computerId, there } = await sharedComputer(context);
  const page = await there.computers.browse(computerId, "example.com");
  assert.equal(await there.computers.screenshotData(computerId, `../${page.screenshot}`), null);
  assert.equal(await there.computers.screenshotData(String(other.conversation_id), page.screenshot), null, "another computer can't read it");
});

test("a computer keeps a screenshot without queueing it for a check: a reply that shows it queues it", async (context) => {
  const { queued, computerId, there } = await sharedComputer(context);
  await there.computers.browse(computerId, "example.com");
  assert.deepEqual(queued, []);
});

test("a sign-in's chain lives with the browser (D-77): starting it, reading the page in front and ending it run on the owner", async (context) => {
  const { log, computerId, owner, there } = await sharedComputer(context);
  await there.computers.startSignIn(computerId, "https://example.com/sign-in");
  assert.deepEqual(await there.computers.signInPage(computerId), { url: "https://login.example.com/code", inChain: true, startedFrom: "https://example.com/sign-in" });
  await there.computers.endSignIn(computerId);
  assert.ok(["started a sign-in at https://example.com/sign-in", `read the page in front of ${computerId}`, `ended the sign-in on ${computerId}`]
    .every((line) => log.includes(`${owner} ${line}`)));
});

test("a computer awake nowhere has no page in front: it is neither woken nor taken for the server that asked", async (context) => {
  const { knex, log, there, nowhere } = await sharedComputer(context);
  assert.deepEqual(await there.computers.signInPage(nowhere), { url: "", inChain: false, startedFrom: "" });
  await there.computers.endSignIn(nowhere);
  assert.equal(await knex("chat_computers").where({ conversation_id: nowhere }).first(), undefined);
  assert.ok(!log.some((line) => line.endsWith(nowhere)));
});

test("a screen's ticket is kept for the computer's chat in its home, and sends the screen to its owner, which uses it up once", async (context) => {
  const { knex, bot, computerId, here, there } = await sharedComputer(context);
  const ticket = await there.computers.issueTicket(computerId);
  const kept = await knex("chat_computer_tickets").where({ ticket }).first("conversation_id", "workspace_id");
  assert.deepEqual([String(kept.conversation_id), String(kept.workspace_id)], [computerId, String(bot.workspace_id)]);
  assert.equal((await there.computers.findScreen(ticket)).remote, here.url);
  assert.equal((await here.computers.findScreen(ticket)).socketPath, "/tmp/x11vnc.sock");
  assert.equal(await here.computers.findScreen(ticket), null);
});

test("a computer whose chat is gone has no screen to give a ticket for", async (context) => {
  const { there, nowhere } = await sharedComputer(context);
  await assert.rejects(there.computers.issueTicket(nowhere), /This computer's chat is gone\./u);
});

test("only servers holding the shared secret may pass work on", async (context) => {
  const { computerId, here } = await sharedComputer(context);
  const refused = await fetch(here.url, { method: "POST", headers: { "x-mercbot-internal": "wrong" }, body: JSON.stringify({ operation: "sleep", computerId }) });
  assert.equal(refused.status, 403);
});

test("when a computer's server crashes, the next call finds it unreachable and takes the computer over at once", async (context) => {
  const { knex, log, computerId, owner, here, there } = await sharedComputer(context);
  await here.crash();
  const status = await there.computers.wake(computerId);
  assert.equal(status.state, "awake");
  const taken = (await knex("chat_computers").where({ conversation_id: computerId }).first()).server_id;
  assert.notEqual(taken, owner);
  assert.ok(log.some((line) => line === `${taken} woke ${computerId}`));
});

test("a move of the home's files starting puts the home's awake computers to sleep, wherever they run (D-80)", async (context) => {
  const { knex, bot, computerId, here, there } = await sharedComputer(context);
  // Asked of the server that doesn't run it.
  await there.computers.sleepHome(String(bot.workspace_id));
  assert.equal((await knex("chat_computers").where({ conversation_id: computerId }).first()).state, "asleep");
  assert.equal((await here.computers.wake(computerId)).state, "awake");
});

test("a cleanly stopped server leaves its computers asleep for everyone", async (context) => {
  const { computerId, here, there } = await sharedComputer(context);
  await here.stop();
  assert.equal((await there.computers.status(computerId)).state, "asleep");
});

test("the files sweep removes the folders of computers whose chat is gone, and keeps those of chats that live", async (context) => {
  const { knex, volume, bot, other, computerId, here, there } = await sharedComputer(context);
  await there.computers.browse(computerId, "example.com");
  assert.equal(existsSync(path.join(volume, "rooms", computerId)), true, "its screenshot made its folder");
  const otherFolder = path.join(volume, "rooms", String(other.conversation_id));
  await mkdir(path.join(otherFolder, "screenshots"), { recursive: true });
  await writeFile(path.join(otherFolder, "screenshots", "kept.jpg"), "jpeg");
  await knex("conversations").where({ id: bot.conversation_id }).del();
  await here.computers.sweepFiles();
  assert.equal(existsSync(path.join(volume, "rooms", computerId)), false);
  assert.ok(existsSync(path.join(otherFolder, "screenshots", "kept.jpg")), "a live seat's computer keeps its folder");
});

/** One server with an awake computer, its log and its servers' secret, removed when the test ends. */
async function awakeComputer(context, name) {
  const knex = await connectTestDatabase();
  const log = [];
  const { store } = await volumeFor(context);
  const server = await startServer(knex, context, name, log, store);
  const userId = await firstUser(knex);
  const bot = await testBot(knex, userId, { name: "Screens" });
  const computerId = String(bot.conversation_id);
  context.after(async () => {
    await server.stop().catch(() => {});
    await knex("bots").where({ id: bot.id }).del();
    await knex("mercbot_servers").where({ id: name }).del();
    await knex.destroy();
  });
  await server.computers.wake(computerId);
  const secret = (await knex("mercbot_settings").where({ name: "internal_secret" }).first()).value;
  return { knex, log, server, computerId, secret };
}

// A screen's ticket (D-13) opens it once, within its 30 seconds.
test("a screen's ticket opens it once, and not at all once it has expired", async (context) => {
  const { knex, server, computerId } = await awakeComputer(context, "tickets-A");
  const late = await server.computers.issueTicket(computerId);
  await knex("chat_computer_tickets").where({ ticket: late }).update({ expires_at: new Date(Date.now() - 1000) });
  assert.equal(await server.computers.findScreen(late), null, "an expired ticket opens nothing");
  const ticket = await server.computers.issueTicket(computerId);
  assert.equal((await server.computers.findScreen(ticket)).socketPath, "/tmp/x11vnc.sock");
  assert.equal(await server.computers.findScreen(ticket), null, "a ticket opens the screen once");
});

// D16, D-101: everyone who can open a chat watches its computer, and only the person in control drives it, never on an
// archived chat; a screen that drives it stops when control passes to someone else.
test("a screen's ticket drives the computer only for the person in control, never on an archived chat, and stops when control passes", async (context) => {
  const knex = await connectTestDatabase();
  const log = [];
  const { store } = await volumeFor(context);
  const server = await startServer(knex, context, "driving-A", log, store);
  const sam = await person(knex, "Sam");
  const priya = await person(knex, "Priya");
  const homeId = await separateHome(knex, sam, [priya]);
  const [bot] = await knex("bots").insert({ made_by: sam, workspace_id: homeId, name: "Tripbot", color: "#1E86FC" }).returning("id");
  const chat = await seedChat(knex, { homeId, title: "Lisbon", people: [sam, priya], bots: [String(bot.id)] });
  const computerId = chat.id;
  context.after(async () => {
    await server.stop().catch(() => {});
    await knex("workspaces").where({ id: homeId }).del();
    await knex("users").whereIn("id", [sam, priya]).del();
    await knex("mercbot_servers").where({ id: "driving-A" }).del();
    await knex.destroy();
  });
  const as = (userId) => memberOptions({ userId, homeId });
  const computers = server.computers;
  await listening(server.notices);
  const screenFor = async (userId) => computers.findScreen(await computers.issueTicket(computerId, userId));

  await computers.takeOver(computerId, as(sam));
  assert.equal((await screenFor(priya)).viewOnly, true, "Priya watches while Sam has control");
  const driving = await screenFor(sam);
  assert.equal(driving.viewOnly, false, "Sam, in control, drives it");
  let ended = false;
  const stop = driving.controlEnds(() => {
    ended = true;
  });
  context.after(stop);
  await computers.takeOver(computerId, as(priya));
  await until(() => ended, "Sam's screen ending once Priya took over");

  await knex("conversations").where({ id: computerId }).update({ archived_at: new Date() });
  assert.equal((await screenFor(priya)).viewOnly, true, "an archived chat's computer is only watched, even by the person in control");
});

// Another server's call (D-15) runs only an operation a computer has, signed with the servers' secret.
test("another server's call runs nothing unsigned, nor an operation computers don't have", async (context) => {
  const { log, server, computerId, secret } = await awakeComputer(context, "internal-A");
  const call = (headers, body) => fetch(server.url, { method: "POST", headers, body: JSON.stringify(body) }).then((answer) => answer.status);
  assert.equal(await call({}, { operation: "sleep", computerId }), 403, "unsigned");
  assert.equal(await call({ "x-mercbot-internal": secret }, { operation: "shutdown", computerId }), 400, "an operation computers don't have");
  assert.equal(await call({ "x-mercbot-internal": secret }, { operation: "constructor", computerId }), 400);
  assert.equal((await server.computers.status(computerId)).state, "awake", "nothing put it away");
  assert.ok(!log.includes(`internal-A slept ${computerId}`));
});

// A deleted chat's computers (D14) go to sleep wherever they run, and its folders go: its own, its computers' and its
// bots' command outputs. Their rows went with the chat, so the server that hears of it asks every server, and the one
// running each computer puts it to sleep.
test("a deleted chat's computers go to sleep on whichever server runs them, and its folders go", async (context) => {
  const knex = await connectTestDatabase();
  const log = [];
  const { volume, store } = await volumeFor(context);
  const a = await startServer(knex, context, "removed-A", log, store);
  const b = await startServer(knex, context, "removed-B", log, store);
  const userId = await firstUser(knex);
  const bot = await testBot(knex, userId, { name: "Gone" });
  const kept = await testBot(knex, userId, { name: "Kept" });
  const computerId = String(bot.conversation_id);
  context.after(async () => {
    for (const server of [a, b]) await server.stop().catch(() => {});
    await knex("bots").whereIn("id", [bot.id, kept.id]).del();
    await knex("mercbot_servers").whereIn("id", ["removed-A", "removed-B"]).del();
    await knex.destroy();
  });
  await listening(a.notices);

  // Both computers run on A, which woke them (PLACE_HERE), each with a screenshot in its folder.
  for (const id of [computerId, String(kept.conversation_id)]) {
    await a.computers.wake(id);
    await a.computers.browse(id, "example.com");
  }
  const chatFolder = path.join(volume, "homes", String(bot.workspace_id), "chats", bot.conversation_id);
  const runsFolder = path.join(volume, "runs", bot.chat_bot_id);
  for (const folder of [chatFolder, runsFolder]) {
    await mkdir(folder, { recursive: true });
    await writeFile(path.join(folder, "notes.txt"), "kept until the chat goes");
  }

  // The chat is deleted, its rows with it, and B hears of it.
  await knex("conversations").where({ id: bot.conversation_id }).del();
  await b.computers.chatRemoved({ homeId: String(bot.workspace_id), chatId: bot.conversation_id, chatBotIds: [bot.chat_bot_id] });
  await until(() => log.includes(`removed-A slept ${computerId}`), "A putting the deleted chat's computer to sleep");
  assert.ok(!log.some((line) => line.startsWith("removed-B slept")), "B runs none of them");
  // Every server removes its own copy of the chat's browser profile, wherever the computer ran before (D-19).
  await until(() => log.includes(`removed-B removed ${computerId}`), "B removing its copy of the deleted chat's computer");
  assert.ok(log.includes(`removed-A removed ${computerId}`));
  for (const folder of [path.join(volume, "rooms", computerId), runsFolder, chatFolder]) assert.equal(existsSync(folder), false, folder);

  // Another chat's computer goes on as it was.
  assert.ok(!log.includes(`removed-A slept ${String(kept.conversation_id)}`));
  assert.equal((await a.computers.status(String(kept.conversation_id))).state, "awake");
  assert.ok(existsSync(path.join(volume, "rooms", String(kept.conversation_id), "screenshots")));
});

test("several deleted chats' computers go to sleep with one notice to every server, for 1 chat as for 3", async (context) => {
  const knex = await connectTestDatabase();
  const log = [];
  const { volume, store } = await volumeFor(context);
  const a = await startServer(knex, context, "removed-many-A", log, store);
  const b = await startServer(knex, context, "removed-many-B", log, store);
  const userId = await firstUser(knex);
  const gone = [];
  for (const name of ["One", "Two", "Three", "Four"]) gone.push(await testBot(knex, userId, { name: `Gone ${name}` }));
  context.after(async () => {
    for (const server of [a, b]) await server.stop().catch(() => {});
    await knex("bots").whereIn("id", gone.map((bot) => bot.id)).del();
    await knex("mercbot_servers").whereIn("id", ["removed-many-A", "removed-many-B"]).del();
    await knex.destroy();
  });
  await listening(a.notices);
  for (const bot of gone) await a.computers.wake(String(bot.conversation_id));
  const folderOf = (bot) => path.join(volume, "homes", String(bot.workspace_id), "chats", String(bot.conversation_id));
  for (const bot of gone) await mkdir(folderOf(bot), { recursive: true });
  await knex("conversations").whereIn("id", gone.map((bot) => bot.conversation_id)).del();

  const removed = (bots) => b.computers.chatsRemoved(bots.map((bot) => ({ homeId: String(bot.workspace_id), chatId: String(bot.conversation_id), chatBotIds: [bot.chat_bot_id] })));
  const notified = async (bots) => {
    let count = 0;
    // The removal's notices, not the news A sends as it puts each computer to sleep.
    const counted = (query) => { if (/pg_notify/u.test(String(query?.sql)) && JSON.stringify(query.bindings).includes("computers-removed")) count += 1; };
    knex.on("query", counted);
    try {
      await removed(bots);
    } finally {
      knex.removeListener("query", counted);
    }
    return count;
  };
  const one = await notified(gone.slice(0, 1));
  const three = await notified(gone.slice(1));
  assert.deepEqual([one, three], [1, 1], "one notice to every server, naming every computer");
  for (const bot of gone) await until(() => log.includes(`removed-many-A slept ${bot.conversation_id}`), `A putting ${bot.conversation_id}'s computer to sleep`);
  for (const bot of gone) assert.equal(existsSync(folderOf(bot)), false, folderOf(bot));
});

// Taking over a chat's computer (D16): anyone who can open the chat takes it over, from the bot or from another person,
// and anyone who can hands it back. Each is a line in the chat its people hear of, on any server. While a person has
// control the bot's own work on the computer waits, naming them; what isn't the bot acting goes on. A computer that
// goes to sleep is the bot's again.
test("a person who takes over a chat's computer holds its bot off until it's handed back, or the computer sleeps", async (context) => {
  const knex = await connectTestDatabase();
  const log = [];
  const { store } = await volumeFor(context);
  const server = await startServer(knex, context, "control-A", log, store);
  const sam = await person(knex, "Sam");
  const priya = await person(knex, "Priya");
  const homeId = await separateHome(knex, sam, [priya]);
  const [bot] = await knex("bots").insert({ made_by: sam, workspace_id: homeId, name: "Tripbot", color: "#1E86FC" }).returning("id");
  const botId = String(bot.id);
  const chat = await seedChat(knex, { homeId, title: "Lisbon", people: [sam, priya], bots: [botId] });
  const computerId = chat.id;
  context.after(async () => {
    await server.stop().catch(() => {});
    await knex("workspaces").where({ id: homeId }).del();
    await knex("users").whereIn("id", [sam, priya]).del();
    await knex("mercbot_servers").where({ id: "control-A" }).del();
    await knex.destroy();
  });
  const as = (userId) => memberOptions({ userId, homeId });
  const computers = server.computers;
  const heard = [];
  server.notices.subscribe("bots", priya, (event) => heard.push(event));
  await listening(server.notices);
  // The lines in the chat, as records.messages wrote them.
  const lines = () => knex("messages").where({ conversation_id: chat.id }).orderBy("id").select("role", "kind", "author_user_id", "body");
  const texts = async () => (await lines()).map((line) => line.body.text);
  const controlled = async () => knex("chat_computers").where({ conversation_id: computerId }).first("controlled_by", "controlled_at");

  // Nobody has control at first, and nothing is signed in.
  assert.deepEqual(await computers.status(computerId), { state: "asleep", url: "", error: "", control: null, signIns: [], start: null, off: null });

  // Taking over is a person's, of a computer that's there.
  await assert.rejects(computers.takeOver(computerId, server.system("a call with no person")), TypeError);
  await assert.rejects(computers.takeOver(String(Number(computerId) + 1_000_000), as(sam)), (error) => error.statusCode === 404 && error.code === "computer_not_found");
  assert.deepEqual(await lines(), []);

  // Sam takes over: the computer wakes for him, a line in the chat says so, and the chat's people hear of both.
  const taken = await computers.takeOver(computerId, as(sam));
  assert.deepEqual([taken.control.userId, taken.control.name], [sam, "Sam"]);
  assert.ok(!Number.isNaN(Date.parse(taken.control.since)));
  assert.deepEqual(taken.messages.map((message) => message.body.text), ["Sam took over the chat's computer."]);
  assert.deepEqual(
    (await lines()).map(({ role, kind, author_user_id: author, body }) => [role, kind, author, body.icon, body.computer]),
    [["system", "event", null, "computer", { chatId: computerId, control: sam }]],
    "Mercbot's own line, no one's unread"
  );
  const status = await computers.status(computerId);
  assert.deepEqual(
    [status.state, status.control.userId, status.control.name, Date.parse(status.control.since)],
    ["awake", sam, "Sam", Date.parse(taken.control.since)]
  );
  assert.equal(String((await controlled()).controlled_by), sam, "every server sees who has control");
  await until(() => heard.some((event) => event.type === "messages" && event.chatId === chat.id), "Priya hearing of the line");
  await until(() => heard.some((event) => event.type === "computer" && event.chatId === computerId && event.control?.userId === sam), "Priya hearing who has control");
  // Taking it again changes nothing.
  assert.deepEqual((await computers.takeOver(computerId, as(sam))).messages, []);
  assert.equal((await lines()).length, 1);

  // While Sam has control, each thing the bot would do on the computer waits, naming him, and none reaches it.
  const heldOff = (error) => error.statusCode === 409 && error.code === "computer_person_in_control"
    && error.message === "Sam has control of this chat's computer. Wait until they hand it back.";
  const reached = log.length;
  for (const [what, work] of [
    ["browse", () => computers.browse(computerId, "example.com")],
    ["act", () => computers.act(computerId, "Click Sign in")],
    ["fill", () => computers.fill(computerId, { site: "mail.example.com", username: "sam", password: "secret" })],
    ["screenshot", () => computers.screenshot(computerId)],
    ["startSignIn", () => computers.startSignIn(computerId, "https://example.com/sign-in")],
    // The bot opening a file on the screen (open_on_screen) is the bot acting; the person's own Edit on computer isn't.
    ["the bot opening a file", () => computers.botOpen(computerId, "/files/chat/notes.docx")],
    ["a coding tool's sign-in", () => computers.code(computerId, { action: "signIn", tool: "codex" })],
    ["a coding run", () => computers.code(computerId, { action: "start", tool: "codex", folder: "/files/chat/website", brief: "Fix the menu." })]
  ]) await assert.rejects(work(), heldOff, what);
  assert.deepEqual(log.slice(reached), []);
  // What isn't the bot acting goes on: its state, holding it, opening a file for the person, a coding tool's status.
  assert.equal((await computers.status(computerId)).state, "awake");
  await computers.hold(computerId, true);
  assert.ok(log.includes(`control-A held ${computerId}`));
  assert.deepEqual(await computers.open(computerId, "/files/chat/notes.docx"), { opened: "/files/chat/notes.docx" });
  const coding = await computers.code(computerId, { action: "status" });
  assert.deepEqual([coding.tools.map(({ id, signedIn }) => [id, signedIn]), coding.run], [[["claude-code", false], ["codex", false]], null]);

  // Priya takes it from Sam, then hands it back to the bot, which acts on it again.
  const fromSam = await computers.takeOver(computerId, as(priya));
  assert.deepEqual([fromSam.control.userId, fromSam.control.name], [priya, "Priya"]);
  const back = await computers.handBack(computerId, as(priya));
  assert.deepEqual([back.messages.map((message) => message.body.text), back.control], [["Priya handed the chat's computer back."], null]);
  assert.deepEqual((await texts()).slice(1), ["Priya took over the chat's computer from Sam.", "Priya handed the chat's computer back."]);
  assert.equal((await lines()).at(-1).body.computer.control, null);
  assert.equal((await computers.status(computerId)).control, null);
  assert.deepEqual(await controlled(), { controlled_by: null, controlled_at: null });
  await until(() => heard.some((event) => event.type === "computer" && event.control === null), "Priya hearing the bot has it back");
  // With nobody in control, handing it back posts nothing.
  assert.deepEqual(await computers.handBack(computerId, as(sam)), { messages: [], control: null });
  assert.equal((await lines()).length, 3);
  await computers.browse(computerId, "example.com");
  assert.ok(log.includes("control-A browsed example.com"));

  // A computer that goes to sleep is the bot's again, without a line.
  await computers.takeOver(computerId, as(sam));
  await computers.sleep(computerId);
  assert.deepEqual(await computers.status(computerId), { state: "asleep", url: "", error: "", control: null, signIns: [], start: null, off: null });
  assert.deepEqual(await controlled(), { controlled_by: null, controlled_at: null });
  assert.deepEqual((await texts()).slice(3), ["Sam took over the chat's computer."]);
  assert.equal((await computers.browse(computerId, "example.org")).url, "example.org");
});

// A person's Turn off (plan item 10): the computer's row keeps who turned it off and when, which its status says on any
// server, so nothing wakes it by itself; its next start (a person's Turn on, or its bot's work) clears it.
test("a computer a person turned off keeps who did in its row, its status says so, and its next start clears it", async (context) => {
  const knex = await connectTestDatabase();
  const { store } = await volumeFor(context);
  const server = await startServer(knex, context, "off-A", [], store);
  const sam = await person(knex, "Sam");
  const homeId = await separateHome(knex, sam);
  const [bot] = await knex("bots").insert({ made_by: sam, workspace_id: homeId, name: "Tripbot", color: "#1E86FC" }).returning("id");
  const chat = await seedChat(knex, { homeId, title: "Lisbon", people: [sam], bots: [String(bot.id)] });
  context.after(async () => {
    await server.stop().catch(() => {});
    await knex("workspaces").where({ id: homeId }).del();
    await knex("users").where({ id: sam }).del();
    await knex("mercbot_servers").where({ id: "off-A" }).del();
    await knex.destroy();
  });
  const computers = server.computers;
  const mark = () => knex("chat_computers").where({ conversation_id: chat.id }).first("off_by", "off_at");

  await computers.wake(chat.id);
  await computers.markOff(chat.id, sam);
  await computers.sleep(chat.id);
  const marked = await mark();
  const { state, off } = await computers.status(chat.id);
  assert.deepEqual([String(marked.off_by), state, off], [sam, "asleep", { userId: sam, at: new Date(marked.off_at).toISOString() }]);

  await computers.wake(chat.id);
  await until(async () => (await mark()).off_by === null, "the computer's start clearing its mark");
  assert.deepEqual([await mark(), (await computers.status(chat.id)).off], [{ off_by: null, off_at: null }, null]);
});

// What's signed in on a computer (D14, D16), as its panel lists it, newest first: a site a fill typed a password on,
// a coding tool signed in there, and Sedna (D-93). It's kept with the saved browser, so every server reads it.
test("what signs in on a computer is listed with it, newest first: a site a password was typed on, a coding tool, Sedna", async (context) => {
  const knex = await connectTestDatabase();
  const log = [];
  const { store } = await volumeFor(context);
  const profile = await tempFolder(context, "mb-profile-");
  const server = await startServer(knex, context, "signins-A", log, store, { profile });
  const userId = await firstUser(knex);
  const bot = await testBot(knex, userId, { name: "Signer" });
  const computerId = String(bot.conversation_id);
  context.after(async () => {
    await server.stop().catch(() => {});
    await knex("bots").where({ id: bot.id }).del();
    await knex("mercbot_servers").where({ id: "signins-A" }).del();
    await knex.destroy();
  });
  const computers = server.computers;
  const listed = async () => (await computers.status(computerId)).signIns.map(({ label, kind }) => [label, kind]);

  // A fill that typed no password signed in to nothing.
  await computers.fill(computerId, { site: "mail.example.com", username: "sam" });
  assert.deepEqual(await listed(), []);
  // One that typed a password signed in to the site it named, else to the page's host.
  await computers.fill(computerId, { site: "mail.example.com", username: "sam", password: "secret" });
  await computers.fill(computerId, { url: "https://www.login.example.org/sign-in", password: "secret" });
  assert.deepEqual(await listed(), [["login.example.org", "site"], ["mail.example.com", "site"]]);
  // Signing in to a site again lists it once, as the newest.
  await computers.fill(computerId, { site: "mail.example.com", password: "secret" });
  assert.deepEqual(await listed(), [["mail.example.com", "site"], ["login.example.org", "site"]]);

  // A coding tool signed in on the computer, as its own sign-in leaves it in the browser profile, is listed once.
  await computers.code(computerId, { action: "status" });
  assert.equal((await listed()).length, 2, "a tool not signed in isn't listed");
  await mkdir(path.join(profile, ".coding", ".claude"), { recursive: true });
  await writeFile(path.join(profile, ".coding", ".claude", ".credentials.json"), "{}");
  await computers.code(computerId, { action: "status" });
  await computers.code(computerId, { action: "status" });
  // Sedna's is noted by the bots (D-93).
  await computers.noteSignIn(computerId, { label: "Sedna", kind: "sedna" });
  const expected = [["Sedna", "sedna"], ["Claude Code", "coding"], ["mail.example.com", "site"], ["login.example.org", "site"]];
  assert.deepEqual(await listed(), expected);
  const { signIns } = await computers.status(computerId);
  assert.ok(signIns.every((one) => !Number.isNaN(Date.parse(one.since))));
  const saved = (await knex("chat_browser_state").where({ conversation_id: computerId }).first("sign_ins")).sign_ins;
  assert.deepEqual(saved.map(({ label, kind }) => [label, kind]), expected, "kept with the saved browser");

  // A sign-in has a label and a kind of the three.
  await assert.rejects(computers.noteSignIn(computerId, { label: "My bank", kind: "bank" }), TypeError);
  await assert.rejects(computers.noteSignIn(computerId, { label: "  ", kind: "site" }), TypeError);
  // The newest thirty are kept.
  for (let index = 1; index <= 30; index += 1) await computers.noteSignIn(computerId, { label: `site-${index}.example.com`, kind: "site" });
  const many = await listed();
  assert.equal(many.length, 30);
  assert.deepEqual([many[0], many.at(-1)], [["site-30.example.com", "site"], ["site-1.example.com", "site"]]);
});

// Refused, a coding run doesn't start (D-73, D-77): it needs its computer awake, and a computer's time is opened
// before the computer starts, so it stays asleep saying why and the coding tool is never reached. The real computer
// manager here: the refusal comes before any display or browser, and putting the computer away again, its coding run
// first (computerManager's teardown), keeps the refusal as the reason.
test("refused, a coding run doesn't start: its computer can't open its time", async (context) => {
  const knex = await connectTestDatabase();
  const { store } = await volumeFor(context);
  const notices = createNotices({ knex });
  const opened = [];
  const PAUSED = "This home's work is paused.";
  const recorder = {
    ...FREE_RECORDER,
    startComputerTime: async (computer) => {
      opened.push([computer.computerId, computer.botId]);
      throw refuseWork(PAUSED, { code: "work_paused" });
    }
  };
  const computers = createComputers({
    ...(await computerParts(knex, context)), env: { ...testServerEnv(), MERCBOT_SERVER_ID: "integration-refused" }, notices, files: filesWithoutShell(store),
    meter: createMeter({ recorder }), placement: PLACE_HERE, sealed: sealedValuesFor({ ...testServerEnv(), MERCBOT_SERVER_ID: "integration-refused" }) });
  await computers.register({ address: "127.0.0.1", port: 9 });
  const userId = await firstUser(knex);
  const bot = await testBot(knex, userId, { name: "Coder" });
  const computerId = String(bot.conversation_id);
  context.after(async () => {
    await computers.shutdown();
    await notices.close();
    await knex("bots").where({ id: bot.id }).del();
    await knex("mercbot_servers").where({ id: "integration-refused" }).del();
    await knex.destroy();
  });

  const start = { action: "start", tool: "claude-code", folder: "/files/chat/website", brief: "Fix the menu on small screens." };
  await assert.rejects(computers.code(computerId, start), (error) => refusalOf(error)?.message === PAUSED);
  assert.deepEqual(opened, [[computerId, String(bot.id)]], "the chat's computer's time was asked for, once, for its leader (D-197)");
  // Its state is recorded as it changes, without the wake waiting for the write: the row the claim made reads asleep
  // already, so this waits for the refusal's reason, written after waking.
  const recorded = () => knex("chat_computers").where({ conversation_id: computerId }).first("state", "error");
  await until(async () => (await recorded())?.error === PAUSED, "The refusal's reason recorded");
  assert.deepEqual(await recorded(), { state: "asleep", error: PAUSED }, "it stays asleep, saying why");
});

// A computer is recorded for the time it's awake (D-73, D-206): each block as it renews, and the rest once it sleeps. A
// server that stops (D-19) puts its computers away without each going to sleep one by one, so the rest of each still
// awake there is recorded as it stops, before its shutdown is done: nothing a person is counted for lives only in a
// machine that's going.
test("a computer's time awake is recorded for its chat's leader as each block renews, when it sleeps, and when its server stops while it's awake", async (context) => {
  const knex = await connectTestDatabase();
  const notices = createNotices({ knex });
  const clock = moduleClock(context, "computer/src/server/computerTime.js");
  const recorded = [];
  const recorder = {
    ...FREE_RECORDER,
    startComputerTime: async (computer) => ({ computerId: computer.computerId, botId: computer.botId }),
    renewComputerTime: async (ticket, seconds) => recorded.push([ticket.computerId, ticket.botId, seconds, "renewed"]) > 0,
    finishComputerTime: async (ticket, seconds) => recorded.push([ticket.computerId, ticket.botId, seconds])
  };
  // A desktop that opens its computer's time as it wakes, as the real one does (computerManager's withTime), and,
  // stopping, puts its computers away without telling each one asleep, as the real one's shutdown does.
  const desktops = ({ changed, withTime }) => {
    const states = new Map();
    const status = (computerId) => ({ state: states.get(computerId) || "asleep", url: "", error: "" });
    return {
      async wake(computerId) {
        await withTime(computerId, async () => states.set(computerId, "awake"));
        await changed(computerId, status(computerId));
        return { computerId };
      },
      async sleep(computerId) {
        states.set(computerId, "asleep");
        await changed(computerId, status(computerId));
      },
      status,
      screen: () => null,
      shutdown: async () => {}
    };
  };
  const { store } = await volumeFor(context);
  const computers = createComputers({
    ...(await computerParts(knex, context)), env: { ...testServerEnv(), MERCBOT_SERVER_ID: "integration-time" }, notices, files: filesWithoutShell(store),
    meter: createMeter({ recorder }), placement: PLACE_HERE, createManager: desktops, sealed: sealedValuesFor({ ...testServerEnv(), MERCBOT_SERVER_ID: "integration-time" }) });
  await computers.register({ address: "127.0.0.1", port: 9 });
  const userId = await firstUser(knex);
  const [slept, left] = [await testBot(knex, userId, { name: "Sleeper" }), await testBot(knex, userId, { name: "Stayer" })];
  context.after(async () => {
    await computers.shutdown();
    await notices.close();
    await knex("bots").whereIn("id", [slept.id, left.id]).del();
    await knex("mercbot_servers").where({ id: "integration-time" }).del();
    await knex.destroy();
  });

  await computers.wake(String(slept.conversation_id));
  await computers.wake(String(left.conversation_id));
  await clock.advance(90_000);
  await computers.sleep(String(slept.conversation_id));
  assert.deepEqual(recorded, [[String(slept.conversation_id), String(slept.id), 90]], "the one put to sleep, its 90 seconds");
  await clock.advance(540_000);
  assert.deepEqual(recorded.slice(1), [[String(left.conversation_id), String(left.id), 600, "renewed"]], "the one still awake, its block as it renews");
  await clock.advance(30_000);
  await computers.shutdown();
  assert.deepEqual(recorded.slice(2), [[String(left.conversation_id), String(left.id), 60]], "and as its server stopped, the 60 seconds since");
});

test("a server shut down while it registers starts nothing after: it hears no notices, keeps no timer and leaves no row", async (context) => {
  const knex = await connectTestDatabase();
  const { store } = await volumeFor(context);
  const real = createNotices({ knex });
  const subscribed = [];
  const notices = {
    ...real,
    subscribe: (topic, key, listener) => {
      subscribed.push(topic);
      return real.subscribe(topic, key, listener);
    }
  };
  const clock = moduleClock(context, "computer/src/server/computers.js");
  const computers = createComputers({
    ...(await computerParts(knex, context)), env: { ...testServerEnv(), MERCBOT_SERVER_ID: "integration-closing" }, notices, files: filesWithoutShell(store),
    meter: createMeter({ recorder: FREE_RECORDER }), placement: PLACE_HERE, sealed: sealedValuesFor({ ...testServerEnv(), MERCBOT_SERVER_ID: "integration-closing" }) });
  context.after(async () => {
    await real.close();
    await knex("mercbot_servers").where({ id: "integration-closing" }).del();
    await knex.destroy();
  });

  // Closed soon after it listened: its shutdown starts while register waits on its first query, as an async function
  // runs up to its first await before the next line.
  const registering = computers.register({ address: "127.0.0.1", port: 9 });
  await computers.shutdown();
  await registering;
  assert.deepEqual(subscribed, [], "it hears no notices");
  assert.equal(clock.pending.size, 0, "it keeps no timer");
  assert.equal(await knex("mercbot_servers").where({ id: "integration-closing" }).first(), undefined, "and no row says it serves");
});

// A write of a registration left behind would wait for a connection from a pool its server has closed, holding the
// process for the pool's minute (a test file's process outlived its last test so).
test("a server's shutdown waits for the registration it cut short, so none of its writes outlives the server", async (context) => {
  const knex = await connectTestDatabase();
  const { store } = await volumeFor(context);
  const notices = createNotices({ knex });
  const computers = createComputers({
    ...(await computerParts(knex, context)), env: { ...testServerEnv(), MERCBOT_SERVER_ID: "integration-waiting" }, notices, files: filesWithoutShell(store),
    meter: createMeter({ recorder: FREE_RECORDER }), placement: PLACE_HERE, sealed: sealedValuesFor({ ...testServerEnv(), MERCBOT_SERVER_ID: "integration-waiting" }) });
  context.after(async () => {
    await notices.close();
    await knex("mercbot_servers").where({ id: "integration-waiting" }).del();
    await knex.destroy();
  });

  // Another session holds the computers' table, so register waits where it puts this server's computers to sleep.
  const holder = await knex.transaction();
  await holder.raw("lock table chat_computers in access exclusive mode");
  const order = [];
  const registering = computers.register({ address: "127.0.0.1", port: 9 }).then(() => order.push("registered"));
  await waitingOn(knex, { what: "register waits on the table" });
  assert.equal(await lockWaiters(knex), 1, "register waits on the table");
  const shut = computers.shutdown().then(() => order.push("shut"));
  // A shutdown that doesn't wait ends meanwhile; one that waits can't.
  // jskit-test: fixed-wait - the window proves the shutdown doesn't end while the registration it cut short still waits
  await within(shut, 500);
  assert.deepEqual(order, [], "neither has ended while the table is held");
  await holder.commit();
  await Promise.all([registering, shut]);
  assert.deepEqual(order, ["registered", "shut"], "the shutdown ends after the registration it cut short");
  assert.equal(await knex("mercbot_servers").where({ id: "integration-waiting" }).first(), undefined, "and no row says it serves");
});

// A computer's states land in the order they change, though the manager doesn't wait for a write: here the first,
// creating the row, is slowest, so the second creates it first and the first, losing that race, would retry and
// land last, leaving the asleep computer recorded as waking.
test("a computer's states are recorded in the order they change, even when the first write is slowest", async (context) => {
  const knex = await connectTestDatabase();
  const { resources, systemContext } = await computerParts(knex, context);
  const userId = await firstUser(knex);
  const bot = await testBot(knex, userId, { name: "Ordered" });
  context.after(async () => {
    await knex("bots").where({ id: bot.id }).del();
    await knex.destroy();
  });
  // The first write's lookup of the home is held until the test lets it go; each write's transaction is numbered.
  let lookups = 0;
  let transactions = 0;
  let release;
  const held = new Promise((resolve) => { release = resolve; });
  const numbered = new WeakMap();
  const chatComputers = resources.chatComputers;
  const counted = {
    ...chatComputers,
    withTransaction(options, work) {
      const number = ++transactions;
      return chatComputers.withTransaction(options, (txOptions) => {
        numbered.set(txOptions, number);
        return work(txOptions);
      });
    }
  };
  const records = createComputerRecords({
    resources: { ...resources, chatComputers: counted },
    system: () => ({ context: systemContext("record the test bot's computer") }),
    homeOf: async (_computerId, txOptions) => {
      lookups += 1;
      if (numbered.get(txOptions) === 1) await held;
      return String(bot.workspace_id);
    }
  });
  const computerId = String(bot.conversation_id);
  const waking = records.recordState(computerId, "integration-ordered", { state: "waking", url: "", error: "" });
  const asleep = records.recordState(computerId, "integration-ordered", { state: "asleep", url: "", error: "This home's work is paused." });
  await until(() => lookups >= 1, "the first write looking up the home");
  // A second write already under way while the first is held lands first: it's let finish before the first goes on.
  if (transactions > 1) await asleep;
  release();
  await Promise.all([waking, asleep]);
  assert.deepEqual(
    await knex("chat_computers").where({ conversation_id: computerId }).first("state", "error"),
    { state: "asleep", error: "This home's work is paused." }
  );
});

// A copy built on Mercbot that says where computers run (D-85): a server it never chooses passes every computer to the
// servers it does, the least busy first; their calls are signed with its secret, a gone one's computer is placed again,
// and with nowhere to put it a computer says so, and who listens hears it (D-88). The servers it knows say who is
// alive and holds what.
test("a copy that says where computers run passes them to the servers it chooses", async (context) => {
  const knex = await connectTestDatabase();
  const log = [];
  const { store } = await volumeFor(context);
  const hosts = new Set(["placement-A", "placement-B"]);
  let open = true;
  const placement = {
    secret: "placement-secret-for-the-integration-test",
    async choose(_computerId, servers) {
      const candidates = (await servers.live()).filter((server) => open && hosts.has(server.id)).sort((x, y) => x.awake - y.awake || x.id.localeCompare(y.id));
      return candidates[0]?.id ?? null;
    }
  };
  const events = [];
  const listener = { record: async (event) => events.push(event) };
  const web = await startServer(knex, context, "placement-web", log, store, { placement, events: listener });
  const a = await startServer(knex, context, "placement-A", log, store, { placement });
  const b = await startServer(knex, context, "placement-B", log, store, { placement });
  const userId = await firstUser(knex);
  const first = await testBot(knex, userId, { name: "Placed" });
  const second = await testBot(knex, userId, { name: "Placed too" });
  context.after(async () => {
    for (const server of [web, a, b]) await server.stop().catch(() => {});
    await knex("bots").whereIn("id", [first.id, second.id]).del();
    await knex("mercbot_servers").whereIn("id", ["placement-web", "placement-A", "placement-B"]).del();
    await knex.destroy();
  });
  const holder = async (bot) => (await knex("chat_computers").where({ conversation_id: String(bot.conversation_id) }).first())?.server_id;

  // The first computer goes to the least busy server chosen, the second to the other; the asking server runs neither.
  assert.equal((await web.computers.wake(String(first.conversation_id))).state, "awake");
  assert.equal(await holder(first), "placement-A");
  assert.equal((await web.computers.wake(String(second.conversation_id))).state, "awake");
  assert.equal(await holder(second), "placement-B");
  assert.ok(!log.some((line) => line.startsWith("placement-web ")));
  const known = new Map((await web.computers.servers()).map((server) => [server.id, server]));
  assert.deepEqual(
    ["placement-web", "placement-A", "placement-B"].map((id) => ({ id, alive: known.get(id)?.alive, awake: known.get(id)?.awake, url: known.get(id)?.url })),
    [{ id: "placement-web", alive: true, awake: 0, url: web.url }, { id: "placement-A", alive: true, awake: 1, url: a.url }, { id: "placement-B", alive: true, awake: 1, url: b.url }]
  );
  // Each server is seen when its row says, by the database's clock, which every server reads (D-15).
  const seenRow = await knex("mercbot_servers").where({ id: "placement-A" }).first("seen_at");
  assert.equal(known.get("placement-A").seenAt, new Date(seenRow.seen_at).toISOString());
  await web.computers.browse(String(first.conversation_id), "example.com");
  assert.ok(log.includes("placement-A browsed example.com"));

  // Calls between servers are signed with the placement's secret, not the database's; so is a relayed screen.
  const signed = (secret) => fetch(a.url, {
    method: "POST",
    headers: { "x-mercbot-internal": secret },
    body: JSON.stringify({ operation: "screenshot", computerId: String(first.conversation_id) })
  });
  assert.equal((await signed(placement.secret)).status, 200);
  const kept = (await knex("mercbot_settings").where({ name: "internal_secret" }).first())?.value;
  assert.equal((await signed(kept || "missing")).status, 403);
  assert.equal((await signed("")).status, 403);
  const screen = await web.computers.findScreen(await web.computers.issueTicket(String(first.conversation_id)));
  assert.deepEqual({ remote: screen.remote, headers: screen.headers }, { remote: a.url, headers: { "x-mercbot-internal": placement.secret } });

  // A server that crashed is found gone at the next call, and its computer is placed again, on the other one.
  await a.crash();
  assert.equal((await web.computers.browse(String(first.conversation_id), "example.org")).url, "example.org");
  assert.equal(await holder(first), "placement-B");
  assert.ok(log.includes("placement-B browsed example.org"));

  // With no server to put a computer on, waking it says so, and nothing runs it.
  await web.computers.sleep(String(first.conversation_id));
  await b.crash();
  open = false;
  await assert.rejects(web.computers.wake(String(first.conversation_id)), (error) => error.statusCode === 503 && error.code === "computer_none_free");
  assert.ok(!log.some((line) => line.startsWith("placement-web ")));
  await until(() => events.length > 0, "the refusal told to who listens");
  assert.deepEqual(events, [{ kind: "refused", computerId: String(first.conversation_id), serverId: "placement-web", code: "computer_none_free" }]);
});

// The computer's Terminal (D-197) is its chat's leader's command line: the shell session it attaches and ends is keyed
// by the leader's seat, never by the computer's id, which is the chat's and may be another seat's number in another
// chat. Here the chat's id is far past any seat's, so the two can't be confused by chance.
test("a chat's computer's Terminal attaches its leader's command line, by the leader's seat, and ends it when it sleeps", async (context) => {
  const knex = await connectTestDatabase();
  const notices = createNotices({ knex });
  const shell = [];
  const files = {
    store: (await volumeFor(context)).store,
    media: NO_CHECKS,
    shell: {
      available: () => true,
      attach: async ({ key, place, label }) => shell.push(["attach", key, place.botId, label]),
      terminalCommand: (key) => ["terminal", key],
      detach: async (key) => shell.push(["detach", key])
    }
  };
  // A desktop that asks for its dock's apps when it wakes and says it closed when it sleeps, as the real one does.
  const desktops = ({ changed, apps }) => {
    const states = new Map();
    const status = (computerId) => ({ state: states.get(computerId) || "asleep", url: "", error: "" });
    return {
      async wake(computerId) {
        states.set(computerId, "awake");
        await apps.launchers(computerId, 1);
        await changed(computerId, status(computerId));
        return { computerId };
      },
      async sleep(computerId) {
        states.set(computerId, "asleep");
        await apps.closed(computerId);
        await changed(computerId, status(computerId));
      },
      status,
      screen: () => null,
      shutdown: async () => {}
    };
  };
  const computers = createComputers({
    ...(await computerParts(knex, context)), env: { ...testServerEnv(), MERCBOT_SERVER_ID: "integration-terminal" }, notices, files,
    meter: createMeter({ recorder: FREE_RECORDER }), placement: PLACE_HERE, createManager: desktops, sealed: sealedValuesFor({ ...testServerEnv(), MERCBOT_SERVER_ID: "integration-terminal" }) });
  await computers.register({ address: "127.0.0.1", port: 9 });
  const sam = await person(knex, "Sam");
  const homeId = await separateHome(knex, sam);
  const [bot] = await knex("bots").insert({ made_by: sam, workspace_id: homeId, name: "Tripbot", color: "#1E86FC" }).returning("id");
  const chatId = String(900_000_000 + Math.floor(Math.random() * 90_000_000));
  await knex("conversations").insert({ id: chatId, workspace_id: homeId, kind: "public", title: "Lisbon", made_by: sam });
  const [seat] = await knex("chat_bots").insert({ conversation_id: chatId, workspace_id: homeId, bot_id: bot.id, position: 0 }).returning("id");
  context.after(async () => {
    await computers.shutdown();
    await notices.close();
    await knex("workspaces").where({ id: homeId }).del();
    await knex("mercbot_servers").where({ id: "integration-terminal" }).del();
    await knex.destroy();
  });

  await computers.wake(chatId);
  await computers.sleep(chatId);
  assert.deepEqual(shell, [["attach", String(seat.id), String(bot.id), "Tripbot's commands"], ["detach", String(seat.id)]]);
});

// A refusal made on the server running a computer reaches the person on the server they asked with its own status, code
// and words (D-15), never as an unknown error that server answers "Internal server error." with.
test("a refusal on the server running a computer reaches the server that asked with its own status, code and params", async (context) => {
  const knex = await connectTestDatabase();
  const log = [];
  const { store } = await volumeFor(context);
  const placement = { secret: "refusal-secret-for-the-integration-test", choose: async () => "refusal-A" };
  const web = await startServer(knex, context, "refusal-web", log, store, { placement });
  const a = await startServer(knex, context, "refusal-A", log, store, { placement });
  const userId = await firstUser(knex);
  const bot = await testBot(knex, userId, { name: "Refuses" });
  const computerId = String(bot.conversation_id);
  context.after(async () => {
    for (const server of [web, a]) await server.stop().catch(() => {});
    await knex("bots").where({ id: bot.id }).del();
    await knex("mercbot_servers").whereIn("id", ["refusal-web", "refusal-A"]).del();
    await knex.destroy();
  });
  await web.computers.wake(computerId);
  assert.equal((await knex("chat_computers").where({ conversation_id: computerId }).first()).server_id, "refusal-A");
  await assert.rejects(web.computers.open(computerId, "/files/chat/refused.docx"), (error) => {
    assert.deepEqual(
      { status: error.statusCode, code: error.code, params: error.params, message: error.message },
      { status: 409, code: "computer_test_refused", params: { file: "/files/chat/refused.docx" }, message: "/files/chat/refused.docx wasn't opened." }
    );
    return true;
  });
});
