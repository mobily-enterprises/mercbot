import assert from "node:assert/strict";
import test from "node:test";
import { checkApp } from "../../packages/apps/src/shared/check.js";

// A button's `emphasis` (the save check, D-35) is one of Material 3's three button styles the platform draws: "primary"
// (filled), "secondary" (tonal) and "subtle" (text); any other is refused in words that list them.
const problems = (definition) => checkApp(definition, []).map((error) => [error.path, error.message]);
const screenWith = (emphasis) => ({ home: "a", screens: { a: { content: [{ type: "button", label: "Go", emphasis, do: [{ notify: "Gone" }] }] } } });

test("a secondary button is accepted", () => {
  assert.deepEqual(problems(screenWith("secondary")), []);
});

test("an emphasis that isn't primary, secondary or subtle is refused, listing the three", () => {
  assert.deepEqual(problems(screenWith("tonal")), [["screens.a.content[0].emphasis", "must be one of: primary, secondary, subtle."]]);
});
