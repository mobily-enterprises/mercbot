import assert from "node:assert/strict";
import test from "node:test";
import { celSchema, evaluateFormula, formulaRecord } from "../../packages/apps/src/shared/formulas.js";
import { __testables } from "../../packages/apps/src/server/templates.js";

// Study's Pictures dialog (D-247): Add my picture puts the person's own picture on the lesson, so it waits for one to be
// chosen; a caption alone would make a card over no picture. A form's buttons see a file chosen for a new record by its
// name (AppForm.vue), empty until then, as `form.picture`.
const study = __testables.TEMPLATES.find((template) => template.key === "study");
const dialog = study.definition.screens.lesson.content.find((node) => node.key === "lesson_picture");
const form = dialog.content.find((node) => node.type === "form" && node.table === "study_pictures");
const button = (label) => form.buttons.find((entry) => entry.label === label);
const pictures = {
  key: "study_pictures",
  fields: study.tables.find((table) => table.key === "study_pictures").fields.map((field) => ({ ...field, options: {} }))
};

/** Whether the button labelled `label` is off with the form holding `values` (valid, as the caption is filled in). */
function disabled(label, values) {
  const variables = { form: { ...celSchema(pictures), valid: "bool", changed: "bool", values: "map" } };
  const record = { ...formulaRecord(pictures, null), ...values };
  return evaluateFormula(variables, button(label).disabled, { form: { ...record, valid: true, changed: true, values: {} } }) === true;
}

test("Study's Add my picture waits for a picture to be chosen, and Draw it for me needs only what it shows", () => {
  assert.equal(disabled("Add my picture", { caption: "My bean sprout" }), true, "a caption alone adds nothing");
  assert.equal(disabled("Add my picture", { caption: "My bean sprout", picture: "sprout.png" }), false);
  assert.equal(disabled("Draw it for me", { caption: "A bean on a wet towel" }), false);
});
