import assert from "node:assert/strict";
import test from "node:test";
import { appGuide } from "../../packages/apps/src/shared/appGuide.js";
import { createScriptChecks } from "../../packages/apps/src/server/scriptChecks.js";

// An app's functions as its bot's tools (D-164): a source or action script marked as a tool, with what it does and its
// inputs, checked before it's saved and listed in the app's guide.
const { checkScript } = createScriptChecks({ pool: null, ready: null });
const script = (kind, tool) => ({ key: "to_buy", kind, summary: "What to buy", code: "async function main() { return [] }", tests: [{}], ...(tool === undefined ? {} : { settings: { tool } }) });
const problems = (kind, tool) => checkScript(script(kind, tool), []).errors.map((error) => `${error.path}: ${error.message}`);

test("a tool says what it does in 10 to 300 characters", () => {
  assert.deepEqual(problems("source", { input: {} }), ["settings.tool.description: say what it answers, in 10 to 300 characters, for the app's bot to choose it."]);
  assert.deepEqual(problems("source", { description: "Buy", input: {} }), ["settings.tool.description: say what it answers, in 10 to 300 characters, for the app's bot to choose it."]);
  assert.deepEqual(problems("source", { description: "x".repeat(301) }), ["settings.tool.description: say what it answers, in 10 to 300 characters, for the app's bot to choose it."]);
});

test("a tool's inputs are typed string, number, boolean or list", () => {
  assert.deepEqual(problems("source", { description: "What to buy at a shop", input: { shop: "text" } }), ['settings.tool.input.shop: is "string", "number", "boolean" or "list".']);
  assert.deepEqual(problems("source", { description: "What to buy at a shop", input: { "Shop Name": "string" } }), ["settings.tool.input: names its inputs like shop or shop_name, at most 10 of them."]);
  assert.deepEqual(problems("source", { description: "What to buy at a shop", input: ["shop"] }), ['settings.tool.input: is an object of inputs and their types, e.g. { "shop": "string" }.']);
});

test("a tool takes at most 10 inputs, and a description of up to 300 characters", () => {
  const inputs = (count) => Object.fromEntries(Array.from({ length: count }, (_, at) => [`a${at + 1}`, "string"]));
  assert.deepEqual(problems("source", { description: "x".repeat(10), input: inputs(10) }), []);
  assert.deepEqual(problems("source", { description: "x".repeat(10), input: inputs(11) }), ["settings.tool.input: names its inputs like shop or shop_name, at most 10 of them."]);
  assert.deepEqual(problems("source", { description: "x".repeat(300), input: {} }), []);
});

test("only an action's tool may change records, and only a source or action is a tool", () => {
  assert.deepEqual(problems("source", { description: "What to buy at a shop", writes: true }), ["settings.tool.writes: only an action may change records; a source only reads."]);
  assert.deepEqual(problems("action", { description: "Marks an item bought", writes: "yes" }), ["settings.tool.writes: is true or false."]);
  assert.deepEqual(problems("rule", { description: "What to buy at a shop" }).filter((line) => line.startsWith("settings.tool")), ["settings.tool: only a source or an action can be the app's bot's tool."]);
  assert.deepEqual(problems("source", { description: "What to buy at a shop", by: "me" }), ['settings.tool.by: "by" isn\'t a setting of a tool: it has description, input and writes.']);
});

test("a well-formed tool is kept with the script's settings", () => {
  const tool = { description: "Marks an item bought today", input: { item: "string", amount: "number" }, writes: true };
  const checked = checkScript(script("action", tool), []);
  assert.deepEqual(checked.errors, []);
  assert.deepEqual(checked.settings, { tool });
  assert.deepEqual(checkScript(script("source", undefined), []).settings, {}, "a script without a tool has none");
});

test("the app's guide lists each tool with what it does and its inputs", () => {
  const guide = appGuide({
    name: "Shopping",
    definition: { home: "list", screens: { list: { content: [] } } },
    scripts: [
      { key: "to_buy", kind: "source", summary: "What to buy", settings: { tool: { description: "What to buy now, and what's running low", input: {} } } },
      { key: "bought", kind: "action", summary: "Marks bought", settings: { tool: { description: "Marks an item bought today", input: { item: "string", amount: "number" }, writes: true } } },
      { key: "tidy", kind: "action", summary: "Tidies", settings: {} }
    ]
  });
  assert.match(guide, /\n## Tools\nCall them with app_call \{ app: "<this app's slug>", tool, input \}\.\n- bought \(changes records\): Marks an item bought today\. Input: amount \(number\), item \(string\)\n- to_buy: What to buy now, and what's running low\. Input: none\n/u);
});
