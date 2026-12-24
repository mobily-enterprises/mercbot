// jskit-test: by-name - runs the bots' real sandboxes (gVisor, rclone, office apps), so only test:toolbox runs it
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { execFile } from "node:child_process";
import { after, before, describe, test } from "node:test";
import { promisify } from "node:util";
import { appsHome, appsParts } from "../../support/appsHome.mjs";
import { seedChat } from "../../support/chatFixtures.mjs";
import { cleanupStack } from "../../support/cleanupStack.mjs";
import { moduleClock } from "../../support/moduleClock.mjs";
import { startShell } from "../../support/ownedHandles.mjs";
import { fileStoreIn, tempFolder } from "../../support/tempFolder.mjs";
import { connectTestDatabase } from "../../support/testDatabase.mjs";
import { createDatabaseReads } from "../../../packages/files/src/server/databaseReads.js";
import { toolboxRoot } from "../../../packages/files/src/server/gvisor.js";
import { programEnv } from "../../../packages/files/src/server/programEnv.js";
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

const SKIP = toolboxSkip(["gvisor"]);
const SHELL = "packages/files/src/server/shell.js";
const SANDBOX = "packages/files/src/server/gvisor.js";

/**
 * Waits, a turn of the event loop at a time, until `check()` holds: for something the code under test does next. Past
 * 15 seconds it fails saying what never came (`why`), rather than spinning until the runner's own limit.
 */
async function until(check, why) {
  const deadline = Date.now() + 15_000;
  while (!(await check())) {
    assert.ok(Date.now() < deadline, why);
    await new Promise((resolve) => setImmediate(resolve));
  }
}

