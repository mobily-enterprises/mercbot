import assert from "node:assert/strict";
import test from "node:test";
import { buildCommandTools } from "../../packages/bots/src/server/commandTools.js";

// A command reaches the bot's tables with mercbot-data only when it asks to (`tables`, D-183), and never in work another
// bot asked for: the shell then runs it in a sandbox of its own, never in the computer's session, where everyone in the
// chat can take over the Terminal and read what the command's processes hold.
const runCommandOf = (viaBot = false) => {
  const started = [];
  const tools = buildCommandTools({
    files: { shell: { start: async (options) => (started.push(options), { status: "done", run: "1", exitCode: 0, output: "" }) } },
    place: {}, homeId: "1", botId: "2", chatBotId: "3", userId: "4", viaBot,
    before: [], attempted: [], saved: new Set(), call: {},
    integrations: { connections: { github: { ready: () => false } } }, githubRepos: {}, botName: "Ada", after: [],
    waitsForOk: async () => null,
    bulkData: { tables: async () => ({ tables: [{ key: "contacts", name: "Contacts", rows: 3 }] }) }
  });
  return { run: (input) => tools.runCommand.execute(input, {}), started };
};

test("a command has the bot's tables only when it asks for them", async () => {
  const { run, started } = runCommandOf();
  await run({ why: "list files", script: "ls" });
  await run({ why: "load contacts", script: "mercbot-data import contacts c.csv", tables: true });
  assert.equal(started[0].data, undefined, "an ordinary command, which may run in the computer's session, has no way in");
  // The way in answers mercbot-data's requests from this bot's bulk actions: `mercbot-data tables` lists its tables.
  assert.deepEqual(await started[1].data.handle({ method: "GET", path: "/tables" }), {
    status: 200, json: { tables: [{ key: "contacts", name: "Contacts", rows: 3 }] }
  });
});

test("work another bot asked for never reaches the tables", async () => {
  const { run, started } = runCommandOf(true);
  const refused = await run({ why: "load contacts", script: "mercbot-data import contacts c.csv", tables: true });
  assert.deepEqual(refused, { error: "mercbot-data isn't available in work another bot asked for: use your data tools." });
  assert.equal(started.length, 0, "nothing ran");
});
