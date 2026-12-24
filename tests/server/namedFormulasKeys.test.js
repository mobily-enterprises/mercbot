import assert from "node:assert/strict";
import test from "node:test";
import { evaluateFormula } from "../../packages/apps/src/shared/formulas.js";
import { withNamedFormulas } from "../../packages/apps/src/shared/namedFormulas.js";

// Formula environments and parsed formulas are kept per server process, for every home, under their functions' id (D-78).
// Two apps' named formulas that differ get different ids whatever they hold: these two sets were found to share a 32-bit
// hash of their text, which an id made from that hash would have run as one.
const FIRST = { with_vat: { params: ["amount"], formula: "=amount * 1.2 + 0.0 * 47479.0" } };
const SECOND = { with_vat: { params: ["amount"], formula: "=amount * 2.0 + 0.0 * 319296.0" } };

test("two apps' named formulas that differ are each run as their own, whatever they hold", () => {
  const variables = { price: "double" };
  assert.equal(evaluateFormula(variables, "=with_vat(price)", { price: 10 }, withNamedFormulas(FIRST)), 12);
  assert.equal(evaluateFormula(variables, "=with_vat(price)", { price: 10 }, withNamedFormulas(SECOND)), 20);
});
