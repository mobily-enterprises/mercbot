import assert from "node:assert/strict";
import test from "node:test";
import { buildBuilderTools } from "../../packages/bots/src/server/builderTools.js";

// A script's summary is one sentence people read in the Logic tab, at most 300 characters: script_save says so up front,
// in its description and on its summary, so a Builder never learns the limit from a refused save. The tools are only
// built here, never run, so the apps feature is a stand-in.
const tools = buildBuilderTools({ apps: {} });

test("script_save says a summary is one sentence of at most 300 characters", () => {
  const { description, inputSchema } = tools.scriptSave;
  assert.match(description, /summary: one sentence, at most 300 characters/u);
  assert.match(inputSchema.shape.summary.description, /at most 300 characters/u);
});
