import assert from "node:assert/strict";
import test from "node:test";
import { evaluateFormula } from "../../packages/apps/src/shared/formulas.js";
import { withNamedFormulas } from "../../packages/apps/src/shared/namedFormulas.js";
import { __testables } from "../../packages/apps/src/server/templates.js";

// Members and renewals' member page: Renew brings back an active or lapsed member, never a cancelled one, whose page
// offers no Renew (its showIf; the page's own "Renews" label means an app test's `hides` can't tell the button apart).
// Each member is a Yearly one with no renewal date unless `row` says otherwise: the showIf reads the plan, the date and
// renews_soon, as the page has them.
const memberships = __testables.TEMPLATES.find((template) => template.key === "memberships");
const record = memberships.definition.screens.member.content.find((part) => part.type === "record");
const shownFor = (label, status, row = {}) => evaluateFormula({ row: "map" }, record.actions.find((action) => action.label === label).showIf, { row: { plan: "Yearly", renews: "", renews_soon: false, status, ...row } }, withNamedFormulas(memberships.definition.formulas, null));

test("a cancelled member's page offers no Renew", () => {
  assert.deepEqual(["Active", "Lapsed", "Cancelled"].map((status) => shownFor("Renew", status)), [true, true, false]);
});

// A Life member never renews (next_renewal keeps their date): with no date, Renew would only say "Renewed." and change
// nothing, so it isn't offered, as it is to a member of any other plan with no date.
test("an active Life member with no renewal date is offered no Renew, a Yearly one is", () => {
  assert.deepEqual(["Life", "Yearly"].map((plan) => shownFor("Renew", "Active", { plan })), [false, true]);
});
