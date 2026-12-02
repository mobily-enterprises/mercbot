import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { seedChat } from "../../support/chatFixtures.mjs";
import { moduleClock } from "../../support/moduleClock.mjs";
import { startShell } from "../../support/ownedHandles.mjs";
import { connectTestDatabase } from "../../support/testDatabase.mjs";
import { createFileStore } from "../../../packages/files/src/server/fileStore.js";
import { __testables } from "../../../packages/files/src/server/shell.js";
import { refuseWork } from "../../../packages/account/src/server/meter.js";
import { toolboxSkip } from "../../support/toolbox.mjs";

const { LIMITS } = __testables;

// Bots' command line (D-47): gVisor, no network of its own (the internet only through its gateway, D-126, which
// commandInternet.toolbox.js proves), only the chat's folders (R6; in a private chat the bot's and the
// home's are read-only, D13), limits on time, memory, processes, file size and output; background runs, heartbeats and
// stopped servers. A bot's commands in a chat are its seat's there (chat_bots, D14). The shell's own waits (the reply's
// wait for a command, the heartbeat) and the sandbox's time limit pass on a clock the test moves; the command's own
// time limit inside the computer's session is the sandbox's, in real time.
assert.ok(process.env.TEST_DB_NAME?.trim(), "TEST_DB_NAME must identify a disposable test database.");
assert.equal(process.env.DB_NAME, process.env.TEST_DB_NAME, "DB_NAME must match the dedicated TEST_DB_NAME.");

const SKIP = toolboxSkip(["gvisor"]);
const SHELL = "packages/files/src/server/shell.js";
const SANDBOX = "packages/files/src/server/gvisor.js";

/** Waits, a turn of the event loop at a time, until `check()` holds: for something the code under test does next. */
async function until(check) {
  while (!(await check())) await new Promise((resolve) => setImmediate(resolve));
}

/** A home with bot Shelly in a Public chat with the first user, its folders and its command line, which the file's tests share. */
let world = null;
const teardown = [];
before(async () => {
  if (SKIP) return;
  const knex = await connectTestDatabase();
  teardown.push(() => knex.destroy());
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "mercbot-shell-test-"));
  teardown.push(() => fs.rm(dir, { recursive: true, force: true }));
  const userId = String((await knex("users").first())?.id);
  const [home] = await knex("workspaces").insert({ slug: `shell-${Date.now()}`, name: "Shell test", owner_user_id: userId, is_personal: false }).returning("id");
  const workspaceId = String(home.id ?? home);
  teardown.push(() => knex("workspaces").where({ id: workspaceId }).del());
  const [bot] = await knex("bots").insert({ made_by: userId, workspace_id: workspaceId, name: "Shelly", color: "#1E86FC" }).returning("id");
  const botId = String(bot.id ?? bot);
  const chat = await seedChat(knex, { homeId: workspaceId, kind: "public", people: [userId], bots: [botId] });
  const chatBotId = chat.chatBotIds.get(botId);
  const store = createFileStore({ root: "", fallback: dir, ownStorage: async () => null, settle: async () => {}, explain: async () => {} });
  // The whole sandbox's memory under one program's here, so that one program can go past it.
  const limits = { ...LIMITS, fileSize: 10 * 1024 * 1024, sandboxMemory: 1024 ** 3 };
  const { shell, inHome } = await startShell(knex, { after: (work) => teardown.push(work) }, { store, limits });
  const place = store.placeFor({ homeId: workspaceId, chatId: chat.id, chatKind: "public", botId });
  const go = (script, extra = {}) => shell.start({ place, workspaceId, botId, chatBotId, userId, why: "test", script, ...extra });
  world = { knex, dir, userId, workspaceId, botId, chatBotId, store, shell, inHome, place, go };
});
after(async () => {
  while (teardown.length) await teardown.pop()();
});

