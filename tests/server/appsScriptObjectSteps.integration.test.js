import assert from "node:assert/strict";
import test from "node:test";
import { appsHome, appsParts } from "../support/appsHome.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { testServerEnv } from "../support/testEnv.mjs";
import { createRuntime } from "../../packages/apps/src/server/runtime.js";
import { createScripts } from "../../packages/apps/src/server/scripts.js";

// A screen's data from a source script that answers one object (D-166): a button's steps read its fields as the screen
// shows them, `=data.progress.done`, never a list it can't be read by name from.

const PROGRESS = {
  key: "progress",
  kind: "source",
  summary: "Where the course is",
  code: "async function main() { return { done: true, next_id: \"3\" } }",
  tests: [{ name: "answers", input: {}, expect: { done: true, next_id: "3" } }]
};

const definition = {
  home: "lesson",
  screens: {
    lesson: {
      data: { progress: { script: "progress" } },
      content: [
        { type: "button", label: "Where am I", do: [{ notify: '=(data.progress.done ? "Done" : "Not done") + ", next " + data.progress.next_id' }] },
        { type: "button", label: "Next lesson", do: [{ if: { when: "=data.progress.done", then: [{ notify: "Onwards" }], else: [{ notify: "Not yet" }] } }] }
      ]
    }
  }
};

/** The course app made and published with `definition` in a home of its own, and a press of its lesson screen's parts. */
async function course(context, slug, definition) {
  const cleanup = cleanupStack(context);
  const home = await appsHome(cleanup, { slug });
  const { userId, options } = home;
  let scripts = null;
  const { resources, repository, registry, gate, apps, practices, systemContext, roleOf } = appsParts(home, { context, rules: () => scripts });
  scripts = createScripts({ roleOf, resources, repository, systemContext, registry, gate, apps, env: testServerEnv({ APP_ENV: "test" }) });
  cleanup.after(() => scripts.close());
  const runtime = createRuntime({ apps, gate, scripts, practices });
  const actor = { type: "person", id: String(userId), name: "Pat" };
  const ctx = { options, userId, canManage: true, actor, via: { kind: "data" } };
  await apps.createApp(actor, { name: "Course" }, options);
  assert.deepEqual((await scripts.save(actor, "course", PROGRESS, options)).errors, []);
  assert.deepEqual((await apps.saveDraft(actor, "course", definition, "", options)).errors, []);
  await apps.publish(actor, "course", {}, options);
  return (path) => runtime.action(ctx, { slug: "course", version: "live", screen: "lesson", path });
}

test("a button's steps read the fields of a source script's one object", async (context) => {
  const press = await course(context, "apps-script-object", definition);
  assert.deepEqual(await press("content/0/do"), { effects: [{ notify: "Done, next 3" }] });
  assert.deepEqual(await press("content/1/do"), { effects: [{ notify: "Onwards" }] });
});

// A screen's data is named by the Builder, and a name is read as itself, never as a pattern: one holding a bracket
// leaves the screen's buttons working.
test("a source script's data named with a bracket leaves the screen's steps working", async (context) => {
  const lesson = definition.screens.lesson;
  const bracketed = { ...definition, screens: { lesson: { ...lesson, data: { ...lesson.data, "ahead(": { script: "progress" } } } } };
  const press = await course(context, "apps-script-bracket", bracketed);
  assert.deepEqual(await press("content/0/do"), { effects: [{ notify: "Done, next 3" }] });
});
