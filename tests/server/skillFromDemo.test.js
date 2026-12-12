import assert from "node:assert/strict";
import test from "node:test";
import { MockLanguageModelV4 } from "ai/test";
import { writeSkillFromDemo } from "../../packages/bots/src/server/botWriting.js";

/** A model that answers every call with `answer` as JSON, keeping each call's prompt in `prompts`. */
function writer(answer, prompts = []) {
  return new MockLanguageModelV4({
    doGenerate: async ({ prompt }) => {
      prompts.push(prompt);
      return {
        content: [{ type: "text", text: JSON.stringify(answer) }],
        finishReason: { unified: "stop", raw: "stop" },
        usage: { inputTokens: { total: 1 }, outputTokens: { total: 1 } },
        warnings: []
      };
    }
  });
}

// A taught task becomes a skill (Teach a task, learning-by-demo.md): the writer is told to mark the steps that order,
// pay or send "Ask first:", so the skill stops there for the person's yes every time it runs, and its answer is kept
// as the model wrote it, trimmed to size.
test("the skill writer marks ordering, paying and sending steps ask-first, and its answer is kept", async () => {
  const prompts = [];
  const answer = {
    name: "Order the weekly groceries",
    description: "Orders the usual groceries from the shop.",
    input: { label: "the delivery day", example: "Friday" },
    steps: ["Open `shop.example.com`", "Add the usual items", "Ask first: place the order for `Friday`"],
    instructions: "Ask which delivery day if none was given.\n1. Open shop.example.com\n2. Add the usual items\n3. Ask first: place the order for {{input}}"
  };
  const skill = await writeSkillFromDemo(writer(answer, prompts), ["Opened shop.example.com", "Clicked Place order"]);
  const system = prompts[0].find((message) => message.role === "system").content;
  assert.match(system, /A step that orders, pays or sends something .* starts with "Ask first:" in both steps and instructions/u);
  assert.match(system, /go on only once the person has said yes in the chat, every time the skill runs/u);
  assert.deepEqual(skill, { ...answer, input: { label: "the delivery day", example: "Friday" } });
});

test("the skill writer's answer is trimmed to size: a name of 80, a description of 240, 12 steps with none empty", async () => {
  const steps = Array.from({ length: 14 }, (_, index) => (index === 1 ? "   " : `  Step ${index + 1}  `));
  const skill = await writeSkillFromDemo(writer({
    name: `  ${"N".repeat(100)}`,
    description: "D".repeat(300),
    input: { label: "L".repeat(100), example: "E".repeat(200) },
    steps,
    instructions: "\n  1. Open the shop.  \n"
  }), ["Opened shop.example.com"]);
  assert.deepEqual(skill, {
    name: "N".repeat(80),
    description: "D".repeat(240),
    input: { label: "L".repeat(80), example: "E".repeat(120) },
    steps: ["Step 1", ...Array.from({ length: 11 }, (_, index) => `Step ${index + 3}`)],
    instructions: "1. Open the shop."
  });
  const bare = await writeSkillFromDemo(writer({ name: "Check prices", steps: "Open the shop" }), ["Opened shop.example.com"]);
  assert.deepEqual(bare, { name: "Check prices", description: "", input: null, steps: [], instructions: "" }, "no input, and steps that aren't a list, are none");
});
