import assert from "node:assert/strict";
import test from "node:test";
import { evaluateFormula } from "../../packages/apps/src/shared/formulas.js";
import { withNamedFormulas } from "../../packages/apps/src/shared/namedFormulas.js";
import { __testables } from "../../packages/apps/src/server/templates.js";

// Event sign-ups' confirmation email, the words a visitor gets once they sign up, worked out from its formulas as the
// public form's onSubmit sends them (appsSending tests the sending itself).
const { definition } = __testables.TEMPLATES.find((template) => template.key === "event_signups");
const form = definition.screens.join.content.find((part) => part.type === "form");
const { email } = form.onSubmit.find((step) => step.email);
const said = (formula, scope) => evaluateFormula(Object.fromEntries(Object.keys(scope).map((name) => [name, "map"])), formula, scope, withNamedFormulas(definition.formulas, null));

test("Event sign-ups' confirmation email goes to the visitor, with the event's title and day", () => {
  const scope = {
    record: { name: "Rosa", email: "rosa@example.com", guests: 1 },
    data: { event: { title: "Summer fair", starts: "2026-06-13T10:00:00.000Z" } }
  };
  assert.deepEqual([said(email.to, scope), said(email.subject, scope), said(email.text, scope)], [
    "rosa@example.com",
    "You're signed up: Summer fair",
    "Thanks, Rosa. See you on 13 Jun."
  ]);
});
