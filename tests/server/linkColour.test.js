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

/** The selector of the one rule that gives links the link role. */
async function linkRule() {
  const css = await readFile(new URL("../../src/styles/mercbot.css", import.meta.url), "utf8");
  const rules = [];
  postcss.parse(css).walkRules(/^a\b/u, (rule) => rule.walkDecls("color", (decl) => decl.value.includes("--v-theme-link") && rules.push(rule.selector)));
  assert.equal(rules.length, 1);
  return rules[0];
}

test("a link takes the link role unless it is one of Vuetify's parts", async () => {
  const selector = await linkRule();
  const takes = (classes) => coloured(selector, classes);
  assert.deepEqual(["", "nav-item", "mb-link", "rev-note"].map(takes), [true, true, true, true]);
  assert.deepEqual(["v-btn v-btn--variant-flat", "mb-pill v-chip", "x v-list-item"].map(takes), [false, false, false]);
});

// The rule weighs what `a` alone does, so a component's own class still wins over it (a pill drawn as a link, the help
// centre's Open Mercbot): its Vuetify test sits inside :where(), which weighs nothing. Written plainly, its attribute
// tests outweighed every one-class rule and put link blue on those links' labels.
test("a link a component styles with its class keeps the component's colours: the link rule weighs what a plain a does", async () => {
  const weighed = [];
  selectorParser((root) => root.first.each((node) => {
    if (!(node.type === "pseudo" && node.value === ":where")) weighed.push(String(node));
  })).processSync(await linkRule());
  assert.deepEqual(weighed, ["a"]);
});
