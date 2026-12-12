import assert from "node:assert/strict";
import test from "node:test";
import { evaluateFormula } from "../../packages/apps/src/shared/formulas.js";
import { withNamedFormulas } from "../../packages/apps/src/shared/namedFormulas.js";
import { __testables } from "../../packages/apps/src/server/templates.js";

// Goals and key results colour a key result's progress chip by how far it has got (pct_tone): done at 100% and past it,
// on its way from 70%, behind from 40%, and in danger below.
const okrs = __testables.TEMPLATES.find((template) => template.key === "okrs");
const tone = (progress) => evaluateFormula({ p: "double" }, "=pct_tone(p)", { p: progress }, withNamedFormulas(okrs.definition.formulas, null));

test("a key result's progress chip is success from 100%, primary from 70%, warning from 40% and danger below", () => {
  assert.deepEqual([110, 100, 99.9, 70, 69.9, 40, 39.9, 0, -20].map(tone), ["success", "success", "primary", "primary", "warning", "warning", "danger", "danger", "danger"]);
});
