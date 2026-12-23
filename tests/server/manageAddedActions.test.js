import assert from "node:assert/strict";
import test from "node:test";
import { useAddedActions } from "../../packages/bots/src/server/assistantTools.js";

// A copy built on Mercbot adds its own actions to manage (useAddedActions): one named like an action manage already
// offers is refused, as manage would run only one of them. The added actions are this process's: each test leaves none.

test("an added action named like one of manage's own is refused", (context) => {
  context.after(() => useAddedActions([]));
  assert.throws(() => useAddedActions([{ action: "rename_room", words: "Renames a room another way.", run: async () => ({}) }]), {
    message: "The added action rename_room is named like one manage already offers."
  });
});

test("two added actions of the same name are refused", (context) => {
  context.after(() => useAddedActions([]));
  const action = { action: "show_digest", words: "Shows the home's weekly digest.", run: async () => ({}) };
  assert.throws(() => useAddedActions([action, { ...action }]), { message: "The added action show_digest is named like one manage already offers." });
});