test("a command runs on the toolbox with the chat's three folders, and is told which of its files changed", { skip: SKIP }, async () => {
  const { go, store, place } = world;
  const run = await go("echo hello > /files/chat/hello.txt && ls /files && ffmpeg -version | head -1 && python3 -c 'import pandas, pptx; print(\"py ok\")'");
  assert.equal(run.status, "done", run.output);
  assert.match(run.output, /^bot\nchat\ndb\nshared\nffmpeg version \S+ Copyright .*\npy ok\n$/u);
  assert.deepEqual(run.changed, ["/files/chat/hello.txt"]);
  assert.equal((await fs.readFile((await store.existingFile(place, "/files/chat/hello.txt")).real, "utf8")), "hello\n");
});

test("a command has no network of its own, no server files and only its own variables", { skip: SKIP }, async () => {
  const { go, dir } = world;
  const run = await go("python3 -c 'import socket; socket.create_connection((\"1.1.1.1\", 80), 3)' 2>&1 | tail -1; ls /var/lib /home 2>&1; ls " + JSON.stringify(dir) + " 2>&1; env | cut -d= -f1 | sort | tr '\\n' ' '");
  assert.match(run.output, /^OSError: \[Errno 101\] Network is unreachable$/mu);
  assert.doesNotMatch(run.output, /^vibe64$/mu);
  assert.match(run.output, new RegExp(`^ls: cannot access '${dir}': No such file or directory$`, "mu"));
  // Its own variables, with the gateway's proxy (D-126).
  assert.equal(run.output.trim().split("\n").at(-1).trim(), "ALL_PROXY GIT_SSH_COMMAND HOME HTTPS_PROXY HTTP_PROXY LANG LC_ALL MPLBACKEND NODE_USE_ENV_PROXY NO_PROXY " +
    "NPM_CONFIG_PREFIX PATH PIP_BREAK_SYSTEM_PACKAGES PIP_ROOT_USER_ACTION PWD PYTHONDONTWRITEBYTECODE SHLVL TERM TMPDIR _ " +
    "all_proxy http_proxy https_proxy no_proxy");
});

test("a command past its time is stopped and told so", { skip: SKIP }, async (context) => {
  const clock = moduleClock(context, SANDBOX);
  // Were its limit later, the clock goes on, so the command still ends and the next tests' commands get their turn.
  context.after(() => clock.advance(60000));
  const running = world.go("while true; do :; done", { maxSeconds: 3 });
  assert.deepEqual(await clock.passTimeout(3000), [], "its time limit comes at 3 s");
  const run = await running;
  assert.deepEqual([run.status, run.stopped], ["failed", "It ran out of time (3 s)."]);
});

test("a program past one program's memory is refused it", { skip: SKIP }, async () => {
  const run = await world.go("python3 -c 'x = bytearray(8 * 1024 ** 3)' 2>&1 | tail -1");
  assert.equal(run.output, "MemoryError\n");
});

test("a command past the whole sandbox's memory is stopped and told so", { skip: SKIP }, async () => {
  const run = await world.go("python3 -c 'x = bytearray(1536 * 1024 ** 2); import time; time.sleep(30)'", { maxSeconds: 60 });
  assert.deepEqual([run.status, run.stopped], ["failed", "It used too much memory."]);
});

test("a file stops growing at the file size limit", { skip: SKIP }, async () => {
  const run = await world.go("head -c 20M /dev/zero > /files/chat/big 2>&1; ls -l /files/chat/big | awk '{print $5}'");
  assert.equal(run.output.trim().split("\n").at(-1), String(10 * 1024 * 1024));
});

test("a command that starts processes past its limit carries on and ends", { skip: SKIP }, async () => {
  const run = await world.go("bomb() { bomb | bomb & }; bomb; sleep 2; echo survived", { maxSeconds: 10 });
  // Its processes are refused past the limit, the command carries on, and its own last line is printed.
  const lines = run.output.split("\n");
  assert.equal(run.status, "done", run.output);
  assert.ok(lines.includes("environment: fork: retry: Resource temporarily unavailable"), run.output);
  assert.equal(lines.filter((line) => line === "survived").length, 1, run.output);
});

