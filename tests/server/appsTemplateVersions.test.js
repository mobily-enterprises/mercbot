import assert from "node:assert/strict";
import test from "node:test";
import { withTemplateState } from "../../packages/apps/src/server/templateFollow.js";
import { __testables, templateVersionNow } from "../../packages/apps/src/server/templates.js";

// The Apps list (every page's sidebar) says of each app made from a template whether its template has improved: each
// template's version is a hash of its whole JSON, worked out once and kept with the template, not on every list
// (the speed pass: 60 apps' states took 16 ms a list, now 0.2 ms).
const { TEMPLATES, templateVersionOf } = __testables;

test("the Apps list works out each template's version once, not on every list", (context) => {
  const apps = TEMPLATES.map((template) => ({ templateKey: template.key, templateVersion: "older" }));
  const first = apps.map(withTemplateState);
  const stringify = context.mock.method(JSON, "stringify");
  const again = apps.map(withTemplateState);
  assert.equal(stringify.mock.callCount(), 0, "no template is turned into JSON again");
  assert.deepEqual(again, first);
  assert.ok(again.every((app) => app.templateUpdate), "each app made from an older version has its update");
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