/** A home with bot Shelly in a Public chat with the first user, its folders and its command line, which the file's tests share. */
let world = null;
const teardown = [];
before(async () => {
  if (SKIP) return;
  const knex = await connectTestDatabase();
  teardown.push(() => knex.destroy());
  const dir = await tempFolder({ after: (work) => teardown.push(work) }, "mercbot-shell-test-");
  const userId = String((await knex("users").orderBy("id").first())?.id);
  const [home] = await knex("workspaces").insert({ slug: `shell-${Date.now()}`, name: "Shell test", owner_user_id: userId, is_personal: false }).returning("id");
  const workspaceId = String(home.id);
  teardown.push(() => knex("workspaces").where({ id: workspaceId }).del());
  const [bot] = await knex("bots").insert({ made_by: userId, workspace_id: workspaceId, name: "Shelly", color: "#1E86FC" }).returning("id");
  const botId = String(bot.id);
  const chat = await seedChat(knex, { homeId: workspaceId, kind: "public", people: [userId], bots: [botId] });
  const chatBotId = chat.chatBotIds.get(botId);
  const store = fileStoreIn(dir);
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

test("a command has no network of its own", { skip: SKIP }, async () => {
  const run = await world.go("python3 -c 'import socket; socket.create_connection((\"192.0.2.1\", 80), 3)' 2>&1 | tail -1");
  assert.equal(run.output, "OSError: [Errno 101] Network is unreachable\n");
});

test("a command sees the toolbox's own system folders and none of the server's files", { skip: SKIP }, async () => {
  const { go, dir } = world;
  const run = await go("ls -A /var/lib; ls -A /home; ls " + JSON.stringify(dir) + " 2>&1");
  // /var/lib is the toolbox's (scripts/build-toolbox.sh), /home is empty there, and the server's folders aren't there.
  const toolboxVarLib = (await fs.readdir(path.join(toolboxRoot(process.env), "var", "lib"))).sort();
  assert.equal(run.output, `${toolboxVarLib.join("\n")}\nls: cannot access '${dir}': No such file or directory\n`);
});

test("a command has only its own variables, with the gateway's proxy", { skip: SKIP }, async () => {
  const run = await world.go("env | cut -d= -f1 | sort | tr '\\n' ' '");
  // Its own variables, with the gateway's proxy (D-126).
  assert.equal(run.output.trim(), "ALL_PROXY GIT_SSH_COMMAND HOME HTTPS_PROXY HTTP_PROXY LANG LC_ALL MPLBACKEND NODE_USE_ENV_PROXY NO_PROXY " +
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
  const whole = Array.from({ length: 50000 }, (_, at) => `${at + 1}\n`).join("");
  assert.equal(run.truncated, true);
  // Its first and last 8,000 characters, with the note between them.
  assert.equal(run.output, `${whole.slice(0, LIMITS.outputHead)}\n… (output cut) …\n${whole.slice(-LIMITS.outputTail)}`);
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

// A command's Database files are its reader's (D-130 amended 2026-12-23): a home whose owner Ann made a managers-only
// table (staff, D-138), a personal one (journal, D-145) and one everyone reads (posters), each with a record's file, and
// a command run for Ben, a member, in a chat of his. The covers are the real sandbox's mounts.
test("a command sees a table everyone reads, and neither a managers-only table's files nor another person's own record's", { skip: SKIP }, async (context) => {
  const cleanup = cleanupStack(context);
  const home = await appsHome(cleanup, { slug: "shell-db-covers" });
  const benId = String((await home.knex("users").orderBy("id").offset(1).first()).id);
  await home.knex("workspace_memberships").insert([
    { workspace_id: home.workspaceId, user_id: home.userId, role_sid: "owner", status: "active" },
    { workspace_id: home.workspaceId, user_id: benId, role_sid: "member", status: "active" }
  ]);
  const dir = await tempFolder(cleanup, "mercbot-shell-db-covers-");
  const store = fileStoreIn(dir);
  const { registry, gate } = appsParts(home, {
    context,
    recordFiles: {
      write: store.writeRecordFile,
      remove: store.removeRecordFile,
      real: async (homeId, virtualPath) => (await store.existingFile(store.gateChecked(store.homePlace(homeId)), virtualPath)).real
    }
  });
  store.useDatabaseReads(createDatabaseReads({ gate, registry, systemContext: () => home.systemContext }));
  const ann = { options: home.options, actor: { type: "person", id: home.userId, name: "Ann" }, via: { kind: "data" } };
  const benOptions = home.memberOptions(benId, home.workspace);
  await registry.createTable(ann.actor, { key: "journal", label: "Journal", personal: true, fields: [{ key: "title", type: "text" }, { key: "note", type: "file" }] }, home.options);
  await registry.createTable(ann.actor, { key: "staff", label: "Staff details", access: "managers", fields: [{ key: "name", type: "text" }, { key: "contract", type: "file" }] }, home.options);
  await registry.createTable(ann.actor, { key: "posters", label: "Posters", fields: [{ key: "title", type: "text" }, { key: "sheet", type: "file" }] }, home.options);
  const attach = async (table, field, name, text) => {
    const record = await gate.create(ann, table, table === "staff" ? { name } : { title: name });
    await fs.writeFile(path.join(dir, name), text);
    const fieldId = (await registry.loadTables(home.options)).find((entry) => entry.key === table).fields.find((entry) => entry.key === field).id;
    return (await gate.attachFile(ann, table, record.id, field, { source: path.join(dir, name), name, type: "text/plain" }))[fieldId].path;
  };
  const annNote = await attach("journal", "note", "ann.txt", "Ann's own note");
  const contract = await attach("staff", "contract", "contract.txt", "Pay: 90,000");
  const poster = await attach("posters", "sheet", "poster.txt", "Everyone's poster");
  const [bot] = await home.knex("bots").insert({ made_by: home.userId, workspace_id: home.workspaceId, name: "Shelly", color: "#1E86FC" }).returning("id");
  const botId = String(bot.id);
  const chat = await seedChat(home.knex, { homeId: home.workspaceId, kind: "public", people: [benId], bots: [botId] });
  const { shell } = await startShell(home.knex, cleanup, { store });
  const asBen = async () => ({ options: benOptions, actor: { type: "person", id: benId, name: "Ben" } });
  const place = store.readsAs(store.placeFor({ homeId: home.workspaceId, chatId: chat.id, chatKind: "public", botId }), asBen);
  const run = await shell.start({
    place, workspaceId: String(home.workspaceId), botId, chatBotId: chat.chatBotIds.get(botId), userId: benId, why: "test",
    script: `cat ${poster}; echo; ls -A /files/db/tables; ls -A /files/db/tables/staff /files/db/tables/journal; cat ${contract} ${annNote} 2>&1; echo end`
  });
  assert.equal(run.status, "done", run.output);
  assert.equal(run.output, [
    "Everyone's poster",
    "journal", "posters", "staff",
    "/files/db/tables/journal:", "", "/files/db/tables/staff:",
    `cat: ${contract}: No such file or directory`,
    `cat: ${annNote}: No such file or directory`,
    "end",
    ""
  ].join("\n"));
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
  const { go, knex, workspaceId, store, place } = world;
  const bot = (await store.prepare(place)).bot;
  // The first says it has started, then waits for a file the test writes once it has seen the second not start.
  const first = go("touch /files/bot/first-started; until [ -e /files/bot/first-go ]; do sleep 0.1; done; rm /files/bot/first-go /files/bot/first-started; date +%s%N");
  await until(() => fs.access(path.join(bot, "first-started")).then(() => true, () => false), "the first command never started");
  const secondScript = `date +%s%N # ${Date.now()}`;
  const second = go(secondScript);
  // The window proves the second does NOT start while the first runs: beside it, its record would be written at once
  // (shell_runs, before its sandbox starts).
  // jskit-test: fixed-wait - the window in which the second command must not start
  await new Promise((resolve) => setTimeout(resolve, 1000));
  assert.equal(await knex("shell_runs").where({ workspace_id: workspaceId, script: secondScript }).first(), undefined, "the second waits for the first");
  await fs.writeFile(path.join(bot, "first-go"), "");
  const [ran, waited] = await Promise.all([first, second]);
  assert.deepEqual([ran.status, waited.status], ["done", "done"]);
  assert.ok(BigInt(waited.output.trim()) > BigInt(ran.output.trim()), "the second ran after the first");
});

// A long one carries on in the background once the reply has waited its 120 s for it, and then new ones are refused
// until it ends. It ends when the test has checked it, by a file written from outside.
test("a long command carries on in the background, refusing others until it ends, and its end is told", { skip: SKIP }, async (context) => {
  const { go: run, shell, store, place, inHome, workspaceId } = world;
  const ended = [];
  const clock = moduleClock(context, SHELL);
  const go = async () => fs.writeFile(path.join((await store.prepare(place)).bot, "go"), "");
  // However the test ends, the command does too, so the next tests' commands get their turn: waited for before the
  // end handler below is taken away (after hooks run in the order they're added), or its end would never be heard.
  context.after(async () => {
    if (!ended.length) await go();
    if ((await started).status === "running") await until(() => ended.length, "the background run never ended");
  });
  context.after(shell.onEnd((run) => ended.push(run)));
  const started = run("until [ -e /files/bot/go ]; do sleep 0.1; done; rm /files/bot/go; echo late > /files/bot/late.txt");
  assert.deepEqual(await clock.passTimeout(LIMITS.foregroundSeconds * 1000), [], "the reply waits 120 s for it");
  const running = await started;
  assert.deepEqual([running.status, running.note], ["running", "Still running after 120 s, so it carries on in the background (up to 30 minutes). " +
    "You'll be woken in this chat when it ends; check_command shows its progress."]);
  // Asserted once the run has ended, so a wrong answer leaves no command running for the next tests.
  const busy = await run("true");
  assert.equal((await shell.check(running.run, inHome(workspaceId))).status, "running");
  await go();
  await until(() => ended.length, "the run never ended");
  assert.deepEqual(busy, {
    status: "busy",
    error: `A command is still running in the background in this chat (run ${running.run}). Use check_command to follow it, or wait for it to finish.`
  });
  assert.deepEqual(ended.map((row) => [row.status, row.changed]), [["done", ["/files/bot/late.txt"]]]);
  assert.equal((await shell.check(running.run, inHome(workspaceId))).status, "done");
  assert.deepEqual(await shell.check(running.run, inHome(Number(workspaceId) + 1000000)), { error: "There's no such command." });
});

// A computer's session: the bot's commands run in it, share its /tmp, show in its log, and keep their own time limit;
// the Terminal's command attaches to it; it ends with the computer. The file's tests share one session here.
describe("in a computer's session", { skip: SKIP }, () => {
  let session = null;
  before(async () => {
    if (SKIP) return;
    session = await world.shell.attach({ key: world.chatBotId, place: world.place, label: "Shelly's commands" });
  });
  after(async () => {
    if (!SKIP) await world.shell.detach(world.chatBotId);
  });

  /** The session's log under the Terminal's top pane, read from outside as the Terminal reads the session. */
  async function sessionLog(...command) {
    const [program, ...args] = world.shell.terminalCommand(world.chatBotId);
    const { stdout } = await promisify(execFile)(program, [...args.slice(0, -4), ...command], { env: programEnv(process.env), encoding: "latin1", maxBuffer: 8 * 1024 * 1024 });
    return stdout;
  }

  test("the computer's session is the chat bot's, and the Terminal attaches to its tmux", async () => {
    const { shell, chatBotId, place } = world;
    assert.deepEqual([session.key, session.asleep, session.running], [String(chatBotId), false, 0]);
    assert.equal(await shell.attach({ key: chatBotId, place, label: "Shelly's commands" }), session, "attached again, it's the same session");
    assert.deepEqual(shell.terminalCommand(chatBotId).slice(-4), ["tmux", "attach", "-t", "main"]);
  });

  test("the bot's commands share its /tmp and its tmux", async () => {
    const { go } = world;
    let run = await go("echo kept > /tmp/kept.txt");
    assert.equal(run.status, "done", run.output);
    run = await go("cat /tmp/kept.txt; tmux ls | cut -d: -f1");
    assert.equal(run.output, "kept\nmain\n");
  });

  test("a whole output cut for the bot is there at /runs, read-only", async () => {
    const { go } = world;
    let run = await go("seq 1 50000");
    assert.equal(run.truncated, true);
    run = await go(`tail -n 1 /runs/${run.run}.log; touch /runs/x 2>&1`);
    assert.equal(run.output, "50000\ntouch: cannot touch '/runs/x': Read-only file system\n");
  });

  test("a command keeps its own time limit, the sandbox's, in real time", async () => {
    const run = await world.go("sleep 30", { maxSeconds: 2 });
    assert.deepEqual([run.status, run.stopped], ["failed", "It ran out of time (2 s)."]);
  });

  test("the bot's commands show in the session's log", async () => {
    await world.go("echo first-run");
    // The log's last lines: the command before, and this one's own opening line.
    const run = await world.go("sed 's/\\x1b\\[[0-9;]*m//g' /tmp/bot.log | tail -n 5");
    assert.equal(run.output, "$ test\nfirst-run\n(exit 0)\n\n$ test\n");
  });

  test("the log under the Terminal's top pane takes at most 1 MB of one command, and starts again once past 1 MB", async () => {
    const { go } = world;
    // Each command's lines in the log: "\n\e[1;36m$ test\e[0m\n" before its output, "\e[2m(exit 0)\e[0m\n" after it.
    const [opening, closing] = ["\n\x1b[1;36m$ test\x1b[0m\n", "\x1b[2m(exit 0)\x1b[0m\n"];
    await go("true");
    const before = Number(await sessionLog("stat", "-c", "%s", "/tmp/bot.log"));
    assert.ok(before < 1024 * 1024, `the log (${before} bytes) is under 1 MB, so the next command doesn't start it again`);
    let run = await go("seq 1 300000");
    assert.equal(run.status, "done", run.output);
    assert.equal(Number(await sessionLog("stat", "-c", "%s", "/tmp/bot.log")), before + opening.length + 1024 * 1024 + closing.length);
    run = await go("echo still-fine");
    assert.equal(run.output, "still-fine\n");
    assert.equal(await sessionLog("cat", "/tmp/bot.log"), `${opening}still-fine\n${closing}`);
  });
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
  await until(() => fs.access(path.join(bot, "sleeper-started")).then(() => true, () => false), "the sleeper never started");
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
  assert.equal((await knex("shell_runs").where({ id: stale.id }).first()).status, "stopped");
  assert.deepEqual(ended.map((row) => row.status), ["stopped"]);
});

/** A home of its own with bot Shelly in `chats` Public chats with the first user, and a command line on `meter`. */
async function ownHome(context, { slug, chats = 1, meter, limits = LIMITS }) {
  const cleanup = cleanupStack(context);
  const knex = await connectTestDatabase();
  cleanup.after(() => knex.destroy());
  const store = fileStoreIn(await tempFolder(cleanup, `mercbot-${slug}-`));
  const userId = String((await knex("users").orderBy("id").first())?.id);
  const [home] = await knex("workspaces").insert({ slug: `${slug}-${Date.now()}`, name: "Shell test", owner_user_id: userId, is_personal: false }).returning("id");
  const workspaceId = String(home.id);
  cleanup.after(() => knex("workspaces").where({ id: workspaceId }).del());
  const [bot] = await knex("bots").insert({ made_by: userId, workspace_id: workspaceId, name: "Shelly", color: "#1E86FC" }).returning("id");
  const botId = String(bot.id);
  const seats = [];
  for (let made = 0; made < chats; made += 1) seats.push(await seedChat(knex, { homeId: workspaceId, kind: "public", people: [userId], bots: [botId] }));
  const { shell } = await startShell(knex, cleanup, { store, limits, ...(meter ? { meter } : {}) });
  const placeOf = (chat) => store.placeFor({ homeId: workspaceId, chatId: chat.id, chatKind: "public", botId });
  const go = (chat, script) => shell.start({ place: placeOf(chat), workspaceId, botId, chatBotId: chat.chatBotIds.get(botId), userId, why: "test", script, maxSeconds: 60 });
  return { knex, workspaceId, botId, userId, chats: seats, store, shell, placeOf, go };
}

/** A meter whose work is paused after its first two-second block (the next block isn't renewed), or refused. */
function pausingMeter() {
  const meter = { settled: [], blocks: 0, refused: false };
  meter.startComputation = async () => {
    if (meter.refused) throw refuseWork("This home's work is paused.", { code: "work_paused" });
    return { blockSeconds: 2, renew: async () => (meter.blocks += 1, false), settle: async (seconds) => meter.settled.push(seconds) };
  };
  return meter;
}

test("a command's computation is opened a block at a time: one running stops when its next block isn't renewed", { skip: SKIP }, async (context) => {
  // The heartbeat that asks for the next block passes on a clock the test moves.
  const meter = pausingMeter();
  const { chats: [chat], go } = await ownHome(context, { slug: "shell-paused", meter });
  const clock = moduleClock(context, SHELL);
  const running = go(chat, "sleep 30; echo never");
  await until(() => [...clock.pending].some((timer) => timer.every === LIMITS.heartbeatSeconds * 1000), "the heartbeat timer was never set");
  await clock.advance(LIMITS.heartbeatSeconds * 1000);
  const run = await running;
  assert.equal(run.status, "stopped", JSON.stringify(run));
  assert.equal(run.stopped, "It was stopped because its home's work is paused.");
  assert.equal(meter.blocks, 1, "it stopped when the next block wasn't renewed");
  assert.equal(meter.settled.length, 1, "what it ran is settled once");
  assert.ok(meter.settled[0] < 10, `it ran ${meter.settled[0]} s, not its thirty`);
});

test("a command's computation refused, none starts, and the bot is told why", { skip: SKIP }, async (context) => {
  const meter = pausingMeter();
  meter.refused = true;
  const { knex, workspaceId, chats: [chat], go } = await ownHome(context, { slug: "shell-refused", meter });
  const notStarted = await go(chat, "echo hello");
  assert.deepEqual([notStarted.status, notStarted.error], ["unavailable", "This home's work is paused."]);
  assert.equal(await knex("shell_runs").where({ workspace_id: workspaceId, script: "echo hello" }).first(), undefined, "nothing started");
});

test("a command is always a bot's in a chat: without its seat, none starts", { skip: SKIP }, async (context) => {
  const { knex, workspaceId, chats: [chat], shell, placeOf, botId, userId } = await ownHome(context, { slug: "shell-seatless" });
  await assert.rejects(shell.start({ place: placeOf(chat), workspaceId, botId, userId, why: "test", script: "echo nowhere" }), {
    message: "A command runs for a bot in a chat: chatBotId is needed."
  });
  assert.equal(await knex("shell_runs").where({ workspace_id: workspaceId, script: "echo nowhere" }).first(), undefined);
});

test("a command waiting for a turn when its server shuts down never starts, and is told why", { skip: SKIP }, async (context) => {
  // The bot in two chats: two seats, whose commands don't wait for each other, only for this server's one turn.
  const { knex, workspaceId, chats: [first, second], store, shell, placeOf, go } = await ownHome(context, { slug: "shell-drain", chats: 2, limits: { ...LIMITS, perServer: 1 } });
  const running = go(first, "touch /files/chat/started; sleep 30");
  const started = path.join((await store.prepare(placeOf(first))).chat, "started");
  await until(() => fs.access(started).then(() => true, () => false), "the first command never started");
  const waiting = go(second, "echo started > /files/chat/second.txt");
  // Its record is written before it waits for the turn.
  await until(() => knex("shell_runs").where({ workspace_id: workspaceId, script: "echo started > /files/chat/second.txt" }).first(), "the second command's run was never recorded");
  await shell.drain();
  const [ran, queued] = await Promise.all([running, waiting]);
  assert.deepEqual([ran.status, ran.stopped], ["stopped", "It was stopped because its server shut down."]);
  assert.deepEqual([queued.status, queued.stopped, queued.output, queued.changed], ["stopped", "It was stopped because its server shut down.", "", []]);
  const secondFolder = (await store.prepare(placeOf(second))).chat;
  assert.deepEqual(await fs.readdir(secondFolder), [], "it never ran");
  const record = await knex("shell_runs").where({ id: queued.run }).first();
  assert.equal(record.status, "stopped", "its record says so");
});
