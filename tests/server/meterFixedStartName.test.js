import assert from "node:assert/strict";
import test from "node:test";
import { sendingFixedStart } from "../../packages/account/src/server/meter.js";

// A fixed start's name is part of the key its calls are routed by (D-274): a few lowercase words joined by dashes.

test("a fixed start named other than a short dashed name is refused, and its call never runs", () => {
  let ran = 0;
  assert.throws(() => sendingFixedStart("Browser Step", () => {
    ran += 1;
  }), { name: "TypeError", message: "sendingFixedStart(name, call) needs a short dashed name, not \"Browser Step\"." });
  assert.equal(ran, 0);
});
