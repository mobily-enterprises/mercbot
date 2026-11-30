import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import postcss from "postcss";
import selectorParser from "postcss-selector-parser";

// Links are the link role (src/styles/mercbot.css), except a Vuetify part drawn as a link, which keeps its own colours.
const MATCHES = { "^=": (value, part) => value.startsWith(part), "*=": (value, part) => value.includes(part) };

/** Whether the link rule's selector, an `a` with :not([class…]) conditions, takes a link with these classes. */
function coloured(selector, classes) {
  const conditions = [];
  selectorParser((root) => root.walkAttributes((node) => conditions.push(node))).processSync(selector);
  return conditions.every((node) => !MATCHES[node.operator](classes, node.value));
}

test("a link takes the link role unless it is one of Vuetify's parts", async () => {
  const css = await readFile(new URL("../../src/styles/mercbot.css", import.meta.url), "utf8");
  const rules = [];
  postcss.parse(css).walkRules(/^a\b/u, (rule) => rule.walkDecls("color", (decl) => decl.value.includes("--v-theme-link") && rules.push(rule.selector)));
  assert.equal(rules.length, 1);
  const takes = (classes) => coloured(rules[0], classes);
  assert.deepEqual(["", "nav-item", "mb-link", "rev-note"].map(takes), [true, true, true, true]);
  assert.deepEqual(["v-btn v-btn--variant-flat", "mb-pill v-chip", "x v-list-item"].map(takes), [false, false, false]);
});
