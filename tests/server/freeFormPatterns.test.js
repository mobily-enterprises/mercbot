import assert from "node:assert/strict";
import test from "node:test";
import "../../packages/apps/src/server/patterns.js";
import { patternProblem } from "../../packages/apps/src/shared/fieldChecks.js";
import { checkFreeFields } from "../../packages/apps/src/shared/freeForms.js";

// A form of its own fields checks what is typed into it by its fields' patterns, in the browser of whoever fills it in
// (a public app's visitor included) and on the server: a pattern there meets the rule a table field's does (D-140), so
// none can backtrack for minutes on a long value in someone's browser, or fail to run on the server's engine.

/** What the save check says of a free form whose one text field has `pattern`. */
function problemsOf(pattern) {
  const problems = [];
  checkFreeFields("screens.main.parts[0].fields", [{ key: "code", type: "text", label: "Code", pattern }], (at, words) => problems.push([at, words]));
  return problems;
}

for (const pattern of ["(a+)+b", "(a)\\1", "(?=a)a"]) {
  test(`a free form's pattern ${pattern} is refused with a table field's pattern's words`, () => {
    assert.deepEqual(problemsOf(pattern), [["screens.main.parts[0].fields[0].pattern", patternProblem(pattern)]]);
  });
}

test("a free form's plain pattern is taken", () => {
  assert.deepEqual(problemsOf("[A-Z]{3}-[0-9]{4}"), []);
});
