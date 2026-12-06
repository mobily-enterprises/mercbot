import assert from "node:assert/strict";
import test from "node:test";
import { createRuntime } from "../../packages/apps/src/server/runtime.js";

// A dialog's button whose script refused (the quality pass, 2026-12-06): Calendar's Change closes its dialog first, then
// asks the layer, which may answer that Google didn't take the change. The script says so with `keepDialog`, which the
// button's effects carry, so the page keeps the dialog open with what was typed (appRuntime.js carriedEffects); a
// script that went through says nothing of it, and the dialog closes as its steps say.
const runtimeAnswering = (answer) => createRuntime({
  apps: {
    get: async () => ({
      app: { id: "a_1", slug: "calendar", name: "Calendar", kind: "app" },
      version: { id: "v_1", draft: false },
      definition: { home: "event", screens: { event: { content: [{ type: "button", label: "Save", do: [{ closeDialog: "change" }, { runScript: { script: "change_event", input: {} } }] }] } } },
      tables: []
    })
  },
  gate: {},
  scripts: { functionsFor: async () => [], runNamed: async () => answer },
  practices: {}
});
const ctx = { options: {}, actor: { type: "person", id: "1", name: "Pat" } };
const press = (runtime) => runtime.action(ctx, { slug: "calendar", version: "live", screen: "event", path: "content/0/do" });

test("a script that refused keeps its button's dialog open, saying why; one that went through lets it close", async () => {
  const refused = "Google Calendar didn't take the change, so nothing changed: the event was deleted there.";
  assert.deepEqual((await press(runtimeAnswering({ notify: refused, keepDialog: true }))).effects, [{ closeDialog: "change" }, { notify: refused }, { keepDialog: true }]);
  assert.deepEqual((await press(runtimeAnswering({ notify: "Changed here and in Google Calendar." }))).effects, [{ closeDialog: "change" }, { notify: "Changed here and in Google Calendar." }]);
  assert.deepEqual((await press(runtimeAnswering({ notify: "Saved.", keepDialog: "yes" }))).effects, [{ closeDialog: "change" }, { notify: "Saved." }], "only true keeps it");
});
