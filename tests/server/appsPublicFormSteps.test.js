import assert from "node:assert/strict";
import test from "node:test";
import { createRuntime } from "../../packages/apps/src/server/runtime.js";

// A public screen's button runs, for a visitor, only a public form's own steps (D-66), whatever the stored version
// holds: adding the form's record from what it shows, changing the form's own record from it, and steps that only
// show or move between public screens. A run, a bot's task, a put-away or a write of anything else is refused before
// any step runs, so nothing is written.
const notes = {
  id: "t_notes",
  key: "notes",
  label: "Notes",
  obsolete: false,
  titleFieldId: "f_text",
  fields: [{ id: "f_text", key: "text", label: "Text", type: "text", options: {}, obsolete: false }]
};
const form = (steps) => ({ type: "form", table: "notes", fields: ["text"], buttons: [{ type: "button", label: "Send", do: steps }] });

function runtimeFor(steps) {
  const done = [];
  const screens = { send: { public: true, content: [form(steps)] }, inbox: { content: [] } };
  const runtime = createRuntime({
    apps: {
      get: async () => ({ app: { id: "a_1", slug: "notes", name: "Notes", kind: "app" }, version: { id: "v_1", draft: false }, definition: { home: "send", screens }, tables: [notes] }),
      botOf: async () => {
        done.push("botOf");
        return { id: "b_1", name: "Pip" };
      },
      queueTask: async () => done.push("queueTask")
    },
    gate: {
      withTransaction: async (_ctx, work) => work(null),
      create: async (_ctx, _table, input) => {
        done.push({ create: input });
        return { id: 1 };
      },
      update: async () => done.push("update"),
      markObsolete: async () => done.push("markObsolete")
    },
    scripts: { functionsFor: async () => [], runNamed: async () => done.push("runNamed") },
    practices: {}
  });
  return { runtime, done };
}
const visitor = { options: {}, actor: { type: "visitor", id: null, name: "Notes (public page)" }, visitor: { signedIn: false, email: "" }, access: {} };
const press = (runtime) => runtime.action(visitor, { slug: "notes", version: "live", screen: "send", path: "content/0/buttons/0/do", values: { text: "Hello" } });
const refused = { statusCode: 403, code: "apps_public_form_step_forbidden", message: "That isn't allowed on a public form." };

test("a public form's button that runs a script is refused for a visitor, and nothing runs", async () => {
  const { runtime, done } = runtimeFor([{ create: { table: "notes", values: "=form.values" } }, { runScript: { script: "tidy" } }]);
  await assert.rejects(press(runtime), refused);
  assert.deepEqual(done, []);
});

test("a public form's button that hands a bot a task is refused for a visitor, and nothing runs", async () => {
  const { runtime, done } = runtimeFor([{ create: { table: "notes", values: "=form.values" } }, { askBot: { bot: "Pip", task: "Read it" } }]);
  await assert.rejects(press(runtime), refused);
  assert.deepEqual(done, []);
});

test("a public form's button that adds a record from anything but the form's values is refused for a visitor", async () => {
  const { runtime, done } = runtimeFor([{ create: { table: "notes", values: { text: "=\"spam\"" } } }]);
  await assert.rejects(press(runtime), refused);
  assert.deepEqual(done, []);
});

test("a public form's button that goes to a screen that isn't public is refused for a visitor", async () => {
  const { runtime, done } = runtimeFor([{ create: { table: "notes", values: "=form.values" } }, { go: { screen: "inbox" } }]);
  await assert.rejects(press(runtime), refused);
  assert.deepEqual(done, []);
});

test("a public form's own steps run for a visitor: its record added from what it shows, and a notice", async () => {
  const { runtime, done } = runtimeFor([{ create: { table: "notes", values: "=form.values" } }, { notify: "Thanks!" }]);
  const answer = await press(runtime);
  assert.deepEqual(done, [{ create: { text: "Hello" } }]);
  assert.deepEqual(answer.effects, [{ notify: "Thanks!" }]);
});
