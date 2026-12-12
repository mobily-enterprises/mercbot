import assert from "node:assert/strict";
import test from "node:test";
import { buildCommandTools } from "../../packages/bots/src/server/commandTools.js";

// The command line's answers (D-47, D-48): a command in work another bot asked for (D-46) runs with the chat's and the
// home's files read-only, a cut result says where the whole output is, and read_command_output refuses a run that isn't
// a number or is still going. The files' shell is the edge, a stand-in answering as its start, check and commandOutput
// do for seat 3's runs.

/** Seat 3's command tools; `viaBot` for work another bot asked for. `started` keeps each shell.start's options. */
function commandTools({ viaBot = false, run = { status: "done", run: "7", exitCode: 0, output: "ok" }, found = null, checked = null } = {}) {
  const started = [];
  const files = {
    shell: {
      start: async (options) => (started.push(options), run),
      check: async () => checked,
      wholeOutputOf: async () => null
    },
    commandOutput: async (wanted, chatBotId) => (found && chatBotId === "3" ? { id: String(wanted), chatBotId, ...found } : null)
  };
  const tools = buildCommandTools({
    files, place: {}, homeId: "1", botId: "2", chatBotId: "3", userId: "4", viaBot,
    before: [], attempted: [], saved: new Set(), call: {},
    integrations: { connections: { github: { ready: () => false } } }, githubRepos: {}, botName: "Ada", after: []
  });
  return { tools, started };
}

test("a command in work another bot asked for runs with the chat's and the home's files read-only", async () => {
  const { tools, started } = commandTools({ viaBot: true });
  await tools.runCommand.execute({ why: "List the files", script: "ls" }, {});
  assert.deepEqual(started[0].readOnly, ["chat", "shared"]);
});

test("a command the person asked for runs with nothing read-only", async () => {
  const { tools, started } = commandTools();
  await tools.runCommand.execute({ why: "List the files", script: "ls" }, {});
  assert.deepEqual(started[0].readOnly, []);
});

test("a command whose output was cut says where the whole of it is", async () => {
  const { tools } = commandTools({ run: { status: "done", run: "7", exitCode: 0, output: "line 1", truncated: true } });
  const result = await tools.runCommand.execute({ why: "Print the log", script: "cat big.log" }, {});
  assert.equal(result.wholeOutput,
    "The output was cut. All of it is in /runs/7.log on your command line (grep, tail and sed work on it), or read it in parts with read_command_output, run 7.");
});

test("a check of a command whose output so far was cut says where the whole of it is", async () => {
  const { tools } = commandTools({ found: { status: "running", output: "" }, checked: { status: "running", output: "frame 12", truncated: true } });
  assert.deepEqual(await tools.checkCommand.execute({ run: "41" }), {
    status: "running",
    output: "frame 12",
    truncated: true,
    wholeOutput: "The output was cut. All of it is in /runs/41.log on your command line (grep, tail and sed work on it), or read it in parts with read_command_output, run 41."
  });
});

test("a command whose output wasn't cut has no pointer to the whole of it", async () => {
  const { tools } = commandTools();
  assert.deepEqual(await tools.runCommand.execute({ why: "List the files", script: "ls" }, {}), { status: "done", run: "7", exitCode: 0, output: "ok" });
});

test("read_command_output asks for the run's number when given anything else", async () => {
  const { tools } = commandTools({ found: { status: "done", output: "" } });
  assert.deepEqual(await tools.readCommandOutput.execute({ run: "abc" }), { error: "Give the run number from run_command or check_command." });
});

test("read_command_output of a command still running says to check on it instead", async () => {
  const { tools } = commandTools({ found: { status: "running", output: "frame 12" } });
  assert.deepEqual(await tools.readCommandOutput.execute({ run: "41" }), { error: "It's still running; check_command shows its output so far." });
});
