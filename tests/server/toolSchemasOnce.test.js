import assert from "node:assert/strict";
import test from "node:test";
import { z } from "zod";
import { modelTools, toolSchema } from "@jskit-ai/agent/server";
import { buildTools } from "../../packages/bots/src/server/botTools.js";
import { turnDoubles } from "../support/botDoubles.mjs";

// A turn's tools as the model is offered them cost the turn no work a turn before it already did (speed pass): each
// tool's input schema is made once (at its module's top, or once per form for one that follows what's switched on,
// toolInputs.js), and the agent converts each schema object to the model's form once (@jskit-ai/agent's toolSchema).
// Every connected app is on in turnDoubles, so every tool a turn can have is built.

const SEAT = { id: "13", workspace_id: "11", user_id: "12", chat_id: "14", chat_bot_id: "15", chat: { id: "14", kind: "public" }, name: "Bot" };

/**
 * The names of a turn's tools whose input schemas the turn before didn't offer: made anew, so converted anew. How many
 * tools a turn offers is turnToolCount.test.js's (D-42).
 */
function madeAnew(options) {
  const first = buildTools(turnDoubles(options));
  const before = new Set(Object.values(first.tools).map((tool) => tool.inputSchema).filter(Boolean));
  const run = buildTools(turnDoubles(options));
  assert.notEqual(Object.keys(run.tools).length, 0, "the turn offers tools");
  return Object.entries(run.tools).filter(([, tool]) => tool.inputSchema && !before.has(tool.inputSchema)).map(([name]) => name);
}

test("the Builder's second turn offers its tools with the schemas of its first: none made anew", () => {
  assert.deepEqual(madeAnew({ computer: null, seat: SEAT, leadsChat: false, isBuilder: true }), []);
});

test("a chat leader's second turn offers its tools, its computer's and the command line's among them, with the schemas of its first: none made anew", () => {
  assert.deepEqual(madeAnew({ seat: SEAT }), []);
});

test("the agent converts a schema to the model's form once: the same form for the same schema, on every call", () => {
  const schema = z.object({ name: z.string().max(20).describe("A name") });
  const form = toolSchema(schema);
  assert.equal(toolSchema(schema), form);
  assert.deepEqual(form, {
    $schema: "http://json-schema.org/draft-07/schema#",
    type: "object",
    properties: { name: { type: "string", description: "A name\nconstraints: maximum length 20" } },
    required: ["name"],
    additionalProperties: false
  });
  const tools = { name: { description: "Names", inputSchema: schema, execute: async () => ({}) } };
  assert.equal(modelTools(tools).name.inputSchema.jsonSchema, modelTools(tools).name.inputSchema.jsonSchema);
});
