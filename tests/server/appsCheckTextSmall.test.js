import assert from "node:assert/strict";
import test from "node:test";
import { checkView } from "../../packages/apps/src/shared/check.js";

// A text part's sizes (check.js): "small" is one of them, for a stat's label or a caption, and a size the platform
// doesn't draw is refused, naming the ones it does.
const view = (size) => ({ content: [{ type: "text", value: "30% left", size }] });

test("a small text is accepted", () => {
  assert.deepEqual(checkView(view("small"), []), []);
});

test("a size the platform doesn't draw is refused, naming small among the sizes", () => {
  const problems = checkView(view("caption"), []);
  assert.equal(problems.length, 1);
  assert.match(problems[0].message, /small/u);
});
