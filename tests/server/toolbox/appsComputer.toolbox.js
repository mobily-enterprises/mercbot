// jskit-test: by-name - runs the bots' real sandboxes (gVisor, rclone, office apps), so only test:toolbox runs it
import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { appsHome, appsParts } from "../../support/appsHome.mjs";
import { cleanupStack } from "../../support/cleanupStack.mjs";
import { testServerEnv } from "../../support/testEnv.mjs";
import { startShell } from "../../support/ownedHandles.mjs";
import { fileStoreIn, tempFolder } from "../../support/tempFolder.mjs";
import { createScripts } from "../../../packages/apps/src/server/scripts.js";
import { moduleClock } from "../../support/moduleClock.mjs";
import { toolboxSkip } from "../../support/toolbox.mjs";

// Programs on the app's bot's computer (D-146): a button's or job's script runs a program with computer.run in the bots'
// own sandbox (gVisor, the toolbox), with the app's own files read-only beside its own, no internet, its own time limit
// and its computation recorded for the app's bot; never for a public app's visitor. What is refused before and around the
// run, which needs no sandbox (none on the server, too many programs a run), is appsComputerRefusals.integration.test.js's.
const SKIP = toolboxSkip(["gvisor"]);

const RUN = `async function main(input) {
  const result = await computer.run(input);
  return { exitCode: result.exitCode, output: result.output, timedOut: result.timedOut, files: result.files, kept: result.kept };
}`;
const TESTS = [{ name: "answers the run", input: { command: "true" }, computer: { run: { exitCode: 0, output: "", timedOut: false, files: {}, kept: {} } }, expect: { exitCode: 0, output: "", timedOut: false, files: {}, kept: {} } }];
// The home's main bot, as the bots' directory answers it: the app has no bot of its own.
const DIRECTORY = Object.freeze({ findBot: async () => null, liveMainBot: async () => ({ id: "41", name: "Main", color: "#1E86FC", shape: "cloud", archivedAt: null }) });

/**
 * A home with an app "Runner" whose button script runs what it's given on the computer, its definition's `computer`
 * being `computer`, published; with the real sandbox unless `programs` says otherwise. Answers `{ press, ... }`.
 */
async function runner(context, { computer = undefined, programs = "real", slug = "apps-computer" } = {}) {
  const cleanup = cleanupStack(context);
  const home = await appsHome(cleanup, { slug });
  let scripts = null;
  const store = fileStoreIn(await tempFolder(cleanup, "mercbot-computer-"));
  const parts = appsParts(home, {
    context,
    rules: () => scripts,
    recordFiles: {
      write: store.writeRecordFile,
      remove: store.removeRecordFile,
      real: async (homeId, virtualPath) => (await store.existingFile(store.homePlace(homeId), virtualPath)).real
    }
  });
  const metered = [];
  const meter = {
    startComputation: async (work) => ({ blockSeconds: 600, renew: async () => true, settle: async (seconds) => metered.push({ ...work, seconds }) })
  };
  const { programs: real } = await startShell(home.knex, cleanup, { store, meter });
  const { resources, repository, registry, gate, apps, systemContext, roleOf } = parts;
  scripts = createScripts({
    roleOf, resources, repository, systemContext, registry, gate, apps, env: testServerEnv({ APP_ENV: "test" }), directory: DIRECTORY,
    computer: () => (programs === "real" ? real : programs)
  });
  cleanup.after(() => scripts.close());
  const owner = { type: "person", id: String(home.userId), name: "Pat" };
  await apps.createApp(owner, { name: "Runner" }, home.options);
  const saved = await scripts.save(owner, "runner", { key: "run", kind: "action", summary: "Runs a program", code: RUN, tests: TESTS }, home.options);
  assert.deepEqual(saved.errors, []);
  const definition = { home: "main", screens: { main: { content: [{ type: "text", value: "Runner" }] } }, ...(computer ? { computer } : {}) };
  assert.deepEqual((await apps.saveDraft(owner, "runner", definition, "", home.options)).errors ?? [], []);
  await apps.publish(owner, "runner", {}, home.options);
  const app = await apps.find("runner", home.options);
  const press = (input, reach = null) => scripts.runNamed("action", app.id, "run", input, { kind: "button" }, reach, home.options);
  return { home, app, apps, gate, registry, owner, press, metered, scripts };
}

test("a button's script runs a program on the computer and reads its output, exit code and the files it brings back", { skip: SKIP }, async (context) => {
  const { press, metered, home } = await runner(context);
  const program = "import sys\nprint('hello', 2 * 3)\nopen('out.txt', 'w').write('written by the program')\nsys.exit(3)\n";
  const result = await press({ command: "python3 main.py", files: { "main.py": program }, bring: ["out.txt", "missing.txt"] });
  assert.deepEqual(result, { exitCode: 3, output: "hello 6\n", timedOut: false, files: { "out.txt": "written by the program", "missing.txt": null }, kept: {} });
  // Its computation is the home's main bot's (the app has none of its own), for the person who pressed.
  assert.deepEqual(metered.map(({ workspaceId, botId, userId }) => ({ workspaceId, botId, userId })), [{ workspaceId: home.workspaceId, botId: "41", userId: home.userId }]);
});

