import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { checkApp } from "../../packages/apps/src/shared/check.js";
import { field } from "../support/appFields.mjs";

// What the platform already does that the Builder's guide (building-apps.md) has to say, or a Builder rebuilds it by
// hand: a totals query's grand total, a preset filling a form's shown fields, a record's history, import and export, a
// tags field's fixed choices, and a form field shown or required by a formula; and removing a field, which is
// field_remove's card, never something the guide reads as forbidden.
const guide = readFileSync(new URL("../../packages/bots/skills/building-apps.md", import.meta.url), "utf8");
const DEALS = { id: "t_deals", key: "deals", label: "Deals", obsolete: false, fields: [field("f_name", "name", "text", { required: true }), field("f_status", "status", "choice", { choices: ["Open", "Won", "Lost"] }), field("f_reason", "reason", "text")] };

test("the guide teaches a totals query's grand total", () => {
  assert.match(guide, /"grandTotal": true \(it needs groupBy\)/u);
});

test("the guide teaches that a preset fills the fields a form shows", () => {
  assert.match(guide, /"preset" also fills the fields its form shows/u);
});

test("the guide sends Builders to a record's history and to import and export, never a log table or a script", () => {
  assert.match(guide, /Every record keeps its history/u);
  assert.match(guide, /Import \(a spreadsheet, each row checked like a save\) and Export/u);
});

test("the guide teaches a tags field's fixed choices", () => {
  assert.match(guide, /A tags field given "choices" is a multiple choice of those values only/u);
});

test("the guide's form field shown and required by a formula passes the save check", () => {
  const entry = JSON.parse(/\{ "field": "reason", "showIf": [^}]+\}/u.exec(guide)?.[0] ?? "null");
  assert.ok(entry, "the guide shows a form field with showIf and required");
  const screen = { data: { deal: { record: "deals", id: "=params.id" } }, params: { id: { type: "string" } }, content: [{ type: "form", record: "=data.deal", fields: ["name", "status", entry] }] };
  assert.deepEqual(checkApp({ home: "deal", screens: { deal: screen } }, [DEALS]), []);
});

test("the guide names field_remove as how a field goes, the person confirming on its card", () => {
  assert.match(guide, /Removing a field is field_remove: it only shows the person a card/u);
  assert.match(guide, /nothing changes until they confirm on it/u);
  assert.doesNotMatch(guide, /Never remove fields or tables yourself/u);
});
