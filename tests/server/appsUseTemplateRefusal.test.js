import assert from "node:assert/strict";
import test from "node:test";
import { BUNDLED_TEMPLATES, templateVersionNow, useTemplate } from "../../packages/apps/src/server/templates.js";

// A ready-made app from the repository takes the place of the one of its key (D-216, amended) only when its upgrades
// are sound, and its bots too (D-297), as at start: one with a bad upgrade is refused, naming the problem, and every reader keeps the one it had.

test("a template whose upgrades aren't sound is refused, naming the problem, and the one of its key stays", () => {
  const budget = BUNDLED_TEMPLATES.find((template) => template.key === "budget");
  const before = templateVersionNow("budget");
  assert.throws(() => useTemplate({ ...budget, definition: { ...budget.definition, brief: "A new version." }, upgrades: "every record" }), {
    message: 'The app budget\'s upgrades or bots aren\'t sound: Template "budget": its upgrades are a list of at most 20.'
  });
  assert.equal(templateVersionNow("budget"), before);
});
