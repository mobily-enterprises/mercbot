import assert from "node:assert/strict";
import test from "node:test";
import { createAppTests } from "../../packages/apps/src/server/appTests.js";
import { createTrial } from "../../packages/apps/src/server/trial.js";

// An app with no draft to test or try is refused in plain words (normal-mode cleanup): the refusal reaches the person in
// the chat and in the app's details, so it says what to do, never the Builder's tool name. The app is read from a
// stand-in that answers it as the apps service does, published with no draft.
const PUBLISHED = { app: { id: "a1", slug: "pantry", name: "Pantry" }, version: { draft: false }, definition: { screens: { main: {} }, home: "main", tests: [{ name: "Adds milk", steps: [] }] }, tables: [] };
const apps = { get: async () => structuredClone(PUBLISHED) };

test("running an app's tests with no draft says to save a draft first, naming no tool", async () => {
  const appTests = createAppTests({ apps, trial: {}, gate: {}, practices: {} });
  await assert.rejects(appTests.run({ options: {} }, { slug: "pantry" }), {
    status: 409,
    message: "This app has no draft to test: save a draft first.",
    code: "apps_draft_missing"
  });
});

test("trying a screen of an app with no draft says to save a draft first, naming no tool", async () => {
  const trial = createTrial({ apps, runtime: {}, scripts: {} });
  await assert.rejects(trial.tryScreen({ options: {} }, { slug: "pantry" }), {
    status: 409,
    message: "This app has no draft to try: save a draft first.",
    code: "apps_draft_missing"
  });
});
