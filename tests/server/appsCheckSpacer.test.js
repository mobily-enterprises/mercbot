import assert from "node:assert/strict";
import test from "node:test";
import { checkApp } from "../../packages/apps/src/shared/check.js";

// A spacer (the save check, Material 3) pushes a row's parts apart; anywhere else (a screen, a dialog, a tab, a grid) it
// only adds a gap, as the screen spaces its parts already, so there it is refused, saying where it belongs.
const problems = (definition) => checkApp(definition, []).map((error) => [error.path, error.message]);
const text = { type: "text", value: "Hi" };
const button = { type: "button", label: "Go", do: [{ notify: "Gone" }] };
const screenOf = (content) => ({ home: "a", screens: { a: { content } } });
const REFUSAL = "a spacer pushes apart the parts of a row; anywhere else it only adds a gap (the screen spaces its parts already): leave it out, or put it in a row.";

test("a spacer in a row is accepted", () => {
  assert.deepEqual(problems(screenOf([{ type: "row", content: [text, { type: "spacer" }, button] }])), []);
});

test("a spacer among a screen's parts is refused", () => {
  assert.deepEqual(problems(screenOf([text, { type: "spacer" }, button])), [["screens.a.content[1]", REFUSAL]]);
});

test("a spacer in a dialog is refused", () => {
  assert.deepEqual(problems(screenOf([{ type: "dialog", key: "more", title: "More", content: [text, { type: "spacer" }] }])), [["screens.a.content[0].content[1]", REFUSAL]]);
});

test("a spacer in a tab is refused", () => {
  assert.deepEqual(problems(screenOf([{ type: "tabs", tabs: [{ title: "One", content: [{ type: "spacer" }, text] }] }])), [["screens.a.content[0].tabs[0].content[0]", REFUSAL]]);
});
