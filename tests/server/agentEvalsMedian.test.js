import assert from "node:assert/strict";
import test from "node:test";
import { median } from "../../scripts/evalMedian.mjs";

test("the evals' median is the middle of the runs that were measured, the unmeasured ones left out", () => {
  assert.equal(median([3, 1, 2]), 2);
  // Of an even count, the upper of the two middle ones, as the measuring scripts report it.
  assert.equal(median([40, 10, 30, 20]), 30);
  assert.equal(median([5, undefined, undefined, 1, 9]), 5);
  assert.equal(median([undefined, 4]), 4);
  assert.equal(median([undefined, undefined]), undefined);
});
