import assert from "node:assert/strict";
import test from "node:test";
import { evaluateFormula } from "../../packages/apps/src/shared/formulas.js";
import { withNamedFormulas } from "../../packages/apps/src/shared/namedFormulas.js";
import { __testables } from "../../packages/apps/src/server/templates.js";

// Members and renewals' member page: Renew brings back an active or lapsed member, never a cancelled one, whose page
// offers no Renew (its showIf; the page's own "Renews" label means an app test's `hides` can't tell the button apart).
const memberships = __testables.TEMPLATES.find((template) => template.key === "memberships");
const record = memberships.definition.screens.member.content.find((part) => part.type === "record");
const shownFor = (label, status) => evaluateFormula({ row: "map" }, record.actions.find((action) => action.label === label).showIf, { row: { status } }, withNamedFormulas(memberships.definition.formulas, null));

test("a cancelled member's page offers no Renew", () => {
  assert.deepEqual(["Active", "Lapsed", "Cancelled"].map((status) => shownFor("Renew", status)), [true, true, false]);
});
