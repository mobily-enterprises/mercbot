import assert from "node:assert/strict";
import test from "node:test";
import { cleanValueOf, pageBefore } from "../../packages/apps/src/server/validate.js";

// A value is checked by its field's type before anything is written (validate.js, D-35): a number field takes only a
// number, a yes/no field only yes or no, each refused in words naming the field. A page's `before` is an entry's id, or
// nothing for the first page: anything else is refused before the database sees it.

test("a number field refuses what isn't a number, naming the field", () => {
  assert.throws(() => cleanValueOf({ label: "Hours", type: "number" }, "abc"), {
    statusCode: 400,
    code: "apps_value_number_invalid",
    message: "Hours: must be a number."
  });
});

test("a number field takes a number typed as text", () => {
  assert.equal(cleanValueOf({ label: "Hours", type: "number" }, " 2.5 "), 2.5);
});

test("a yes/no field refuses what isn't yes or no, naming the field", () => {
  assert.throws(() => cleanValueOf({ label: "Done", type: "yesno" }, "maybe"), {
    statusCode: 400,
    code: "apps_value_yesno_invalid",
    message: "Done: must be yes or no."
  });
});

test("a yes/no field takes true and false, as booleans or as text", () => {
  assert.deepEqual([true, false, "true", "false"].map((value) => cleanValueOf({ label: "Done", type: "yesno" }, value)), [true, false, true, false]);
});

test("a page asked before 0, which is no entry's id, is refused", () => {
  assert.throws(() => pageBefore("0", "a version"), { statusCode: 400, code: "apps_page_before_invalid", message: "That isn't a version to read before." });
});

test("a page asked before an entry's id reads before it, and one asked before nothing is the first page", () => {
  assert.deepEqual([pageBefore("12", "a change"), pageBefore(12, "a change"), pageBefore("", "a change"), pageBefore(undefined, "a change")], ["12", "12", null, null]);
});
