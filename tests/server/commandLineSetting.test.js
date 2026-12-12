import assert from "node:assert/strict";
import test from "node:test";
import { buildTools, sharedStartTools } from "../../packages/bots/src/server/botTools.js";
import { ROOMS_MEMORY_LIMITS } from "../../packages/bots/src/server/roomsMemory.js";
import { turnDoubles } from "../support/botDoubles.mjs";
import { testFeatureEnv } from "../support/testEnv.mjs";

// The copy's MERCBOT_COMMAND_LINE setting (D-47, D-274): "off", in any case and with spaces around it, leaves the
// command line's tools out of every turn and of the shared start; unset, they're offered. The tools are built as a turn
// and a warm-up build them; no model is called.

const COMMAND_TOOLS = ["runCommand", "checkCommand", "readCommandOutput"];

// Bot 13 in its private chat 14, its seat there 140.
const SEAT = Object.freeze({ id: "13", workspace_id: "11", name: "Inkwell", made_by: "12", additions: "", user_id: "12", chat_id: "14", chat_bot_id: "140", chat: { id: "14", kind: "private" } });

/** A server with the toolbox, whose files' shell is never asked to run anything here. */
const FILES = { shell: { available: () => true, start: async () => ({ id: "run-1" }), check: async () => ({}), wholeOutputOf: async () => "", startSweeping: () => {}, clearWork: async () => {} } };

/** The copy's settings with MERCBOT_COMMAND_LINE as given (left out for undefined). */
const envWith = (setting) => ({ ...testFeatureEnv, MERCBOT_COMMAND_LINE: setting });

/** A turn's tools' names, in order. */
const turnTools = (env) => Object.keys(buildTools(turnDoubles({ seat: SEAT, files: FILES, env })).tools);

/** The shared start's tools' names, in order, for `work`. */
const startTools = (env, work) =>
  Object.keys(sharedStartTools({ ...turnDoubles({ seat: { id: "0" }, files: FILES, env }), roomsMemory: { limits: ROOMS_MEMORY_LIMITS } }, work));

test("a copy that doesn't set the command line offers its three tools in a turn", () => {
  const names = turnTools(envWith(undefined));
  assert.deepEqual(COMMAND_TOOLS.filter((name) => names.includes(name)), COMMAND_TOOLS);
});

test("a copy with the command line \" Off \" offers a turn every tool but the command line's", () => {
  const all = turnTools(envWith(undefined));
  assert.deepEqual(turnTools(envWith(" Off ")), all.filter((name) => !COMMAND_TOOLS.includes(name)));
});

test("a copy with the command line off sends a shared start without its tools, for chat and background work", () => {
  for (const work of ["chat", "background"]) {
    const all = startTools(envWith(undefined), work);
    assert.deepEqual(COMMAND_TOOLS.filter((name) => all.includes(name)), COMMAND_TOOLS, `${work}: offered when it's on`);
    assert.deepEqual(startTools(envWith("off"), work), all.filter((name) => !COMMAND_TOOLS.includes(name)), `${work}: none when it's off`);
  }
});
