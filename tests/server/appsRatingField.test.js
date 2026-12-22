import assert from "node:assert/strict";
import test from "node:test";
import { celSchema, evaluateFormula, formulaRecord, formulaValue, showValue } from "../../packages/apps/src/shared/formulas.js";
import { toCell } from "../../packages/apps/src/shared/sheetColumns.js";
import { FIGURE_TYPES } from "../../packages/apps/src/shared/screenShape.js";
import { fromSheet } from "../../packages/apps/src/server/sheetInput.js";
import { cleanRecord } from "../../packages/apps/src/server/validate.js";
import { FIELD_TYPES, fieldChecks } from "../../packages/apps/src/server/registry.js";
import { createTrial } from "../../packages/apps/src/server/trial.js";
import { field } from "../support/appFields.mjs";

// A rating field (D-334): a number of stars from 1 to its `max`, 3 to 10, 5 when left out, as a field stored without
// one has. It is stored as a number, so formulas, lists and sheets read it as one; people tap and read it as stars.
const SCORE = { ...field("f_score", "score", "rating", { max: 7 }), label: "Score" };
// A rating field as one stored before it took a max of its own: no options at all.
const OLDER = { ...field("f_stars", "stars", "rating", {}), label: "Stars" };
const REVIEWS = { id: "t_reviews", key: "reviews", label: "Reviews", obsolete: false, fields: [field("f_name", "name", "text"), SCORE, OLDER] };
const refused = (input) => assert.throws(() => cleanRecord(REVIEWS, input), (error) => error.code === "apps_value_rating_invalid", JSON.stringify(input));
const checkRefused = (input) => assert.throws(() => fieldChecks("rating", input), (error) => error.code === "apps_field_check_invalid", JSON.stringify(input));

test("a rating is one of the field types a table can have", () => {
  assert.equal(FIELD_TYPES.includes("rating"), true);
});

test("a rating keeps a whole number of stars, typed or sent as a number", () => {
  assert.deepEqual(cleanRecord(REVIEWS, { score: 7, stars: "4" }), { f_score: 7, f_stars: 4 });
});

test("a rating refuses no stars, part of a star and more stars than it has", () => {
  for (const score of [0, 2.5, 8, "lots"]) refused({ score });
});

test("a rating stored without a max has 5 stars", () => {
  assert.deepEqual(cleanRecord(REVIEWS, { stars: 5 }), { f_stars: 5 });
  refused({ stars: 6 });
});

test("a rating's refusal says how many stars it has", () => {
  assert.throws(() => cleanRecord(REVIEWS, { score: 9 }), { message: "Score: must be a whole number of stars from 1 to 7." });
});

test("a rating's max is how many stars it has, kept only when given", () => {
  assert.deepEqual(fieldChecks("rating", { max: 10 }), { max: 10 });
  assert.deepEqual(fieldChecks("rating", { options: { max: "3" } }), { max: 3 });
  assert.deepEqual(fieldChecks("rating", {}), {});
});

test("a rating has 3 to 10 stars, whole ones", () => {
  for (const max of [2, 11, 4.5, "many"]) checkRefused({ max });
});

test("a rating has no min, pattern or unique", () => {
  for (const input of [{ min: 1 }, { pattern: "[0-9]" }, { unique: true }]) checkRefused(input);
});

test("a rating's default is one of its own stars", () => {
  assert.deepEqual(fieldChecks("rating", { max: 7, default: 6 }), { max: 7, default: 6 });
  checkRefused({ default: 6 });
});

test("a rating shows as its stars, filled then empty", () => {
  assert.equal(showValue(SCORE, 4), "★★★★☆☆☆");
  assert.equal(showValue(OLDER, 2), "★★☆☆☆");
});

test("a record from before its table had a rating shows it as not set", () => {
  assert.equal(showValue(SCORE, undefined), "—");
});

test("formulas read a rating as a number, and an empty one as 0", () => {
  assert.equal(celSchema(REVIEWS).score, "double");
  assert.equal(Object.is(formulaValue(SCORE, null), -0), true);
  const record = formulaRecord(REVIEWS, { id: "1", name: "Ana", score: 6 });
  assert.equal(evaluateFormula({ row: celSchema(REVIEWS) }, "=row.score >= 5.0 && row.stars == 0.0", { row: record }), true);
});

test("a table shows a rating's column as a figure", () => {
  assert.equal(FIGURE_TYPES.has("rating"), true);
});

test("a sheet's rating is its number of stars, both ways", () => {
  assert.equal(toCell(SCORE, 6, false), 6);
  assert.deepEqual(cleanRecord(REVIEWS, fromSheet(REVIEWS, { f_score: "6", f_stars: 3 }, new Map())), { f_score: 6, f_stars: 3 });
});

/** A tryout of a screen with a form for a new review, and the review form's fields. */
async function triedForm(fields) {
  const runtime = { query: async () => ({ records: [], total: 0 }), action: async () => ({ effects: [], practice: { changes: [] } }) };
  const trial = createTrial({ apps: {}, runtime, scripts: {} });
  const screen = { content: [{ type: "form", table: "reviews", fields, buttons: [] }] };
  const prepared = { version: { draft: true }, definition: { home: "main", screens: { main: screen } }, tables: [REVIEWS], functions: undefined };
  return trial.tryScreen({ options: {} }, { slug: "reviews" }, { prepared, phone: true });
}

test("a tryout says a form's rating is drawn as its stars to tap", async () => {
  const { shown, phone } = await triedForm(["name", "score", "stars"]);
  assert.deepEqual(shown.parts[0].drawn, ["score as 7 stars to tap", "stars as 5 stars to tap"]);
  assert.deepEqual(phone.parts, ['form "new reviews", score as 7 stars to tap, stars as 5 stars to tap']);
});

test("a tryout's form without a rating says nothing of stars", async () => {
  const { shown, phone } = await triedForm(["name"]);
  assert.equal(shown.parts[0].drawn, undefined);
  assert.deepEqual(phone.parts, ['form "new reviews"']);
});
