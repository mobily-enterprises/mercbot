import assert from "node:assert/strict";
import test from "node:test";
import { checkStyle } from "../../packages/apps/src/server/appStyle.js";

// An app's style (D-283) is its CSS as text, of at most 60,000 characters.

test("a style that isn't text is refused", () => {
  assert.deepEqual(checkStyle({ color: "red" }), { errors: [{ path: "style", message: "is the app's CSS, as text." }] });
});

test("a style of 60,001 characters is refused", () => {
  const css = `.x-note { color: inherit; }${" ".repeat(60001 - 27)}`;
  assert.equal(css.length, 60001);
  assert.deepEqual(checkStyle(css), { errors: [{ path: "style", message: "at most 60000 characters." }] });
});

test("a style of 60,000 characters is taken as written", () => {
  const css = `.x-note { color: inherit; }${" ".repeat(60000 - 27)}`;
  assert.deepEqual(checkStyle(css), { errors: [], css });
});
