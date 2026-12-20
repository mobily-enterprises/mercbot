import assert from "node:assert/strict";
import test from "node:test";
import { ACTIONS } from "../../packages/bots/src/server/botActions.js";
import { createApprovals } from "../../packages/bots/src/server/approvals.js";
import { buildTools } from "../../packages/bots/src/server/botTools.js";
import { buildCommandTools } from "../../packages/bots/src/server/commandTools.js";
import { turnDoubles } from "../support/botDoubles.mjs";

// The command line's answers (D-47, D-48): a command in work another bot asked for (D-46) runs with the chat's and the
// home's files read-only, a cut result says where the whole output is, and read_command_output refuses a run that isn't
// a number or is still going; and the person's own Always ask rules stop a command for their OK, its card running it once
// they say yes. The files' shell is the edge, a stand-in answering as its start, check and commandOutput do for seat 3's
// runs; the rule matcher (an AI call) is a stand-in matching a rule about deleting to an action that names a deletion.

/** Seat 3's command tools; `viaBot` for work another bot asked for. `started` keeps each shell.start's options. */
function commandTools({ viaBot = false, run = { status: "done", run: "7", exitCode: 0, output: "ok" }, found = null, checked = null, sizes = {} } = {}) {
  const started = [];
  const files = {
    // The files a command changed, as the store finds them: their sizes, or gone.
    store: {
      existingFiles: async (_place, paths) => paths.map((path) => (path in sizes ? { path, file: { stat: { size: sizes[path] } } } : { path, error: new Error("gone") }))
    },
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
    integrations: { connections: { github: { ready: () => false } } }, githubRepos: {}, botName: "Ada", after: [],
    waitsForOk: async () => null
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

// Bug 100: a bot said its GIF was "326 KB" (its bytes over 1,000) where its file card said 318 KB (over 1,024). A
// command's answer gives each file it changed with its size as the file's card shows it, for the bot to say.
test("a command's answer gives each file it changed with its size as its card shows it", async () => {
  const { tools } = commandTools({
    run: { status: "done", run: "7", exitCode: 0, output: "", changed: ["/files/chat/cat.gif", "/files/chat/notes.txt", "/files/chat/gone.txt"] },
    sizes: { "/files/chat/cat.gif": 326_000, "/files/chat/notes.txt": 12 }
  });
  assert.deepEqual((await tools.runCommand.execute({ why: "Make a GIF", script: "ffmpeg -i in.mp4 cat.gif" }, {})).changed, [
    { path: "/files/chat/cat.gif", size: "318 KB" },
    { path: "/files/chat/notes.txt", size: "12 B" },
    { path: "/files/chat/gone.txt" }
  ]);
  assert.ok(tools.runCommand.description.includes("Its answer's changed lists each file it changed with its size as the file's card shows it: " +
    "give a file's name and size as listed there, never your own sum of its bytes."), "the bot is told to say them so");
});

test("read_command_output asks for the run's number when given anything else", async () => {
  const { tools } = commandTools({ found: { status: "done", output: "" } });
  assert.deepEqual(await tools.readCommandOutput.execute({ run: "abc" }), { error: "Give the run number from run_command or check_command." });
});

test("read_command_output of a command still running says to check on it instead", async () => {
  const { tools } = commandTools({ found: { status: "running", output: "frame 12" } });
  assert.deepEqual(await tools.readCommandOutput.execute({ run: "41" }), { error: "It's still running; check_command shows its output so far." });
});

// Bot 3's turn for person 7 in its private chat 5 of home 1, its seat there 11.
const SEAT = Object.freeze({ id: "3", workspace_id: "1", user_id: "7", chat_id: "5", chat_bot_id: "11", chat: { id: "5", kind: "private" } });
const DELETING = Object.freeze({ why: "Deleting fridge-note.txt", script: "rm /files/chat/fridge-note.txt" });

/**
 * A turn's tools for person 7, whose approval rules are `rules` (auto-review on), over a shell stand-in keeping each
 * start's options in `started`. The matcher reads each action as described, keeping it in `described`.
 */
function turnWithRules(rules) {
  const started = [];
  const described = [];
  const approvals = createApprovals({
    policies: { policy: async () => ({ autoReview: true, rules }) },
    match: async (given, action) => (described.push(action), given.filter((rule) => /delet/iu.test(rule.action) && /delet/iu.test(action)))
  });
  const shell = { available: () => true, start: async (options) => (started.push(options), { status: "done", run: "7", exitCode: 0, output: "" }) };
  const turn = buildTools(turnDoubles({ approvals, computer: null, seat: SEAT, files: { shell } }));
  return { turn, started, described };
}

test("a command an Always ask rule matches waits for the person's OK on a card, and nothing runs", async () => {
  const { turn, started, described } = turnWithRules([{ id: "r1", action: "Deleting any file", behaviour: "ask" }]);
  assert.deepEqual(await turn.tools.runCommand.execute({ ...DELETING }, {}), {
    status: "waiting_for_approval",
    note: "Nothing has been done yet. The user has a card to approve or decline it; tell them briefly what you'd do and that it's waiting for their OK."
  });
  assert.deepEqual(started, [], "nothing ran");
  assert.deepEqual(described, ["run a command on its computer: Deleting fridge-note.txt. The script: rm /files/chat/fridge-note.txt"]);
  assert.deepEqual(turn.after.map((card) => [card.body.question, card.body.action]), [
    ["Shall I run this command (Deleting fridge-note.txt)? \"rm /files/chat/fridge-note.txt\"", { id: "run_command", args: { ...DELETING } }]
  ]);
});

test("a command runs at once for a person without rules, as auto-review never asks about commands", async () => {
  const { turn, started } = turnWithRules([]);
  assert.equal((await turn.tools.runCommand.execute({ ...DELETING }, {})).status, "done");
  assert.deepEqual(started.map((options) => [options.why, options.script, options.readOnly]), [["Deleting fridge-note.txt", "rm /files/chat/fridge-note.txt", []]]);
  assert.deepEqual(turn.after, [], "no card");
});

test("a command's card, once the person says yes, runs the command as the bot's seat and says how it ended", async () => {
  const started = [];
  const files = { shell: { available: () => true, start: async (options) => (started.push(options), { status: "done", run: "9", exitCode: 0, output: "removed" }) } };
  const place = { homeId: "1", chatId: "5", chatKind: "private", botId: "3" };
  const said = await ACTIONS.run_command.run({ files, place, botId: "3", chatBotId: "11", userId: "7", call: {} }, { ...DELETING });
  assert.deepEqual(started, [{
    place, workspaceId: "1", botId: "3", chatBotId: "11", userId: "7", why: "Deleting fridge-note.txt", script: "rm /files/chat/fridge-note.txt", readOnly: []
  }]);
  assert.deepEqual(said.body, {
    text: "Ran a command: Deleting fridge-note.txt",
    icon: "command",
    commands: [{ why: "Deleting fridge-note.txt", script: "rm /files/chat/fridge-note.txt", output: "removed", exitCode: 0, run: "9", running: false }],
    detail: "Ran the command the person said yes to: Deleting fridge-note.txt. It ended with exit code 0. Its output: removed"
  });
});

test("a command's card asked in work another bot asked for runs it with the chat's and the home's files read-only", async () => {
  const started = [];
  const files = { shell: { available: () => true, start: async (options) => (started.push(options), { status: "done", run: "9", exitCode: 0, output: "" }) } };
  await ACTIONS.run_command.run({ files, place: { homeId: "1" }, botId: "3", chatBotId: "11", userId: "7", call: {} }, { ...DELETING, onlyReads: true });
  assert.deepEqual(started[0].readOnly, ["chat", "shared"]);
});