test("an app's own files are in its program's folder, read-only, beside the script's", { skip: SKIP }, async (context) => {
  const computer = { files: { "lib/helper.py": "def double(x):\n    return 2 * x\n", "check.js": "console.log('node says', 40 + 2);\n" } };
  const { press } = await runner(context, { computer, slug: "apps-computer-files" });
  const command = "python3 main.py; node check.js; echo changed >> lib/helper.py; rm -f check.js; cat lib/helper.py";
  const result = await press({ command, files: { "main.py": "from lib.helper import double\nprint('double', double(21))\n" } });
  assert.equal(result.exitCode, 0);
  assert.equal(result.output, [
    "double 42",
    "node says 42",
    "/bin/bash: line 1: lib/helper.py: Read-only file system",
    "rm: cannot remove 'check.js': Device or resource busy",
    "def double(x):",
    "    return 2 * x",
    ""
  ].join("\n"));
  await assert.rejects(press({ command: "true", files: { "check.js": "mine" } }), /check\.js is one of the app's own files, which a run can't replace/u);
});

// Probed without naming a real host: a TEST-NET address (RFC 5737), never routed anywhere, whose direct connection says
// whether there is a network at all, and a name under .invalid, which no resolver knows, whose lookup says whether there
// is a resolver to ask.
test("a program has no internet", { skip: SKIP }, async (context) => {
  const { press } = await runner(context, { slug: "apps-computer-offline" });
  const result = await press({
    command: [
      "python3 -c 'import socket; socket.create_connection((\"192.0.2.1\", 80), 3)' 2>&1 | tail -1",
      "python3 -c 'import socket; socket.getaddrinfo(\"mercbot.invalid\", 80)' 2>&1 | tail -1"
    ].join("\n")
  });
  // No route anywhere, and no resolver to ask ("Temporary failure", where a resolver would answer that no such name exists).
  assert.equal(result.output, "OSError: [Errno 101] Network is unreachable\nsocket.gaierror: [Errno -3] Temporary failure in name resolution\n");
});

test("a program past its time limit is stopped, and the script is told", { skip: SKIP }, async (context) => {
  const { press } = await runner(context, { slug: "apps-computer-time" });
  // The sandbox's time limit (gvisor.js) passes its 2 s on a clock the test moves, once the program's sandbox has it.
  const clock = moduleClock(context, "packages/files/src/server/gvisor.js");
  const pressed = press({ command: "sleep 30; echo late", seconds: 2 });
  const waiting = await clock.passTimeout(2000);
  // Were its limit later, the clock goes on, so the program still ends with the test.
  if (waiting.length) await clock.advance(60000).then(() => pressed.catch(() => {}));
  assert.deepEqual(waiting, [], "its time limit comes at 2 s");
  assert.deepEqual(await pressed, { exitCode: 137, output: "", timedOut: true, files: {}, kept: {} });
  await assert.rejects(press({ command: "true", seconds: 21 }), /seconds is 1 to 20 for a button/u);
});

test("a program reads a record's file and keeps what it writes in a record's file field", { skip: SKIP }, async (context) => {
  const { press, gate, registry, owner, home } = await runner(context, { slug: "apps-computer-records" });
  const ctx = home.ctx(owner);
  await registry.createTable(owner, { key: "books", fields: [{ key: "title", type: "text" }, { key: "file", type: "file" }, { key: "counts", type: "file" }] }, home.options);
  const book = await gate.create(ctx, "books", { title: "Seeds" });
  const source = path.join(await tempFolder(context, "mercbot-computer-book-"), "seeds.txt");
  await writeFile(source, "seeds sleep\nrain wakes seeds\n");
  await gate.attachFile(ctx, "books", book.id, "file", { source, name: "seeds.txt", type: "text/plain" });
  const result = await press({
    command: "wc -w < book.txt > counts.txt; cat counts.txt",
    recordFiles: { "book.txt": { table: "books", id: book.id, field: "file" } },
    keep: { "counts.txt": { table: "books", id: book.id, field: "counts" } }
  });
  assert.deepEqual([result.output, result.kept], ["5\n", { "counts.txt": { name: "counts.txt", size: 2 } }]);
  assert.equal(await readFile((await gate.recordFile(ctx, "books", book.id, "counts")).real, "utf8"), "5\n");
});

test("a public app's visitor never runs a program", { skip: SKIP }, async (context) => {
  const { press } = await runner(context, { slug: "apps-computer-visitor" });
  await assert.rejects(press({ command: "true" }, { visitor: { id: "v1" }, access: {} }), /a public app's visitors can't run them/u);
});
