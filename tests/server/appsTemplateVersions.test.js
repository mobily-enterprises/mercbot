import assert from "node:assert/strict";
import test from "node:test";
import { withTemplateState } from "../../packages/apps/src/server/templateFollow.js";
import { __testables, templateVersionNow } from "../../packages/apps/src/server/templates.js";

// The Apps list (every page's sidebar) says of each app made from a template whether its template has improved: each
// template's version is a hash of its whole JSON, worked out once and kept with the template, not on every list
// (the speed pass: 60 apps' states took 16 ms a list, now 0.2 ms).
const { TEMPLATES, templateVersionOf } = __testables;

test("the Apps list works out each template's version once, not on every list", () => {
  const apps = TEMPLATES.map((template) => ({ templateKey: template.key, templateVersion: "older" }));
  const first = apps.map(withTemplateState);
  assert.ok(first.every((app) => app.templateUpdate), "each app made from an older version has its update");
  // The version is kept with the template while its parts are the same objects: one changed inside, which a template's
  // parts never are, shows the next list reads the kept version rather than working it out again.
  const budget = TEMPLATES.find((template) => template.key === "budget");
  const current = { templateKey: "budget", templateVersion: templateVersionNow("budget") };
  const had = Object.hasOwn(budget.definition, "home");
  const home = budget.definition.home;
  budget.definition.home = "elsewhere";
  try {
    assert.deepEqual(apps.map(withTemplateState), first);
    assert.equal(withTemplateState(current).templateUpdate, false, "the kept version, never worked out again");
  } finally {
    if (had) budget.definition.home = home;
    else delete budget.definition.home;
  }
});

test("a template given new parts has a new version, and the same parts keep theirs", () => {
  const budget = TEMPLATES.find((template) => template.key === "budget");
  const copy = { ...budget };
  const before = templateVersionOf(copy);
  assert.equal(templateVersionOf(copy), before);
  assert.equal(templateVersionNow("budget"), before);
  copy.definition = { ...copy.definition, home: "elsewhere" };
  assert.notEqual(templateVersionOf(copy), before, "a new definition is hashed again");
});
