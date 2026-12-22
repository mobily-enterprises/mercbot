import assert from "node:assert/strict";
import test from "node:test";
import { checkApp } from "../../packages/apps/src/shared/check.js";
import { toIds, toNames } from "../../packages/apps/src/shared/definitions.js";
import { field } from "../support/appFields.mjs";

// A long form's section headings (Material 3's subheaders): `{ "heading": "Delivery" }` among a form's fields, plain
// words that name the fields under it. The save check takes one wherever a field may be, stores it as it is (it names no
// field), and refuses a heading that isn't plain words or that holds anything else, and a form of headings alone, in words
// the Builder reads.
const tables = [
  { id: "t_orders", key: "orders", label: "Orders", obsolete: false, fields: [field("f_name", "name", "text"), field("f_street", "street", "text"), field("f_town", "town", "text")] }
];
const form = (fields) => ({ type: "form", table: "orders", fields, buttons: [{ type: "button", label: "Add", do: [{ create: { table: "orders", values: "=form.values" } }] }] });
const app = (fields) => ({ home: "a", screens: { a: { content: [form(fields)] } } });
const problems = (fields) => checkApp(app(fields), tables).map((error) => [error.path, error.message]);
const HEADING = 'is a section heading among the form\'s fields: { "heading": "Delivery" }, plain words of 1 to 40 characters naming the fields under it.';

test("a form with a heading among its fields passes the save check", () => {
  assert.deepEqual(problems(["name", { heading: "Delivery" }, "street", "town"]), []);
});

test("a form's heading is stored as it is and read back the same", () => {
  const fields = ["name", { heading: "Delivery" }, "street"];
  const { definition } = toIds(app(fields), tables);
  assert.deepEqual(definition.screens.a.content[0].fields, ["f_name", { heading: "Delivery" }, "f_street"]);
  assert.deepEqual(toNames(definition, tables).screens.a.content[0].fields, fields);
});

test("a public screen's form with a heading passes the save check", () => {
  const definition = {
    home: "a",
    public: { home: "a", tables: { orders: { can: ["create"], write: ["name", "street"] } } },
    screens: { a: { public: true, content: [form(["name", { heading: "Delivery" }, "street"])] } }
  };
  assert.deepEqual(checkApp(definition, tables), []);
});

test("an empty heading is refused", () => {
  assert.deepEqual(problems(["name", { heading: "" }]), [["screens.a.content[0].fields[1].heading", HEADING]]);
});

test("a heading that is a formula is refused", () => {
  assert.deepEqual(problems(["name", { heading: "=form.name" }]), [["screens.a.content[0].fields[1].heading", HEADING]]);
});

test("a heading longer than 40 characters is refused", () => {
  assert.deepEqual(problems(["name", { heading: "Where and when the order should be delivered" }]), [["screens.a.content[0].fields[1].heading", HEADING]]);
});

test("a heading with another setting is refused at that setting", () => {
  assert.deepEqual(problems(["name", { heading: "Delivery", field: "street" }]), [
    ["screens.a.content[0].fields[1].field", 'a heading holds only "heading": put the field after it, as its own entry.']
  ]);
});

test("a form of headings and no field is refused", () => {
  assert.deepEqual(problems([{ heading: "Delivery" }, { heading: "Payment" }]), [
    ["screens.a.content[0].fields", "a form shows at least one field: a heading only names the fields under it."]
  ]);
});
