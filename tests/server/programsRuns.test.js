import assert from "node:assert/strict";
import { chmod, mkdir, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { COMPUTATION_BLOCK_SECONDS } from "../../packages/account/src/server/meter.js";
import { createPrograms } from "../../packages/files/src/server/programs.js";
import { commandParts } from "../../packages/files/src/server/shell.js";
import { moduleClock } from "../support/moduleClock.mjs";
import { testServerEnv } from "../support/testEnv.mjs";
import { tempFolder } from "../support/tempFolder.mjs";

// How apps' programs (D-146) take turns on a server, end on its shutdown (D-19) and on a home's paused work (D-73), and
// what they may bring back and keep. The server's runsc is a stand-in that runs a program's command on this machine in
// its /work folder: "hold" stays up until the sandbox is killed, and "write NAME BYTES ..." leaves files of those sizes.
// Each run it starts is kept as a file in `started`. The programs' own waits (a turn, the meter's heartbeat) pass on a
// clock the test moves.
const PROGRAMS = "files/src/server/programs.js";

const STAND_IN_PROGRAM = `
import { readFileSync, truncateSync, writeFileSync } from "node:fs";
import path from "node:path";
const [config, started] = process.argv.slice(2);
const spec = JSON.parse(readFileSync(config, "utf8"));
const work = spec.mounts.find((mount) => mount.destination === "/work").source;
writeFileSync(path.join(started, String(process.pid)), "");
const [verb, ...sizes] = spec.process.args.at(-1).split(" ");
if (verb === "hold") setInterval(() => {}, 60000);
for (let at = 0; verb === "write" && at < sizes.length; at += 2) {
  writeFileSync(path.join(work, sizes[at]), "");
  truncateSync(path.join(work, sizes[at]), Number(sizes[at + 1]));
}
`;

/** A server with the stand-in runsc and the toolbox, its programs metered by `renew`'s answers; `settings` on top. */
async function server(context, { renew = async () => true, settings = {} } = {}) {
  const dir = await tempFolder(context, "mb-programs-runs-");
  const started = path.join(dir, "started");
  const toolbox = path.join(dir, "toolbox");
  await Promise.all([mkdir(started), mkdir(path.join(toolbox, "etc"), { recursive: true })]);
  await writeFile(path.join(toolbox, "etc", "mercbot-toolbox"), "");
  await writeFile(path.join(dir, "program.mjs"), STAND_IN_PROGRAM);
  const runsc = path.join(dir, "runsc");
  await writeFile(runsc, `#!/bin/sh
for arg do case "$arg" in run|delete|kill|events) verb="$arg"; break ;; esac; done
[ "$verb" = run ] || exit 0
for arg do [ "$previous" = --bundle ] && bundle="$arg"; previous="$arg"; done
exec '${process.execPath}' '${path.join(dir, "program.mjs")}' "$bundle/config.json" '${started}'
`);
  await chmod(runsc, 0o755);
  const meterCalls = [];
  const meter = {
    startComputation: async (who) => {
      meterCalls.push(["start", who]);
      return {
        blockSeconds: COMPUTATION_BLOCK_SECONDS,
        renew: async () => (meterCalls.push(["renew"]), renew()),
        settle: async (seconds) => meterCalls.push(["settle", seconds])
      };
    }
  };
  const env = testServerEnv({ MERCBOT_RUNSC: runsc, MERCBOT_TOOLBOX_DIR: toolbox, MERCBOT_TOOLS_DIR: path.join(dir, "tools"), MERCBOT_SANDBOX_USER: "", MERCBOT_TOOLBOX_STORE: "", ...settings });
  const programs = createPrograms({ env, meter, internet: { limits: commandParts.LIMITS.internet, forGateway: () => null } });
  context.after(() => programs.drain());
  /** Waits until the stand-in has started `count` programs: each writes its file as it starts. */
  async function startedRuns(count) {
    while ((await readdir(started)).length < count) await new Promise((resolve) => setImmediate(resolve));
  }
  const run = (request) => programs.run({ workspaceId: 3, botId: 7, userId: 5, seconds: 1800, ...request });
  return { programs, run, meterCalls, startedRuns };
}

test("a program past the server's 4 at once waits 30 seconds for a turn, then is refused as busy", async (context) => {
  const clock = moduleClock(context, PROGRAMS);
  const { run, meterCalls, startedRuns } = await server(context);
  for (let held = 0; held < 4; held += 1) void run({ command: "hold" });
  await startedRuns(4);
  let ended = false;
  const fifth = run({ command: "write out.json 2" }).finally(() => (ended = true));
  const refused = assert.rejects(fifth, { programRefusal: "busy", message: "The computer is busy with other apps' programs; try again in a moment." });

  assert.equal((await clock.passTimeout(29_999)).length, 1, "the fifth still waits for a turn");
  assert.equal(ended, false);
  await clock.advance(1);

  await refused;
  assert.deepEqual(meterCalls.filter(([call]) => call === "settle"), [["settle", 0]], "the fifth's block is settled at nothing");
});

test("MERCBOT_APP_RUNS sets how many programs run at once on a server", async (context) => {
  const clock = moduleClock(context, PROGRAMS);
  const { run, startedRuns } = await server(context, { settings: { MERCBOT_APP_RUNS: "1" } });
  void run({ command: "hold" });
  await startedRuns(1);
  const refused = assert.rejects(run({ command: "write out.json 2" }), { programRefusal: "busy", message: "The computer is busy with other apps' programs; try again in a moment." });

  await clock.passTimeout(30_000);

  await refused;
});

test("a program asked for once the server is shutting down is refused", async (context) => {
  const { programs, run, meterCalls } = await server(context);
  await programs.drain();

  await assert.rejects(run({ command: "write out.json 2" }), { programRefusal: "unavailable", message: "This server is shutting down; try again in a moment." });
  assert.deepEqual(meterCalls, []);
});

test("a program running when its server shuts down is stopped and told so", async (context) => {
  const { programs, run, startedRuns } = await server(context);
  const holding = run({ command: "hold" });
  await startedRuns(1);

  await programs.drain();
  const { seconds, ...result } = await holding;

  assert.equal(typeof seconds, "number");
  assert.deepEqual(result, { exitCode: 137, output: "", timedOut: false, stopped: "It was stopped because its server shut down.", files: {}, kept: {} });
});

test("a program whose home's block isn't renewed is stopped as its home's work is paused, renewed 40 seconds before its block ends", async (context) => {
  const clock = moduleClock(context, PROGRAMS, { dates: true });
  const { run, meterCalls, startedRuns } = await server(context, { renew: async () => false });
  const holding = run({ command: "hold" });
  await startedRuns(1);

  await clock.advance((COMPUTATION_BLOCK_SECONDS - 40) * 1000 - 1);
  assert.deepEqual(meterCalls.filter(([call]) => call === "renew"), [], "not renewed before its time");
  await clock.advance(1);
  const { seconds, ...result } = await holding;

  assert.deepEqual(meterCalls.filter(([call]) => call === "renew"), [["renew"]]);
  assert.deepEqual(result, { exitCode: 137, output: "", timedOut: false, stopped: "It was stopped because its home's work is paused.", files: {}, kept: {} });
  assert.deepEqual(meterCalls.at(-1), ["settle", seconds]);
});

test("files to bring back over 2 MB in all are refused", async (context) => {
  const { run } = await server(context);

  await assert.rejects(run({ command: `write a.json ${1024 * 1024} b.json ${1024 * 1024 + 1}`, bring: ["a.json", "b.json"] }), {
    programRefusal: "invalid",
    message: "the files to bring back are over 2 MB: keep a big one in a record's file instead"
  });
});

test("a file to keep over 25 MB is refused as too big to keep", async (context) => {
  const { run } = await server(context);
  const handed = [];

  await assert.rejects(run({ command: `write film.mp4 ${25 * 1024 * 1024 + 1}`, keep: { "film.mp4": async (file, size) => handed.push(size) } }), {
    programRefusal: "invalid",
    message: "film.mp4 is over 25 MB, too big to keep"
  });
  assert.deepEqual(handed, []);
});