test("a long output is cut, and says so", { skip: SKIP }, async () => {
  const run = await world.go("seq 1 50000");
  assert.equal(run.truncated, true);
  assert.match(run.output, /output cut/u);
});

test("files are never programs: nothing in the folders starts, and scripts run through bash", { skip: SKIP }, async () => {
  const run = await world.go("cp /bin/echo /files/chat/e && chmod +x /files/chat/e && /files/chat/e hi 2>&1; printf 'echo via-bash' > /files/chat/s.sh && bash /files/chat/s.sh; rm -f /files/chat/e /files/chat/s.sh");
  assert.match(run.output, /\/files\/chat\/e: Permission denied\nvia-bash\n$/u);
});

test("a link made inside can't make the app serve a server file", { skip: SKIP }, async () => {
  await world.go("ln -s /etc/passwd /files/chat/p");
  await assert.rejects(world.store.existingFile(world.place, "/files/chat/p"), /isn't there/u);
});

test("the records' Database files are there to read and copy from, never to change (D-130)", { skip: SKIP }, async () => {
  const { go, dir, store, workspaceId } = world;
  await fs.writeFile(path.join(dir, "pic.png"), "picture");
  await store.writeRecordFile(workspaceId, { table: "graphics", record: "1", field: "picture" }, path.join(dir, "pic.png"), "pic.png");
  const run = await go("cat /files/db/tables/graphics/1/picture/pic.png; echo; cp /files/db/tables/graphics/1/picture/pic.png /files/chat/ && echo copied; rm /files/db/tables/graphics/1/picture/pic.png 2>&1; touch /files/db/x 2>&1");
  assert.match(run.output, /^picture\ncopied\n/u);
  assert.match(run.output, /pic\.png.*Read-only file system/u);
  assert.match(run.output, /\/files\/db\/x.*Read-only file system/u);
});

test("asked by another bot, the chat's and the home's folders are read-only", { skip: SKIP }, async () => {
  const run = await world.go("touch /files/chat/x 2>&1; touch /files/shared/x 2>&1; touch /files/bot/ok && echo bot-ok", { readOnly: ["chat", "shared"] });
  assert.match(run.output, /\/files\/chat\/x.*Read-only file system/u);
  assert.match(run.output, /\/files\/shared\/x.*Read-only file system/u);
  assert.match(run.output, /bot-ok/u);
});

// In a private chat its bot only reads /files/bot and /files/shared (D13): they're mounted read-only and the chat's
// own folder isn't. Widened (a card a person tapped), it writes in all three.
test("in a private chat the bot's and the home's folders are read-only, until widened", { skip: SKIP }, async () => {
  const { go, knex, store, shell, workspaceId, botId, userId } = world;
  await go("echo for-everyone > /files/bot/note.txt && echo the-home > /files/shared/note.txt");
  const secret = await seedChat(knex, { homeId: workspaceId, kind: "private", people: [userId], bots: [botId] });
  const privately = store.placeFor({ homeId: workspaceId, chatId: secret.id, chatKind: "private", botId });
  const goPrivately = (script, where = privately) => shell.start({ place: where, workspaceId, botId, chatBotId: secret.chatBotIds.get(botId), userId, why: "test", script });
  let run = await goPrivately("cat /files/bot/note.txt /files/shared/note.txt; touch /files/chat/ok && echo chat-ok; touch /files/bot/x 2>&1; touch /files/shared/x 2>&1");
  assert.match(run.output, /^for-everyone\nthe-home\nchat-ok\n/u);
  assert.match(run.output, /\/files\/bot\/x.*Read-only file system/u);
  assert.match(run.output, /\/files\/shared\/x.*Read-only file system/u);
  assert.deepEqual(run.changed, ["/files/chat/ok"]);
  run = await goPrivately("touch /files/bot/wide.txt /files/shared/wide.txt && echo wide-ok", store.widened(privately));
  assert.match(run.output, /wide-ok/u);
  assert.deepEqual([...run.changed].sort(), ["/files/bot/wide.txt", "/files/shared/wide.txt"]);
});

test("one command at a time per bot in a chat: two fired together run one after the other", { skip: SKIP }, async () => {
  // The first's second is the window in which the second would run beside it, were they not one at a time.
  const [first, second] = await Promise.all([world.go("sleep 1; date +%s%N"), world.go("date +%s%N")]);
  assert.deepEqual([first.status, second.status], ["done", "done"]);
  assert.ok(BigInt(second.output.trim()) > BigInt(first.output.trim()), "the second waited for the first");
});

// A long one carries on in the background once the reply has waited its 120 s for it, and then new ones are refused
// until it ends. It ends when the test has checked it, by a file written from outside.
test("a long command carries on in the background, refusing others until it ends, and its end is told", { skip: SKIP }, async (context) => {
  const { go: run, shell, store, place, inHome, workspaceId } = world;
  const ended = [];
  context.after(shell.onEnd((run) => ended.push(run)));
  const clock = moduleClock(context, SHELL);
  const go = async () => fs.writeFile(path.join((await store.prepare(place)).bot, "go"), "");
  // However the test ends, the command does too, so the next tests' commands get their turn.
  context.after(async () => {
    if (!ended.length) await go();
    if ((await started).status === "running") await until(() => ended.length);
  });
  const started = run("until [ -e /files/bot/go ]; do sleep 0.1; done; rm /files/bot/go; echo late > /files/bot/late.txt");
  assert.deepEqual(await clock.passTimeout(LIMITS.foregroundSeconds * 1000), [], "the reply waits 120 s for it");
  const running = await started;
  assert.deepEqual([running.status, running.note], ["running", "Still running after 120 s, so it carries on in the background (up to 30 minutes). " +
    "You'll be woken in this chat when it ends; check_command shows its progress."]);
  assert.equal((await run("true")).status, "busy");
  assert.equal((await shell.check(running.run, inHome(workspaceId))).status, "running");
  await go();
  await until(() => ended.length);
  assert.deepEqual(ended.map((row) => [row.status, row.changed]), [["done", ["/files/bot/late.txt"]]]);
  assert.equal((await shell.check(running.run, inHome(workspaceId))).status, "done");
  assert.deepEqual(await shell.check(running.run, inHome(Number(workspaceId) + 1000000)), { error: "There's no such command." });
});

// A computer's session: the bot's commands run in it, share its /tmp, show in its log, and keep their own time limit;
// the Terminal's command attaches to it; it ends with the computer.
test("in a computer's session, the bot's commands share its /tmp and log, keep their time limit, and the Terminal attaches", { skip: SKIP }, async (context) => {
  const { go, shell, chatBotId, place } = world;
  const session = await shell.attach({ key: chatBotId, place, label: "Shelly's commands" });
  context.after(() => shell.detach(chatBotId));
  assert.ok(session);
  assert.deepEqual(shell.terminalCommand(chatBotId).slice(-4), ["tmux", "attach", "-t", "main"]);
  let run = await go("echo kept > /tmp/kept.txt; echo first-run");
  assert.equal(run.status, "done", run.output);
  run = await go("cat /tmp/kept.txt; tmux ls | cut -d: -f1");
  assert.equal(run.output, "kept\nmain\n");
  // A whole output written after the session started is there at /runs, read-only.
  run = await go("seq 1 50000");
  assert.equal(run.truncated, true);
  const cut = run.run;
  run = await go(`tail -n 1 /runs/${cut}.log; touch /runs/x 2>&1`);
  assert.match(run.output, /^50000\n.*Read-only file system/u);
  // Its time limit is the sandbox's own, inside the session, in real time.
  run = await go("sleep 30", { maxSeconds: 2 });
  assert.deepEqual([run.status, run.stopped], ["failed", "It ran out of time (2 s)."]);
  run = await go("sed 's/\\x1b\\[[0-9;]*m//g' /tmp/bot.log");
  assert.match(run.output, /\$ test\nfirst-run\n\(exit 0\)/u);
  // The log under the Terminal's top pane stays small, even when a command reads it while it grows.
  run = await go("seq 1 300000");
  assert.equal(run.status, "done", run.output);
  run = await go("stat -c %s /tmp/bot.log");
  assert.ok(Number(run.output.trim()) < 3 * 1024 * 1024, run.output);
  run = await go("echo still-fine");
  assert.equal(run.output, "still-fine\n");
});

// The computer going to sleep doesn't stop a command running in its session: it finishes there, and the session ends
// after it.
test("a command running in a session when its computer sleeps finishes there, and the next starts fresh", { skip: SKIP }, async () => {
  const { go, shell, chatBotId, place, store } = world;
  assert.ok(await shell.attach({ key: chatBotId, place, label: "Shelly's commands" }));
  await go("echo kept > /tmp/kept.txt");
  const bot = (await store.prepare(place)).bot;
  // It says it has started, then waits for the computer to sleep: a file the test writes once it has.
  const sleeper = go("touch /files/bot/sleeper-started; until [ -e /files/bot/asleep ]; do sleep 0.1; done; rm /files/bot/asleep; cat /tmp/kept.txt; echo finished");
  await until(() => fs.access(path.join(bot, "sleeper-started")).then(() => true, () => false));
  await shell.detach(chatBotId);
  assert.equal(shell.terminalCommand(chatBotId), null);
  await fs.writeFile(path.join(bot, "asleep"), "");
  const run = await sleeper;
  assert.equal(run.status, "done", run.output);
  assert.equal(run.output, "kept\nfinished\n");
  assert.equal((await go("cat /tmp/kept.txt 2>&1")).output, "cat: /tmp/kept.txt: No such file or directory\n", "after the session ends, commands start fresh again");
});

test("a background run whose server stopped heartbeating is marked stopped, once, and its bot told", { skip: SKIP }, async (context) => {
  const { knex, shell, workspaceId, chatBotId } = world;
  const ended = [];
  context.after(shell.onEnd((run) => ended.push(run)));
  const [stale] = await knex("shell_runs").insert({ workspace_id: workspaceId, chat_bot_id: chatBotId, script: "sleep 999", server: "gone:1", background: true, heartbeat_at: knex.raw("now() - interval '5 minutes'") }).returning("id");
  await shell.sweep();
  await shell.sweep();
  assert.equal((await knex("shell_runs").where({ id: stale.id ?? stale }).first()).status, "stopped");
  assert.deepEqual(ended.map((row) => row.status), ["stopped"]);
});

/** A home of its own with bot Shelly in `chats` Public chats with the first user, and a command line on `meter`. */
async function ownHome(context, { slug, chats = 1, meter, limits = LIMITS }) {
  const knex = await connectTestDatabase();
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), `mercbot-${slug}-`));
  const userId = String((await knex("users").first())?.id);
  const [home] = await knex("workspaces").insert({ slug: `${slug}-${Date.now()}`, name: "Shell test", owner_user_id: userId, is_personal: false }).returning("id");
  const workspaceId = String(home.id ?? home);
  const [bot] = await knex("bots").insert({ made_by: userId, workspace_id: workspaceId, name: "Shelly", color: "#1E86FC" }).returning("id");
  const botId = String(bot.id ?? bot);
  const seats = [];
  for (let made = 0; made < chats; made += 1) seats.push(await seedChat(knex, { homeId: workspaceId, kind: "public", people: [userId], bots: [botId] }));
  context.after(async () => {
    await knex("workspaces").where({ id: workspaceId }).del();
    await knex.destroy();
    await fs.rm(dir, { recursive: true, force: true });
  });
  const store = createFileStore({ root: "", fallback: dir, ownStorage: async () => null, settle: async () => {}, explain: async () => {} });
  const { shell } = await startShell(knex, context, { store, limits, ...(meter ? { meter } : {}) });
  const placeOf = (chat) => store.placeFor({ homeId: workspaceId, chatId: chat.id, chatKind: "public", botId });
  const go = (chat, script) => shell.start({ place: placeOf(chat), workspaceId, botId, chatBotId: chat.chatBotIds.get(botId), userId, why: "test", script, maxSeconds: 60 });
  return { knex, workspaceId, botId, userId, chats: seats, store, shell, placeOf, go };
}

