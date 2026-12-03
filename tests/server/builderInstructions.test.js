import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { toolSchema } from "@jskit-ai/agent/server";
import { checkApp } from "../../packages/apps/src/shared/check.js";
import { instructionsFor } from "../../packages/bots/src/server/botAgent.js";
import { buildBuilderTools } from "../../packages/bots/src/server/builderTools.js";
import { SCRIPT_GUIDE } from "../../packages/bots/src/server/scriptWriter.js";

// The Builder's script abilities live in its instructions, so a long chat never drops them (owner,
// 2026-10-29); other bots don't get them.
test("only the Builder's instructions describe scripts", () => {
  const builder = instructionsFor({ id: "1", name: "Bea", isBuilder: true });
  for (const phrase of ["script_write", "script_save", "- rule:", "- function:", "- job:", "- source:", "- action:", "BotApp Center → Scripts"]) assert.ok(builder.includes(phrase), phrase);
  assert.ok(!instructionsFor({ id: "2", name: "Otto" }).includes("script_write"));
});

// A calculated field (D-78) isn't stored: lists filter and sort by it only when it's arithmetic over number fields
// (D-140), never group by it, and a sum or average of one adds up at most 5,000 records. The owner (2026-11-12): keep the limits, and make them clear up front. The Builder's
// instructions, and the descriptions of the tools that add a field or change its formula as the model is shown them,
// tell it to say so whenever it adds one, and to offer a stored field when the person will want to filter, sort or
// group by the value. This checks the wording the model gets; no model is called.
test("the Builder is told to say what a calculated field can and can't do, and to offer a stored field instead", () => {
  const builder = instructionsFor({ id: "1", name: "Bea", isBuilder: true });
  for (const phrase of ["only when it's a number or amount worked out by arithmetic over number fields", "never group by it", "at most 5,000 records", "Whenever you add one, tell the person so", "offer a stored field instead"]) {
    assert.ok(builder.includes(phrase), phrase);
  }
  assert.ok(!instructionsFor({ id: "2", name: "Otto" }).includes("offer a stored field"), "only the Builder adds fields");

  const tools = buildBuilderTools({ apps: {}, call: {}, actor: async () => null, ctx: async () => null, failed: (error) => ({ error }), after: [], scriptModel: null });
  const shown = (tool) => `${tool.description}\n${JSON.stringify(toolSchema(tool.inputSchema))}`;
  for (const tool of [tools.tableCreate, tools.fieldAdd]) {
    for (const phrase of ["filter and sort by a calculated field only when it's a number or amount worked out by arithmetic", "never group by one", "at most 5,000 records", "tell the person so when you add one", "offer a stored field"]) {
      assert.ok(shown(tool).includes(phrase), `${tool.id}: ${phrase}`);
    }
  }
  for (const phrase of ["lists filter and sort by it only while it's arithmetic over number fields, and never group by it", "offer a stored field"]) {
    assert.ok(shown(tools.fieldFormula).includes(phrase), `field_formula: ${phrase}`);
  }
});

