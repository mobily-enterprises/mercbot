import assert from "node:assert/strict";
import test from "node:test";
import { fieldByNames, rollupByNames } from "../../packages/apps/src/shared/calculated.js";
import { mapBots } from "../../packages/apps/src/shared/definitions.js";
import { field } from "../support/appFields.mjs";

// What is stored by id is read by current names (D-35, D-78): a roll-up's settings and a calculated field's formula as a
// browser or a bot gets them, and an askBot step's bot, by id when saved and by name when shown.
const lines = { id: "t_lines", key: "lines", fields: [field("f_amount", "amount", "money"), field("f_inv", "invoice", "link", { target: "t_inv" })] };
const rollup = (settings) => field("f_total", "total", "money", { rollup: { from: "t_lines", link: "f_inv", measure: "sum", ...settings } });

test("a roll-up stored by ids reads back by its tables' and fields' names", () => {
  assert.deepEqual(rollupByNames([lines], rollup({ field: "f_amount", where: "=f_amount > 0.0" })), { from: "lines", link: "invoice", measure: "sum", field: "amount", where: "=amount > 0.0" });
});

test("a roll-up's measured field no longer there keeps its id", () => {
  assert.deepEqual(rollupByNames([lines], rollup({ field: "f_gone" })), { from: "lines", link: "invoice", measure: "sum", field: "f_gone" });
});

test("a roll-up's field as a browser gets it has its settings by names", () => {
  const orders = { id: "t_inv", key: "invoices", fields: [rollup({ measure: "count" })] };
  assert.deepEqual(fieldByNames(orders, orders.fields[0], [orders, lines]).options, { rollup: { from: "lines", link: "invoice", measure: "count" } });
});

test("a calculated field as a browser gets it has its formula by names", () => {
  const orders = { id: "t_o", key: "orders", fields: [field("f_p", "price", "money"), field("f_q", "quantity", "number"), field("f_s", "subtotal", "money", { formula: "=f_p * f_q" })] };
  assert.deepEqual(fieldByNames(orders, orders.fields[2]), { ...orders.fields[2], options: { formula: "=price * quantity" } });
  assert.equal(fieldByNames(orders, orders.fields[0]), orders.fields[0], "a typed field as it is");
});

// Two askBot steps, one on a button and one inside an if in a row.
const asking = (first, second) => ({
  home: "a",
  screens: {
    a: {
      content: [
        { type: "button", label: "Ask", do: [{ askBot: { bot: first, task: '="x"' } }] },
        { type: "row", content: [{ type: "button", label: "Ask again", do: [{ if: { when: "=true", then: [{ askBot: { bot: second, task: '="y"' } }] } }] }] }
      ]
    }
  }
});
const SECOND = "screens.a.content[1].content[0].do[0].if.then[0].askBot.bot";

test("a saved askBot names its bot by id, wherever the step is", () => {
  const ids = { Otto: "11", Ada: "12" };
  assert.deepEqual(mapBots(asking("Otto", "Ada"), (name) => ids[name] ?? null), { definition: asking("11", "12"), errors: [] });
});

test("an askBot naming no bot of the home is refused at its bot", () => {
  const { errors } = mapBots(asking("Otto", "Nobody"), (name) => ({ Otto: "11" })[name] ?? null);
  assert.deepEqual(errors, [{ path: SECOND, message: 'There\'s no bot called "Nobody" in this home.' }]);
});

test("a shown askBot names its bot by its current name", () => {
  const names = { 11: "Otto", 12: "Ada" };
  assert.deepEqual(mapBots(asking("11", "12"), (id) => names[id] ?? "(removed bot)").definition, asking("Otto", "Ada"));
});
