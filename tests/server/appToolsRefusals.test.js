import assert from "node:assert/strict";
import test from "node:test";
import { buildAppTools } from "../../packages/bots/src/server/appTools.js";

// A bot's Apps tools' refusals made before any record is reached (D-35): watches belong to a bot's seat in a chat
// (D-112), so a bot working on a request from a chat it isn't in has none; the Builder's app_call outside an app's chat
// names the app; an import or a change of many records takes a CSV file only (D-183). Apps is a stand-in whose every
// part records what reached it.

const NO_SEAT = { error: "Watches belong to a bot in a chat, and you're working on a request from a chat you aren't in: say so in your answer." };

/** The tools of one turn, for a bot with seat `chatBotId`, and everything that reached Apps or the bot's files. */
function turn({ chatBotId = null, isBuilder = false } = {}) {
  const reached = [];
  // Each part answers any of its methods (never `then`: it isn't a promise), noting the call.
  const part = (name) => new Proxy({}, {
    get: (_target, key) => (key === "then" ? undefined : async (...args) => {
      reached.push(`${name}.${String(key)}`);
      return args;
    })
  });
  const apps = Object.fromEntries(["gate", "watches", "registry", "catalog", "views", "apps", "scripts", "runtime", "trial"].map((name) => [name, part(name)]));
  const tools = buildAppTools({
    apps,
    directory: part("directory"),
    call: { context: { actor: { id: "7" } } },
    botId: "3",
    chatBotId,
    userId: "7",
    isBuilder,
    after: [],
    attempted: [],
    via: null,
    postLead: async () => {},
    attempt: async () => ({}),
    fileAt: async (wanted) => {
      reached.push(`fileAt ${wanted}`);
      throw new Error("not read here");
    },
    writeFile: async (wanted) => {
      reached.push(`writeFile ${wanted}`);
    }
  });
  return { tools, reached };
}

test("a bot with no seat in the chat it works for can't make, pause, resume or remove a watch", async () => {
  const { tools, reached } = turn();
  assert.deepEqual(await tools.watchCreate.execute({ name: "Big deals", table: "deals", on: "any", instructions: "Tell me." }, {}), NO_SEAT);
  assert.deepEqual(await tools.watchPause.execute({ name: "Big deals" }, {}), NO_SEAT);
  assert.deepEqual(await tools.watchResume.execute({ name: "Big deals" }, {}), NO_SEAT);
  assert.deepEqual(await tools.watchRemove.execute({ name: "Big deals" }, {}), NO_SEAT);
  assert.deepEqual(reached, []);
});

test("a bot with no seat in the chat it works for lists no watches", async () => {
  const { tools, reached } = turn();
  assert.deepEqual(await tools.watchList.execute({}, {}), { watches: [] });
  assert.deepEqual(reached, []);
});

test("the Builder's app_call outside an app's chat, naming no app, asks for the app", async () => {
  const { tools, reached } = turn({ isBuilder: true });
  assert.deepEqual(await tools.appCall.execute({ tool: "totals" }, {}), { error: "Name the app whose tool to call: app_call { app, tool, input }." });
  assert.deepEqual(reached, []);
});

test("an import or a change of many records refuses a file that isn't a .csv, before reading it", async () => {
  const { tools, reached } = turn({ chatBotId: "9" });
  const refused = { error: "Give a .csv file: save a spreadsheet as CSV first." };
  assert.deepEqual(await tools.dataImport.execute({ table: "suppliers", path: "/files/chat/list.txt" }, {}), refused);
  assert.deepEqual(await tools.dataChangeMany.execute({ table: "suppliers", path: "/files/chat/list.xlsx" }, {}), refused);
  assert.deepEqual(reached, []);
});