// What apps can do now (D-137–D-140): the Builder's instructions, its skill and its tools tell it each new part, step,
// field option, schedule and host call, the patterns to use them for, and what an owner or admin must switch on. This
// checks the wording the model gets; no model is called.
test("the Builder knows what apps can do now, and when to use each", async () => {
  const builder = instructionsFor({ id: "1", name: "Bea", isBuilder: true });
  for (const phrase of [
    "\"=params.event\"", "\"search\": true", "time zone", "\"=quantity <= reorder_level\"", "line items", "roll-up field", "board", "calendar", "timeline",
    "field check (min, max, pattern, unique)", "actor.id (and actor.role)", "\"confirm\"", "\"if\"", "docs.pdf", "attach", "notify.member", "\"onSubmit\"",
    "What it sends by itself", "all or nothing", "app's draft", "private", "Who can see it"
  ]) assert.ok(builder.includes(phrase), `rules: ${phrase}`);
  assert.ok(!instructionsFor({ id: "2", name: "Otto" }).includes("Who can see it"), "only the Builder builds apps");

  const skill = await readFile(new URL("../../packages/bots/skills/building-apps.md", import.meta.url), "utf8");
  for (const phrase of [
    "\"type\": \"lines\"", "rollup", "\"type\": \"records\"", "- board:", "- calendar:", "- timeline:", "- cards:", "- gallery:", "- feed:", "\"if\":", "\"confirm\"", "field_checks", "\"onSubmit\"",
    "notify.member", "docs.pdf", "attach", "Private tables", "app's draft", "people.me", "\"15min\"", "addDays", "\"by\": \"week\" | \"month\""
  ]) assert.ok(skill.toLowerCase().includes(phrase.toLowerCase()), `skill: ${phrase}`);

  for (const phrase of ["people.me()", "notify.member", "notify.email", "docs.pdf", "attach:", "a rule has half a second", "all or nothing", "today() → \"YYYY-MM-DD\": today's date in the home's time zone"]) {
    assert.ok(SCRIPT_GUIDE.includes(phrase), `script guide: ${phrase}`);
  }

  const tools = buildBuilderTools({ apps: {}, call: {}, actor: async () => null, ctx: async () => null, failed: (error) => ({ error }), after: [], scriptModel: null });
  const shown = (tool) => `${tool.description}\n${JSON.stringify(toolSchema(tool.inputSchema))}`;
  const fieldAdd = Object.keys(toolSchema(tools.fieldAdd.inputSchema).properties);
  for (const name of ["rollup", "min", "max", "pattern", "patternMessage", "unique"]) assert.ok(fieldAdd.includes(name), `field_add takes ${name}`);
  assert.match(shown(tools.fieldChecks), /required, min, max, pattern/u);
  assert.match(shown(tools.scriptSave), /goes into the app's draft/u);

  // Pictures, templates and shared lists (D-141): the tools offer them and the skill says when to use each.
  assert.match(shown(tools.appSetIcon), /make_picture/u);
  assert.ok(shown(tools.appSetIcon).includes("receiptLong") && shown(tools.appCreate).includes("receiptLong"), "the app icons");
  assert.match(shown(tools.templateList), /corporate.*business.*family.*personal/su);
  for (const phrase of ["App icons", "app_set_icon", "list_items", "\"kind\"", "{ \"field\": \"group\", \"label\": \"Aisle\" }"]) {
    assert.ok(skill.includes(phrase), `skill: ${phrase}`);
  }
});

// Progress bars, celebrations and reading a record's file (D-143): the Builder's skill says how to write each and when,
// its instructions name them among the patterns, and the script writer knows docs.text. No model is called.
test("the Builder knows progress bars, celebrations and reading a record's file as text", async () => {
  const skill = await readFile(new URL("../../packages/bots/skills/building-apps.md", import.meta.url), "utf8");
  for (const phrase of ["progress (value, max, label)", "{ \"celebrate\": ", "docs.text({ record: { table, id }, field })"]) {
    assert.ok(skill.includes(phrase), `skill: ${phrase}`);
  }
  const builder = instructionsFor({ id: "1", name: "Bea", isBuilder: true });
  for (const phrase of ["a progress bar", "\"celebrate\"", "docs.text"]) assert.ok(builder.includes(phrase), `rules: ${phrase}`);
  assert.ok(SCRIPT_GUIDE.includes("await docs.text({ record: { table, id }, field }) → { name, text, more }"), "script guide: docs.text");
});

// An app's own bot and a link field's choices from a list (D-144): the skill and the script guide say how they work.
test("the Builder knows a link field's choices from a list, and that an app's AI work goes to its own bot", async () => {
  const skill = await readFile(new URL("../../packages/bots/skills/building-apps.md", import.meta.url), "utf8");
  for (const phrase of ['"choices": "=data.', "the app's own bot"]) assert.ok(skill.includes(phrase), `skill: ${phrase}`);
  assert.ok(SCRIPT_GUIDE.includes("\"default\" is the app's own bot when it came with one, else the home's main one"), "script guide: default bot");
});

// Each person's own (D-145): the Builder makes a table personal for anything that's each person's, and never filters by
// who is looking itself. Its skill, its instructions and the script guide say so.
test("the Builder makes each person's own data a personal table, never a filter by who is looking", async () => {
  const skill = await readFile(new URL("../../packages/bots/skills/building-apps.md", import.meta.url), "utf8");
  for (const phrase of ['"personal": true', "never filter by me.id yourself", "progress, answers, scores, votes, preferences"]) assert.ok(skill.includes(phrase), `skill: ${phrase}`);
  const builder = instructionsFor({ id: "1", name: "Bea", isBuilder: true });
  assert.ok(builder.includes("each person's own") && builder.includes("personal table"), "rules: personal tables");
  assert.ok(SCRIPT_GUIDE.includes("A job adding to a personal table sets whose"), "script guide: personal tables");
});

// Programs on the app's bot's computer (D-146): the skill says how and when, with the app's own files read-only, the
// instructions name it among the patterns, and the script writer knows computer.run. No model is called.
test("the Builder knows how an app runs a program on its bot's computer", async () => {
  const skill = await readFile(new URL("../../packages/bots/skills/building-apps.md", import.meta.url), "utf8");
  for (const phrase of ["computer.run({ command, files", "\"computer\": { \"files\""]) assert.ok(skill.includes(phrase), `skill: ${phrase}`);
  const builder = instructionsFor({ id: "1", name: "Bea", isBuilder: true });
  assert.ok(builder.includes("computer.run"), "rules: computer.run");
  assert.ok(SCRIPT_GUIDE.includes("await computer.run({ command, files, recordFiles, seconds, bring, keep }) → { exitCode, output, seconds, timedOut, files, kept }"), "script guide: computer.run");
});

// A screen's several lists of one script run it once, each an entry taking its list from that run ({ of, pick }), and a
// script writes a list's records in one call (records.createMany, updateMany, markObsoleteMany; D-223): the skill shows
// both, and the script writer knows the calls. No model is called.
test("the Builder knows a list taken from another entry's run, and the calls that write many records at once", async () => {
  const skill = await readFile(new URL("../../packages/bots/skills/building-apps.md", import.meta.url), "utf8");
  for (const phrase of [
    '"data": { "kitchen": { "script": "kitchen" }, "things": { "of": "kitchen", "pick": "things" }, "first": { "of": "kitchen", "pick": "first" } }',
    'an entry with "of" has only of and pick',
    "records.createMany(table, [values, …]), records.updateMany(table, [{ id, values }, …]) or records.markObsoleteMany(table, [id, …]), at most 100 a call, all or none"
  ]) assert.ok(skill.includes(phrase), `skill: ${phrase}`);
  assert.ok(SCRIPT_GUIDE.includes(
    "await records.createMany(table, [{ field: value }, …]) → records; await records.updateMany(table, [{ id, values: { field: value } }, …]) → records; " +
    "await records.markObsoleteMany(table, [id, …]): many records of one table in one call, at most 100, each checked as one alone would be, all or none " +
    "(one refused writes none of them); each record counts as one of the run's record calls."
  ), "script guide: many records at once");
});

// script_save's key (a cheap model's run, 30 Nov): it left the key out of seven saves, each refused with zod's bare
// "expected string, received undefined" at "key". The key is asked for right after the app, says what it is, and a
// save without one is refused in words that say what to give.
test("script_save asks for its key plainly, and a save without one says what to give", () => {
  const tools = buildBuilderTools({ apps: {}, call: {}, actor: async () => null, ctx: async () => null, failed: (error) => ({ error }), after: [], scriptModel: null });
  const schema = toolSchema(tools.scriptSave.inputSchema);
  assert.deepEqual(Object.keys(schema.properties).slice(0, 2), ["app", "key"]);
  assert.ok(schema.required.includes("key"));
  assert.ok(schema.properties.key.description.startsWith('The script\'s key, always given: a–z, 0–9 and _, such as "used_up". The same key saves over that script; a new one makes a new script.'), schema.properties.key.description);
  assert.match(tools.scriptSave.description, /Give app, key, kind, summary, code and tests/u);
  const without = tools.scriptSave.inputSchema.safeParse({ app: "pantry-list", kind: "action", summary: "Used up", code: "async function main() { return {}; }", tests: [{ name: "a", input: {} }] });
  assert.deepEqual(without.error.issues.map((issue) => [issue.path.join("."), issue.message]), [
    ["key", 'key is missing: give the script\'s key, such as "used_up" (the one script_list shows, to save over it).']
  ]);
  const wrong = tools.scriptSave.inputSchema.safeParse({ app: "pantry-list", key: "Used up", kind: "action", summary: "Used up", code: "x", tests: [{}] });
  assert.deepEqual(wrong.error.issues.map((issue) => issue.message), ['key is a–z, 0–9 and _, starting with a letter, such as "used_up".']);
});

// What a cheap model needs said (D-173, the Builder on DeepSeek V4.1 Flash building "Pantry List", 30 Nov): a script's
// rows feed a list, the walk round a shop and a shop run, Running low as the list's supporting pane, a row's actions by
// its state, a whole app's checklist before it says it's done, and waiting for the answer to its own question.
test("the Builder's skill says how a whole app is built, and to wait for the answer to its own question", async () => {
  const skill = await readFile(new URL("../../packages/bots/skills/building-apps.md", import.meta.url), "utf8");
  const scripts = skill.slice(skill.indexOf("Scripts (logic formulas can't express"));
  assert.match(scripts, /A list of objects feeds a list \("rows": "=data\.best", "title": "=row\.<name>"\) \(or a table only to compare figures/u);
  const parts = skill.slice(skill.indexOf("Which part for which job"), skill.indexOf("One primary action a screen"));
  for (const phrase of ["route.order(stops)", "show each thing once, under the one it belongs to", '"groupBy" on that group']) assert.ok(parts.includes(phrase), `which part: ${phrase}`);
  const every = skill.split("\n").find((line) => line.startsWith("- data:"));
  assert.match(every, /such as what is running low \(this query\), goes in the list's "supporting" pane, never a screen of its own/u);
  assert.match(parts, /a Start button shows only on what hasn't started \("showIf"\), and a Finish button has its Undo/u);
  const checklist = skill.slice(skill.indexOf("Building a whole app"), skill.indexOf("The definition (names, not ids)"));
  for (const phrase of [
    "five main screens at most", '"settings": true', "records piece of the kind that fits them", "one FAB or one quick add a screen", "opens its own page",
    "bar's actions", '"empty" words', '"brief"', '"suggestions"', "app_try", "filter chips (its piece's \"filter\"", "a linked table edited under Settings"
  ]) assert.ok(checklist.includes(phrase), `checklist: ${phrase}`);
  // D-191: a list people will change (the sites they post to) is a linked table edited under Settings, not fixed choices.
  const records = skill.split("\n").find((line) => line.startsWith("- Lists people will want to change"));
  assert.match(records, /a table of its own, linked from the records that use it .* edited on a Settings screen \("settings": true/u);
  // D-191: a list narrowed by a choice field has filter chips over a totals query of its values, never buttons or a text box.
  const narrowing = skill.split("\n").find((line) => line.startsWith("- Narrowing a list"));
  for (const phrase of ['give the records piece "filter": "<field>"', '"groupBy": "status"', '"rows": "=data.statuses"', "Never a row of buttons or a text box"]) {
    assert.ok(narrowing.includes(phrase), `narrowing: ${phrase}`);
  }
  const work = skill.slice(skill.indexOf("How to work:"), skill.indexOf("Trying a draft (app_try):"));
  assert.match(work, /When you ask the person something \(ask_with_options, or a question in words\), stop and wait for their answer: never build, guess or carry on while your own question is unanswered\./u);
});

// An app's own light tests (D-175): the Builder is told to keep each tryout that worked as one, how, and how many; the two
// tools say what a cheap model needs to give them; and the skill's one example is a test that passes the save check.
test("the Builder is told to keep tryouts as a few light tests, with the tools that say how", async () => {
  const builder = instructionsFor({ id: "1", name: "Bea", isBuilder: true });
  assert.ok(builder.includes("Keep each tryout that worked as a light test with app_test_save"), "rules: tests");
  assert.ok(!instructionsFor({ id: "2", name: "Otto" }).includes("app_test_save"), "only the Builder keeps tests");
  const skill = await readFile(new URL("../../packages/bots/skills/building-apps.md", import.meta.url), "utf8");
  const section = skill.slice(skill.indexOf("Tests (an app keeps a few light tests"), skill.indexOf("Building a whole app"));
  for (const phrase of [
    "app_test_save { slug, name, steps, expect }", "only when it passes", "never checks how things look", "Name a row by what it shows", "never by an id",
    "A test starts with no records", '"given"', "[] says nothing was", "Give each main action of an app (add, tick or check off, edit, remove) one test",
    "Give each data upgrade a test of the upgraded records", "20 at most, 10 steps each", "the person can't publish while one fails", "app_test_run"
  ]) assert.ok(section.includes(phrase), `skill: ${phrase}`);
  // Its example is a test that passes the save check, on a screen with the button and the table it names.
  const from = section.indexOf('"tests": [{') + '"tests": '.length;
  const example = JSON.parse(section.slice(from, section.indexOf("\n", from)));
  // And its first-use example, a new record that shows in the list of what's due, with the tests written from what was asked.
  const first = section.indexOf('{ "name": "A new record with no history is due"');
  const firstUse = JSON.parse(section.slice(first, section.indexOf("\n", first)));
  for (const phrase of [
    "Write tests from what the person asked for, edge cases included, not only from what the app already does", "a brand-new record with no history yet shows where the person expects it (due, running low, to do)",
    "the first day of use, with nothing done yet", "the boundary day, when something becomes due today or overdue", "written before you call the app done",
    "fix the app, never the test, unless the test itself contradicts what the person asked"
  ]) assert.ok(section.includes(phrase), `skill: ${phrase}`);
  assert.ok(!/plant/iu.test(section), "generic: no one app's words");
  const field = (id, key, type) => ({ id, key, label: key, type, options: {}, obsolete: false });
  const wants = { id: "t_wants", key: "wants", label: "Wants", obsolete: false, fields: [field("f_name", "name", "text"), field("f_done", "done", "yesno")] };
  const definition = {
    home: "list",
    screens: { list: { data: { all: { from: "wants" } }, content: [{ type: "list", rows: "=data.all", title: "=row.name", leading: { checkbox: { checked: "=row.done", do: [{ update: { record: "=row", set: { done: true } } }] } }, empty: "Nothing yet." }] } },
    tests: example
  };
  assert.equal(example.length, 1);
  assert.deepEqual(checkApp(definition, [wants]), []);
  const tasks = { id: "t_tasks", key: "tasks", label: "Tasks", obsolete: false, fields: [field("t_name", "name", "text")] };
  const withDue = { home: "due", screens: { due: { data: { all: { from: "tasks" } }, content: [{ type: "list", rows: "=data.all", title: "=row.name", empty: "Nothing due." }] } }, tests: [firstUse] };
  assert.deepEqual(checkApp(withDue, [tasks]), [], "the first-use example passes the save check on a screen that lists what is due");
  assert.match(skill.slice(skill.indexOf("Building a whole app"), skill.indexOf("The definition (names, not ids)")), /each main action has a test kept with app_test_save/u);

  const tools = buildBuilderTools({ apps: {}, call: {}, actor: async () => null, ctx: async () => null, failed: (error) => ({ error }), after: [], scriptModel: null });
  const shown = (tool) => `${tool.description}\n${JSON.stringify(toolSchema(tool.inputSchema))}`;
  for (const phrase of [
    "keep a tryout that worked as one of the app's tests", "no AI and no browser", "the same inputs as app_try", "Name a row by what it shows", "never by an id",
    "A test starts with no records", "given", "saved [{ table, action: create | update | markObsolete, values? }]", "[] means nothing was", "Every test needs at least one expect",
    "saved only if it passes", "replaces that test", "At most 20 tests in an app and 10 steps in a test", "never how it looks", "Example: { slug:"
  ]) assert.ok(shown(tools.appTestSave).includes(phrase), `app_test_save: ${phrase}`);
  for (const phrase of ["one of an app's saved tests (give its name), or all of them", "practice data of its own", "nothing real changes and nothing is sent", "the person can't publish while one fails"]) {
    assert.ok(shown(tools.appTestRun).includes(phrase), `app_test_run: ${phrase}`);
  }
  const schema = toolSchema(tools.appTestSave.inputSchema);
  assert.deepEqual(schema.required.sort(), ["name", "slug", "steps"]);
  const step = { press: "Add (Enter)", expect: { notify: "x" } };
  assert.ok(tools.appTestSave.inputSchema.safeParse({ slug: "pantry", name: "Ten", steps: Array.from({ length: 10 }, () => step) }).success);
  assert.ok(!tools.appTestSave.inputSchema.safeParse({ slug: "pantry", name: "Eleven", steps: Array.from({ length: 11 }, () => step) }).success, "at most 10 steps");
  assert.ok(!tools.appTestSave.inputSchema.safeParse({ slug: "pantry", name: "None", steps: [] }).success, "at least one step");
});
