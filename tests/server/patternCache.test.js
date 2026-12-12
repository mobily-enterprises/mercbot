import assert from "node:assert/strict";
import test from "node:test";
import { compile } from "../../packages/apps/src/server/patterns.js";

// A server keeps the people's patterns it compiled on RE2 (patterns.js), the last 500, so a field's pattern checked on
// every write is compiled once; a 501st new one drops the one compiled first.
test("compiled patterns are kept, the newest 500, the first compiled dropped for a 501st", () => {
  const first = Array.from({ length: 501 }, (_unused, index) => compile(`^kept-${index}$`));
  assert.equal(compile("^kept-1$"), first[1]);
  assert.equal(compile("^kept-500$"), first[500]);
  assert.notEqual(compile("^kept-0$"), first[0]);
});

test("a kept pattern finds a match anywhere in the text, as a RegExp does", () => {
  const pattern = compile("\\d{3}");
  assert.equal(pattern.test("room 101"), true);
  assert.equal(pattern.test("room 1a1"), false);
});
