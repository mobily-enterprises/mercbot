import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import test from "node:test";
import { checkApp } from "../../packages/apps/src/shared/check.js";
import { evaluateFormula } from "../../packages/apps/src/shared/formulas.js";
import { listSelects } from "../../packages/apps/src/server/listSelects.js";
import { field } from "../support/appFields.mjs";

// A multiple select keeps a list (D-283, amended 2026-12-16): what's ticked is a list screen value (["Cats", "Dogs"]),
// an empty one when nothing is, which a list's filter reads as all; a list query keeps the ticked ones with
// `field in state.x`, so a choice whose value has a comma in it is one choice. The save check refuses the old way,
// `state.x.split(",")`, in plain words; apps saved before are rewritten (listSelects, run by a migration).
const tables = [
  {
    id: "t_pets",
    key: "pets",
    label: "Pets",
    obsolete: false,
    fields: [field("f_name", "name", "text", { required: true }), field("f_owner", "owner", "text"), field("f_note", "note", "text")]
  }
];
const ALL_OR_TICKED = "=size(state.owners) == 0 || owner in state.owners";
const select = { type: "select", label: "Owners", bind: "state.owners", rows: "=data.owners", option: "=row.key", value: "=row.key", multiple: true };
const app = ({ state = { owners: { type: "list", default: [] } }, where = ALL_OR_TICKED, content = [] } = {}) => ({
  home: "pets",
  navigation: { items: [{ screen: "pets", label: "Pets", icon: "notes" }] },
  screens: {
    pets: {
      state,
      data: { owners: { from: "pets", groupBy: "owner" }, pets: { from: "pets", where } },
      content: [select, { type: "list", rows: "=data.pets", title: "=row.name", empty: "No pets yet." }, ...content]
    }
  }
});
const messages = (definition) => checkApp(definition, tables).map((error) => `${error.path}: ${error.message}`);
const variables = { state: { owners: "list<string>" }, owner: "string" };
const keeps = (owner, owners) => evaluateFormula(variables, ALL_OR_TICKED, { state: { owners }, owner });

test("a multiple select keeps a list screen value its list's filter reads with in", () => {
  assert.deepEqual(messages(app()), []);
});

test("a choice whose value has a comma in it is one ticked choice in the list", () => {
  assert.equal(keeps("Smith, Jo", ["Smith, Jo", "Lee"]), true);
  assert.equal(keeps("Smith", ["Smith, Jo", "Lee"]), false);
  assert.equal(keeps("Jo", ["Smith, Jo", "Lee"]), false);
});

test("nothing ticked is an empty list, and the filter then keeps every record", () => {
  assert.equal(keeps("Smith, Jo", []), true);
  assert.equal(keeps("", []), true);
});

test("a multiple select's value split at commas is refused, saying to use in", () => {
  const where = '=state.owners == "" || owner in state.owners.split(",")';
  assert.deepEqual(messages(app({ state: { owners: { type: "string", default: "" } }, where })), [
    'screens.pets.data.pets.where: state.owners is the list its multiple select keeps, so a choice with a comma in it stays one choice: write "owner in state.owners" ' +
      '(with "size(state.owners) == 0 ||" before it, for all while nothing is ticked), never state.owners.split(",").',
    'screens.pets.content[0].bind: must be state.<name> of a declared list screen value ("type": "list", "default": []): what\'s ticked, a list of their values.'
  ]);
  assert.deepEqual(messages(app({ where: "=owner in state.owners.split(\",\")" })), [
    'screens.pets.data.pets.where: state.owners is the list its multiple select keeps, so a choice with a comma in it stays one choice: write "owner in state.owners" ' +
      '(with "size(state.owners) == 0 ||" before it, for all while nothing is ticked), never state.owners.split(",").'
  ]);
});

test("a select that picks one keeps a text screen value", () => {
  const one = { ...app(), screens: { pets: { ...app().screens.pets, content: [{ ...select, multiple: undefined }] } } };
  assert.deepEqual(messages(one), [
    'screens.pets.content[0].bind: must be state.<name> of a declared text screen value: what\'s picked.'
  ]);
});

/** An app saved before multiple selects kept lists: its screen value text, its filter splitting it at commas. */
const before = () => ({
  ...app({
    state: { owners: { type: "string", default: "" }, notes: { type: "string", default: "" } },
    where: '=state.owners == "" || owner in state.owners.split(",")',
    content: [{ type: "text", value: '=state.owners != "" ? "Some owners" : "Every owner"' }, { type: "text", value: '=size(state.notes.split(",")) > 1 ? "Several notes" : "One note"' }]
  }),
  tests: [{ name: "Jo's pets", steps: [{ state: { owners: "Smith,Lee" }, expect: { shows: ["Rex"] } }] }]
});

test("an app saved before is rewritten: its multiple select's value a list, its filter reading it with in", () => {
  const { definition, changed, left } = listSelects(before());
  assert.equal(changed, 1);
  assert.equal(left, 0);
  const screen = definition.screens.pets;
  assert.deepEqual(screen.state.owners, { type: "list", default: [] });
  assert.equal(screen.data.pets.where, "=size(state.owners) == 0 || owner in state.owners");
  assert.equal(screen.content[2].value, '=size(state.owners) > 0 ? "Some owners" : "Every owner"');
  assert.deepEqual(definition.tests[0].steps[0].state, { owners: ["Smith", "Lee"] });
  assert.deepEqual(messages(definition), []);
});

test("the rewrite leaves a split of any other screen value as it is", () => {
  const { definition } = listSelects(before());
  assert.deepEqual(definition.screens.pets.state.notes, { type: "string", default: "" });
  assert.equal(definition.screens.pets.content[3].value, '=size(state.notes.split(",")) > 1 ? "Several notes" : "One note"');
});

test("the rewrite run again changes nothing", () => {
  const once = listSelects(before()).definition;
  const twice = listSelects(structuredClone(once));
  assert.equal(twice.changed, 0);
  assert.deepEqual(twice.definition, once);
});

test("a multiple select's value used any other way is left as it was, and counted", () => {
  const used = before();
  used.screens.pets.content.push({ type: "text", value: '="Owners: " + state.owners' });
  const { definition, changed, left } = listSelects(used);
  assert.deepEqual([changed, left], [0, 1]);
  assert.deepEqual(definition, used);
});

test("no ready-made app has a multiple select to rewrite", async () => {
  const folder = new URL("../../packages/apps/templates/", import.meta.url);
  const names = (await readdir(folder)).filter((name) => name.endsWith(".json"));
  assert.ok(names.length > 10);
  for (const name of names) {
    const template = JSON.parse(await readFile(new URL(name, folder), "utf8"));
    assert.equal(listSelects(template.definition ?? template).changed + listSelects(template.definition ?? template).left, 0, name);
  }
});
