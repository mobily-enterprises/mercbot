import assert from "node:assert/strict";
import test from "node:test";
import { buildCommandTools } from "../../packages/bots/src/server/commandTools.js";

// A bot's commands in a chat are its seat's there (R6, D-48): check_command, as read_command_output does, reads only the
// runs of the bot's own seat in this chat, never another bot's or another room's that the chat's reader could reach by
// its number. A stand-in for the files' runs, answering as shell.check and commandOutput do: it answers a run only for
// the seat it is asked for, so what is proved here is that the tools ask for their own seat (3) and refuse on what
// comes back; the files' real seat filter is proved in tests/server/toolbox/commandOutput.toolbox.js.

// Run 41 is this seat's (3), still going; run 42 is another seat's (9), finished.
const RUNS = new Map([
  ["41", { chatBotId: "3", status: "running", why: "Making the GIF", output: "frame 12 of 40" }],
  ["42", { chatBotId: "9", status: "done", why: "Reading the invoices", output: "Total: 1,204.50" }]
]);

/** The command tools of seat 3, over runs whose checks it records. */
function seatTools() {
  const checked = [];
  // Each [run, seat] the tools asked the files' runs for.
  const looked = [];
  const files = {
    shell: {
      check: async (run) => {
        checked.push(run);
        const found = RUNS.get(run);
        return found ? { status: found.status, why: found.why, output: found.output, changed: [] } : { error: "There's no such command." };
      },
      wholeOutputOf: async () => null
    },
    commandOutput: async (run, chatBotId) => {
      looked.push([String(run), String(chatBotId)]);
      const found = RUNS.get(String(run));
      return found && found.chatBotId === String(chatBotId) ? { id: String(run), chatBotId: found.chatBotId, output: found.output, status: found.status } : null;
    }
  };
  const tools = buildCommandTools({
    files, place: {}, homeId: "1", botId: "2", chatBotId: "3", userId: "4", viaBot: false,
    before: [], attempted: [], saved: new Set(), call: {},
    integrations: { connections: { github: { ready: () => false } } }, githubRepos: {}, botName: "Ada", after: []
  });
  return { tools, checked, looked };
}

test("check_command reads a run of the bot's own seat in this chat", async () => {
  const { tools, checked } = seatTools();
  assert.deepEqual(await tools.checkCommand.execute({ run: "41" }), { status: "running", why: "Making the GIF", output: "frame 12 of 40", changed: [] });
  assert.deepEqual(checked, ["41"]);
});

test("check_command refuses another seat's run, as read_command_output does, reading nothing of it", async () => {
  const { tools, checked, looked } = seatTools();
  const refusal = { error: "There's no such command in this chat." };
  assert.deepEqual(await tools.checkCommand.execute({ run: "42" }), refusal);
  assert.deepEqual(await tools.readCommandOutput.execute({ run: "42" }), refusal);
  assert.deepEqual(checked, [], "its status and output were never read");
  assert.deepEqual(looked, [["42", "3"], ["42", "3"]], "each asked for the run as the bot's own seat's, 3");
});
