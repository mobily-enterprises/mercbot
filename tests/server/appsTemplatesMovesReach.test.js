import assert from "node:assert/strict";
import test from "node:test";
import { __testables } from "../../packages/apps/src/server/templates.js";
import { ME, evaluateFormula } from "../../packages/apps/src/shared/formulas.js";
import { moveButtons } from "../../packages/apps/src/shared/pieceMoves.js";

// Two slips a ready-made app's own tests miss. A choice field with moves (D-334): the data gate refuses every change its
// moves don't list, from the edit form too, so a choice no move reaches is one no record ever takes after it's made. A
// screen's `data`: each query runs every time the screen opens, so one nothing on the screen reads is a read for nothing.
const { TEMPLATES } = __testables;

// Apps whose own fix is still to come; each entry goes once its app is fixed.
const UNREACHED_OWED = new Set([]);
const UNREAD_OWED = new Set(["learn_to_program course units", "shopping_list item places", "shopping_list shop_page sold", "study lesson questions"]);

const valueOf = (choice) => (typeof choice === "object" ? choice.value : choice);

/** A field's choices no move reaches: a start value (its default or one moves leave from) needs none when it has no "" moves. */
function unreached(field) {
  const lists = Object.entries(field.moves).filter(([from, to]) => from !== "by" && Array.isArray(to));
  const reached = new Set(lists.flatMap(([, to]) => to));
  const fromEmpty = Array.isArray(field.moves[""]);
  const starts = (value) => !fromEmpty && (value === field.default || Array.isArray(field.moves[value]));
  return field.choices.map(valueOf).filter((value) => !reached.has(value) && !starts(value));
}

test("every choice of a ready-made app's field with moves is one a move reaches, or a start value", () => {
  const found = TEMPLATES.flatMap((template) => (template.tables || []).flatMap((table) => (table.fields || [])
    .filter((field) => field.type === "choice" && field.moves && typeof field.moves === "object")
    .flatMap((field) => unreached(field).map((value) => `${template.key} ${table.key}.${field.key} ${value}`))));
  assert.deepEqual(found.filter((entry) => !UNREACHED_OWED.has(entry)), []);
  // Every owed entry is still needed: one whose app is fixed goes, so the slip can't come back unseen.
  assert.deepEqual([...UNREACHED_OWED].filter((entry) => !found.includes(entry)), []);
});

test("a ready-made app's screen reads no data nothing on it uses", () => {
  const found = TEMPLATES.flatMap((template) => Object.entries(template.definition?.screens || {}).flatMap(([name, screen]) =>
    Object.keys(screen.data || {}).filter((key) => {
      const { [key]: _own, ...others } = screen.data;
      const rest = JSON.stringify({ ...screen, data: others });
      return !new RegExp(`\\bdata\\.${key}\\b`, "u").test(rest) && !rest.includes(`"of":${JSON.stringify(key)}`);
    }).map((key) => `${template.key} ${name} ${key}`)));
  assert.deepEqual(found.filter((entry) => !UNREAD_OWED.has(entry)), []);
  assert.deepEqual([...UNREAD_OWED].filter((entry) => !found.includes(entry)), []);
});

// A move a table's rule always refuses someone isn't one to offer them: Expense claims' decisions (approved, rejected,
// paid) are an owner's or admin's, so a member's claim page offers them none, as the record page's buttons are made
// (pieceMoves.js moveButtons) and their showIf worked out with the formula engine. A rejected claim's Submitted is the
// approvers' too, but a draft's isn't, and a move is kept to roles by the value it goes to alone: a member is still
// offered it on a rejected claim, and the rule says why it's refused.
test("Expense claims offers a member none of the decisions only an owner or admin makes", () => {
  const template = TEMPLATES.find((entry) => entry.key === "expenses");
  const status = template.tables.find((table) => table.key === "expense_claims").fields.find((field) => field.key === "status");
  const field = { key: "status", type: "choice", options: { ...status, choices: status.choices.map(valueOf) } };
  const offered = (role, value) => moveButtons(field)
    .filter((button) => evaluateFormula({ row: { status: "string" }, me: ME }, button.showIf, { row: { status: value }, me: { id: "1", name: "Sam", role } }) === true)
    .map((button) => button.label);
  assert.deepEqual(
    [["member", "Draft"], ["member", "Submitted"], ["member", "Approved"], ["admin", "Submitted"], ["owner", "Approved"]].map(([role, value]) => offered(role, value)),
    [["Move to Submitted"], [], [], ["Move to Approved", "Move to Rejected"], ["Move to Paid"]]
  );
});