test("a command's computation is opened a block at a time: refused, none starts, and one running stops", { skip: SKIP }, async (context) => {
  // A home whose work is paused after its first two-second block: the next block isn't renewed. The heartbeat that
  // asks for it passes on a clock the test moves.
  const settled = [];
  let blocks = 0;
  let refused = false;
  const meter = {
    startComputation: async () => {
      if (refused) throw refuseWork("This home's work is paused.", { code: "work_paused" });
      return { blockSeconds: 2, renew: async () => (blocks += 1, false), settle: async (seconds) => settled.push(seconds) };
    }
  };
  const { knex, workspaceId, chats: [chat], shell, placeOf, botId, userId, go } = await ownHome(context, { slug: "shell-paused", meter });
  const clock = moduleClock(context, SHELL);
  const running = go(chat, "sleep 30; echo never");
  await until(() => [...clock.pending].some((timer) => timer.every === LIMITS.heartbeatSeconds * 1000));
  await clock.advance(LIMITS.heartbeatSeconds * 1000);
  const run = await running;
  assert.equal(run.status, "stopped", JSON.stringify(run));
  assert.equal(run.stopped, "It was stopped because its home's work is paused.");
  assert.equal(blocks, 1, "it stopped when the next block wasn't renewed");
  assert.equal(settled.length, 1, "what it ran is settled once");
  assert.ok(settled[0] < 10, `it ran ${settled[0]} s, not its thirty`);

  refused = true;
  const notStarted = await go(chat, "echo hello");
  assert.equal(notStarted.status, "unavailable");
  assert.equal(notStarted.error, "This home's work is paused.");
  assert.equal(await knex("shell_runs").where({ workspace_id: workspaceId, script: "echo hello" }).first(), undefined, "nothing started");
  // A command is always a bot's in a chat: without its seat, none starts.
  refused = false;
  await assert.rejects(shell.start({ place: placeOf(chat), workspaceId, botId, userId, why: "test", script: "echo nowhere" }), /chatBotId is needed/u);
  assert.equal(await knex("shell_runs").where({ workspace_id: workspaceId, script: "echo nowhere" }).first(), undefined);
});

