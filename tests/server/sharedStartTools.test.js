import assert from "node:assert/strict";
import test from "node:test";
import { toolSchema } from "@jskit-ai/agent/server";
import { buildTools, sharedStartTools } from "../../packages/bots/src/server/botTools.js";
import { botNotesToolsFor } from "../../packages/bots/src/server/botNotes.js";
import { commonKnowledgeToolsFor } from "../../packages/bots/src/server/commonKnowledge.js";
import { ROOMS_MEMORY_LIMITS } from "../../packages/bots/src/server/roomsMemory.js";
import { roomsMemoryToolsFor } from "../../packages/bots/src/server/roomsMemoryTools.js";
import { turnDoubles } from "../support/botDoubles.mjs";

// What a bot's request starts with is the same on every server of a copy and in every home (D-274): the tools are
// built with no turn's model, as a turn and a warm-up build them (botTools.js), and compared as the model is shown
// each (its name, description and input schema). No model is called.

const SEAT = Object.freeze({ id: "13", workspace_id: "11", name: "Inkwell", made_by: "12", additions: "", user_id: "12", chat_id: "14", chat_bot_id: "140", chat: { id: "14", kind: "private" } });

/** The files a server has: its command line installed (Mercbot's toolbox) or not. */
const files = (toolbox) => ({ shell: { available: () => toolbox, start: async () => ({ id: "run-1" }), check: async () => ({}), wholeOutputOf: async () => "", startSweeping: () => {}, clearWork: async () => {} } });

/** The shared start of `work` as a server builds it (sharedStartTools), with or without the toolbox. */
const startOf = (work, { toolbox = true } = {}) =>
  sharedStartTools({ ...turnDoubles({ seat: { id: "0" }, files: files(toolbox) }), roomsMemory: { limits: ROOMS_MEMORY_LIMITS } }, work);

/** Each tool as the model is shown it, in order. */
const shown = (tools) => Object.entries(tools).map(([name, tool]) => `${name}\n${tool.description}\n${JSON.stringify(toolSchema(tool.inputSchema))}`);

/** How many tools two sets offer the same, in the same order, from their first. */
const sameFirst = (one, two) => {
  let at = 0;
  while (at < one.length && at < two.length && one[at] === two[at]) at += 1;
  return at;
};

/**
 * A bot's tools in a turn, as a turn builds them (botTurns.js turnTools): a person's own turn in their private chat with
 * the bot, which leads it, unless `turn` says otherwise.
 */
function turnTools(turn = {}) {
  const { remembers = true, tells = true, toolbox = true, ...rest } = turn;
  const notes = remembers || Boolean(rest.routineRun);
  return buildTools(turnDoubles({
    seat: SEAT,
    leadsChat: true,
    goalOperations: {},
    inbox: async () => [],
    files: files(toolbox),
    roomsMemoryTools: roomsMemoryToolsFor({ records: {}, roomsMemory: { limits: ROOMS_MEMORY_LIMITS }, seat: SEAT, turn: { remembers, tells, timeZone: "Europe/Rome" }, call: {} }),
    commonKnowledgeTools: commonKnowledgeToolsFor({ turn: { tells, home: "Rossi family" }, withoutSecrets: async (text) => text }),
    botNotesTools: botNotesToolsFor({ records: {}, seat: SEAT, turn: { notes, person: null }, call: {}, home: () => ({}), withoutSecrets: async (text) => text }),
    ...rest
  })).tools;
}

test("a server without the toolbox builds the same shared start as one with it, the command line's tools in it", () => {
  for (const work of ["chat", "background"]) {
    const [withToolbox, without] = [shown(startOf(work)), shown(startOf(work, { toolbox: false }))];
    assert.deepEqual(without, withToolbox, `${work}: byte for byte`);
    assert.ok(withToolbox.some((tool) => tool.startsWith("runCommand\n")), `${work}: the command line is offered`);
  }
});

test("on a server without the toolbox, the command line refuses at run time and says why", async () => {
  const tools = turnTools({ toolbox: false });
  assert.deepEqual(await tools.runCommand.execute({ command: "ls" }, { toolCallId: "1", messages: [] }), {
    error: "This server has no command line right now, so the command wasn't run. Say so in a line, and do the job another way if there is one."
  });
});

test("a home with an action switched off offers the same tools as one without, and refuses that action when called", async () => {
  const off = { skip: { "contact_change.remove": ["google"] }, removed: ["contact_change.remove"], connected: ["google"] };
  const [all, narrowed] = [turnTools(), turnTools({ toolSwitches: off })];
  assert.deepEqual(shown(narrowed), shown(all), "byte for byte");
  assert.deepEqual(await narrowed.contactChange.execute({ action: "remove", acknowledgement: "Removing Ana.", id: "1" }, { toolCallId: "1", messages: [] }), {
    error: "contact_change remove is switched off for this home in Connect accounts, so it wasn't done. Say so, and that an owner or admin can switch it back on there."
  });
});

test("an app's task on the fast AI and a goal round on the slow AI start as their route's warm-up does, through the command line", () => {
  const [chat, background] = [shown(startOf("chat")), shown(startOf("background"))];
  // A routine's run's start is the tools every turn has, the leader's (routines, the computer) and the command line's,
  // then the bot's notes (D-305) and its own nothing_new: everything before those, a person's own turn and an app's task
  // have too (theirs read the rooms memory before the notes).
  const common = background.length - 3;
  assert.deepEqual(background.slice(common).map((tool) => tool.split("\n")[0]), ["remember", "forget", "nothingNew"]);
  const appTask = shown(turnTools({ appsVia: { kind: "task" }, goalOperations: null, inbox: null, tells: false }));
  const goalRound = shown(turnTools());
  // Exactly: an app's task shares the fast AI's warm-up's tools through two past the common ones (of its 107); a goal
  // round, the slow AI's but the routine run's own.
  assert.deepEqual([sameFirst(appTask, chat), sameFirst(goalRound, background)], [common + 2, common], "the tools each shares with its warm-up, from the first");
});
