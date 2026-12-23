import assert from "node:assert/strict";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { createCodingRuns } from "../../packages/computer/src/server/codingRuns.js";
import { tempFolder } from "../support/tempFolder.mjs";

// How a coding run (D-77, codingRuns.js) keeps its output and says how it ended. The sandbox is a stand-in the test
// drives: what the tool prints goes to the run as the sandbox's output would, and the test ends the run as the sandbox
// would, with its exit code and why it was killed. tests/server/codingHandoff.test.js runs a stand-in tool; the real
// sandbox's kills are tests/server/toolbox/codingSandbox.toolbox.js's.

/** A computer with Codex signed in, its browser profile in a folder of the test's own. */
async function signedIn(context) {
  const profile = await tempFolder(context, "mb-coding-endings-");
  await mkdir(path.join(profile, ".coding", ".codex"), { recursive: true });
  await writeFile(path.join(profile, ".coding", ".codex", "auth.json"), "{}");
  return { computerId: "21", profile };
}

/**
 * Coding runs on a stand-in sandbox: `print(text)` is the tool's output, `end(result)` ends the run as its sandbox would.
 * `log` is the file the run's window follows, and `window` the command that shows it; `ended` gets what the bot is
 * told as each run ends.
 */
function standInSandbox(log = null, window = () => null) {
  const ended = [];
  let job = null;
  const runs = createCodingRuns({
    sandbox: async (_computer, request) => {
      let finish;
      const done = new Promise((resolve) => {
        finish = resolve;
      });
      job = { print: request.onOutput, end: finish };
      return { done, kill: async () => {} };
    },
    window,
    shared: (_computerId, name) => (log ? { file: log, inside: `/io/${name}` } : null),
    installed: () => true,
    ended: async (_computerId, run) => {
      ended.push(run);
    }
  });
  const start = (computer) => runs.start(computer, { tool: "codex", folder: "/files/chat/app", brief: "Make the tests pass." });
  /** The run ends with `result`; resolves once the bot has been told. */
  const end = async (computer, result) => {
    job.end(result);
    await computer.coding.finished;
  };
  return { runs, ended, start, print: (text) => job.print(text), end };
}

/**
 * `file` once it holds at least `size` bytes: the run's log is opened and written as its output comes, and finishes
 * being written a moment after the run has ended. Read as it is after ten seconds without.
 */
async function written(file, size) {
  for (const giveUpAt = Date.now() + 10_000; Date.now() < giveUpAt;) {
    if (((await stat(file).catch(() => null))?.size ?? 0) >= size) break;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  return readFile(file, "utf8");
}

const NOTE = "\n(The rest isn't shown here; the bot reads how it ends.)\n";
const LOG_BYTES = 4 * 1024 * 1024;
// A line of output, 1 KiB with its line end; the log holds exactly 4,096 of them.
const line = (at) => `${`line ${at} `.padEnd(1023, ".")}\n`;

test("a run's window shows its output up to 4 MB, then says the rest isn't shown", async (context) => {
  const computer = await signedIn(context);
  const log = path.join(computer.profile, "coding.log");
  const sandbox = standInSandbox(log);
  await sandbox.start(computer);
  const lines = Array.from({ length: LOG_BYTES / 1024 + 1 }, (_, at) => line(at));
  for (const text of lines) sandbox.print(text);
  await sandbox.end(computer, { exitCode: 0, killed: null });
  const expected = `${lines.slice(0, -1).join("")}${NOTE}`;
  const shown = await written(log, Buffer.byteLength(expected));
  assert.equal(shown.length, expected.length);
  assert.equal(shown.slice(-2048), expected.slice(-2048), "the last line up to 4 MB, then the note, and not the line after");
  assert.equal(shown === expected, true, "every line up to 4 MB, as printed");
});

test("a run keeps the last 20,000 characters of its output", async (context) => {
  const computer = await signedIn(context);
  const sandbox = standInSandbox();
  await sandbox.start(computer);
  const lines = Array.from({ length: 30 }, (_, at) => line(at));
  for (const text of lines) sandbox.print(text);
  await sandbox.end(computer, { exitCode: 0, killed: null });
  assert.equal(computer.coding.output, lines.join("").slice(-20000));
});

test("the bot is told the last 4,000 characters of a run's output, as it ends and when it asks", async (context) => {
  const computer = await signedIn(context);
  const sandbox = standInSandbox();
  await sandbox.start(computer);
  const lines = Array.from({ length: 30 }, (_, at) => line(at));
  for (const text of lines) sandbox.print(text);
  await sandbox.end(computer, { exitCode: 0, killed: null });
  const last = lines.join("").slice(-4000);
  assert.equal(sandbox.ended[0].output, last, "as it ends");
  assert.equal(sandbox.runs.status(computer).run.output, last, "when it asks");
});

test("a run whose sandbox wasn't given exactly its folder failed, and says it didn't start", async (context) => {
  const computer = await signedIn(context);
  const sandbox = standInSandbox();
  await sandbox.start(computer);
  await sandbox.end(computer, { exitCode: 137, killed: "folders" });
  const [run] = sandbox.ended;
  assert.deepEqual([run.status, run.exitCode, run.output], ["failed", 137, "\n(It didn't start: its folder changed as it was starting, so nothing ran.)"]);
});

test("a run stopped for using too much memory is stopped, and says so after its output", async (context) => {
  const computer = await signedIn(context);
  const sandbox = standInSandbox();
  await sandbox.start(computer);
  sandbox.print("Building the project\n");
  await sandbox.end(computer, { exitCode: 137, killed: "memory" });
  const [run] = sandbox.ended;
  assert.deepEqual([run.status, run.exitCode, run.output], ["stopped", 137, "Building the project\n\n(Stopped: it used more memory than a coding run may.)"]);
});

test("a run's window that ends with an error is logged, never left unhandled", async (context) => {
  const computer = await signedIn(context);
  const unhandled = [];
  const onUnhandled = (reason) => unhandled.push(reason);
  process.on("unhandledRejection", onUnhandled);
  context.after(() => process.removeListener("unhandledRejection", onUnhandled));
  const warned = context.mock.method(console, "warn", () => {});
  // The window ends as one put away when its computer sleeps does: not well, having written nothing.
  const sandbox = standInSandbox(path.join(computer.profile, "coding.log"), () => ["/bin/sh", "-c", "exit 3"]);
  await sandbox.start(computer);
  const [window] = computer.opened;
  if (window.exitCode === null) await new Promise((resolve) => window.once("close", resolve));
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.deepEqual(unhandled, []);
  assert.deepEqual(warned.mock.calls.map((call) => call.arguments[0]), ["An app didn't start on computer 21's desktop (code 3): "]);
  await sandbox.end(computer, { exitCode: 0, killed: null });
});
