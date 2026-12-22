import assert from "node:assert/strict";
import test from "node:test";
import { savedInput } from "../../packages/apps/src/shared/listParts.js";

// What a box saving one stored value gives its steps as input.value, from what was typed (runtime.js action): its words,
// refused past 500 characters rather than cut; in a money box an amount in units, saved as whole cents rounded on the
// digits as written, and refused unless it is a plain decimal. The database's own test saves through the runtime
// (appsSaveInput.integration.test.js).
const TEXT = { type: "input", label: "Note", value: "=data.item.note", onSave: [] };
const MONEY = { type: "input", label: "Price", inputType: "money", value: "=data.item.price", onSave: [] };
const NOT_NUMBER = { refused: "Type a number.", code: "apps_input_not_number" };

test("a text box's words past 500 characters are refused, never cut", () => {
  assert.deepEqual(savedInput(TEXT, "a".repeat(501)), { refused: "At most 500 characters.", code: "apps_input_too_long" });
});

test("a text box's 500 characters are saved whole", () => {
  assert.deepEqual(savedInput(TEXT, "a".repeat(500)), { value: "a".repeat(500) });
});

test("a money box rounds half a cent up on the digits as written", () => {
  assert.deepEqual([savedInput(MONEY, "1.005"), savedInput(MONEY, "12.345")], [{ value: 101 }, { value: 1235 }]);
});

test("a money box rounds a negative amount as it rounds the same positive one", () => {
  assert.deepEqual(savedInput(MONEY, "-12.345"), { value: -1235 });
});

test("a money box refuses what isn't a plain decimal", () => {
  assert.deepEqual(["0x10", "1e3", "Infinity", "4,99", ""].map((typed) => savedInput(MONEY, typed)), Array(5).fill(NOT_NUMBER));
});
