import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { checkApp } from "../../packages/apps/src/shared/check.js";
import { scriptWrites } from "../../packages/apps/src/shared/listParts.js";

// Rails for what a cheap model builds (D-176, after D-173's): generic, right for any app. A button on an item that
// changes records by a script has its undo; the Builder's skill says what a cheap model gets wrong.
const field = (id, key, type, options = {}) => ({ id, key, label: key, type, options, obsolete: false });
const tables = [{ id: "t_jobs", key: "jobs", label: "Jobs", obsolete: false, fields: [field("f_name", "name", "text", { required: true }), field("f_done", "done", "yesno")] }];
const app = (trailing) => ({
  home: "list",
  screens: { list: { data: { all: { from: "jobs", sort: "name" } }, content: [{ type: "list", rows: "=data.all", title: "=row.name", trailing, empty: "No jobs." }] } }
});
const scripts = [
  { key: "finish", kind: "action", params: [], writes: true },
  { key: "peek", kind: "action", params: [], writes: false },
  { key: "reopen", kind: "action", params: [], writes: true }
];
const problems = (trailing, known = scripts) => checkApp(app(trailing), tables, { scripts: known }).map((error) => [error.path, error.message]);
const run = (script) => ({ runScript: { script, input: { id: "=row.id" } } });

test("a trailing button that changes records with a script and has no undo is refused, and says how to give it one", () => {
  assert.deepEqual(problems({ button: { label: "Finish", do: [run("finish")] } }), [[
    "screens.list.content[0].trailing.button.undo",
    'runs a script that writes (finish) but has no "undo": give it "undo" steps so a slip can be undone, such as { "undo": [{ "runScript": { "script": "<the script that puts it back>", "input": { "id": "=row.id" } } }] }.'
  ]]);
  assert.deepEqual(problems({ button: { label: "Finish", do: [{ if: { when: "=row.done", then: [], else: [run("finish"), run("reopen")] } }] } }), [[
    "screens.list.content[0].trailing.button.undo",
    'runs scripts that write (finish, reopen) but has no "undo": give it "undo" steps so a slip can be undone, such as { "undo": [{ "runScript": { "script": "<the script that puts it back>", "input": { "id": "=row.id" } } }] }.'
  ]], "inside an if too");
});

test("a button with its undo, one that only reads, a built-in step and a menu are left as they were", () => {
  assert.deepEqual(problems({ button: { label: "Finish", do: [run("finish")], undo: [run("reopen")] } }), []);
  assert.deepEqual(problems({ button: { label: "Look", do: [run("peek")] } }), [], "a script that doesn't write");
  assert.deepEqual(problems({ button: { label: "Done", do: [{ update: { record: "=row", set: { done: true } } }] } }), [], "its own steps are the app's to undo");
  assert.deepEqual(problems({ button: { label: "Finish", do: [run("finish")] } }, null), [], "scripts not known");
  assert.deepEqual(problems({ menu: [{ label: "Finish", do: [run("finish")] }] }), [], "a menu's buttons have no undo to give");
});

test("a script writes when its code calls one of the sandbox's writers", () => {
  assert.equal(scriptWrites("async function main(i) { await records.update('jobs', i.id, { done: true }); return {}; }"), true);
  assert.equal(scriptWrites("async function main() { await records.markObsolete('jobs', '1'); }"), true);
  assert.equal(scriptWrites("async function main() { const rows = await records.list('jobs', {}); return { rows }; }"), false);
  assert.equal(scriptWrites(undefined), false);
});

test("the Builder's skill says what a cheap model gets wrong, in rules right for any app", async () => {
  const skill = await readFile(new URL("../../packages/bots/skills/building-apps.md", import.meta.url), "utf8");
  const parts = skill.slice(skill.indexOf("Which part for which job"), skill.indexOf("One primary action a screen"));
  for (const phrase of [
    "Ticking something off (a job done, a thing got, a plant watered) is a checkbox: a records piece's \"tick\" (rows a script works out too), never a row button (refused).",
    "An action that only makes sense in some states of a row",
    '"showIf" on its trailing button, so a tap means one thing',
    "A second view of the same records",
    "is the list's supporting part, never a second main screen",
    "One FAB or one quick add a screen; never an Add button among the content",
    "A trailing button that runs a script that changes records has its \"undo\" (refused without)",
    'Give each main screen "suggestions"'
  ]) assert.ok(parts.includes(phrase), phrase);
});