test("a command waiting for a turn when its server shuts down never starts, and is told why", { skip: SKIP }, async (context) => {
  // The bot in two chats: two seats, whose commands don't wait for each other, only for this server's one turn.
  const { knex, workspaceId, chats: [first, second], store, shell, placeOf, go } = await ownHome(context, { slug: "shell-drain", chats: 2, limits: { ...LIMITS, perServer: 1 } });
  const running = go(first, "touch /files/chat/started; sleep 30");
  const started = path.join((await store.prepare(placeOf(first))).chat, "started");
  await until(() => fs.access(started).then(() => true, () => false));
  const waiting = go(second, "echo started > /files/chat/second.txt");
  // Its record is written before it waits for the turn.
  await until(() => knex("shell_runs").where({ workspace_id: workspaceId, script: "echo started > /files/chat/second.txt" }).first());
  await shell.drain();
  const [ran, queued] = await Promise.all([running, waiting]);
  assert.deepEqual([ran.status, ran.stopped], ["stopped", "It was stopped because its server shut down."]);
  assert.deepEqual([queued.status, queued.stopped, queued.output, queued.changed], ["stopped", "It was stopped because its server shut down.", "", []]);
  const secondFolder = (await store.prepare(placeOf(second))).chat;
  assert.deepEqual(await fs.readdir(secondFolder), [], "it never ran");
  const record = await knex("shell_runs").where({ id: queued.run }).first();
  assert.equal(record.status, "stopped", "its record says so");
});
