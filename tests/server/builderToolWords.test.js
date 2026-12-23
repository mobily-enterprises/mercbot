import assert from "node:assert/strict";
import test from "node:test";
import { buildBuilderTools } from "../../packages/bots/src/server/builderTools.js";

// A script's summary is one sentence people read in the Logic tab, at most 300 characters: script_save says so up front,
// in its description and on its summary, so a Builder never learns the limit from a refused save. The tools are only
// built here, never run, so the apps feature is a stand-in.
const tools = buildBuilderTools({ apps: {} });

test("script_save says a summary is one sentence of at most 300 characters", () => {
  const { description, inputSchema } = tools.scriptSave;
  assert.equal(description, "Builder: save a script you wrote yourself (small changes to an existing one, after script_list). Give app, key, " +
    "kind, summary (summary: one sentence, at most 300 characters; details go in the code's comments), code and tests: the key " +
    "names the script, the one script_list shows when you change it. It's saved only when every test passes; otherwise the " +
    "failures come back. Same kinds, settings and rules as script_write. Like every script, it goes into the app's draft: try " +
    "it there, and it goes live when the person publishes.");
  assert.equal(inputSchema.shape.summary.description, "What it does: one sentence people read in the Logic tab, at most 300 characters");
});

// A refusal of a tool's input says what to give (item 42): a list of fields unique together holds 2 to 4 of them, and one
// field unique on its own is that field's own "unique": true.
test("table_create's unique refuses a one-field list by naming the field's own unique", () => {
  const refused = tools.tableCreate.inputSchema.safeParse({ key: "lessons", fields: [{ key: "lesson", type: "text" }], unique: [["lesson"]] });
  assert.deepEqual(refused.error.issues.map((issue) => [issue.path.join("."), issue.message]), [
    ["unique.0", 'One field unique on its own is that field\'s "unique": true; each list here is 2 to 4 fields unique together.']
  ]);
});

// app_try's row is a record's id, which an earlier answer gives with its record: the record itself names it by its id.
test("app_try takes a row given as its record, by the record's id", async () => {
  const tried = [];
  const trying = buildBuilderTools({
    apps: { trial: { tryScreen: async (_ctx, asked) => tried.push(asked.row) }, screenPictures: {} },
    ctx: async () => ({}),
    failed: (error) => ({ error: error.message })
  });
  const input = { slug: "habits", press: "Tick", row: { id: "r_7", name: "Run" } };
  assert.equal(trying.appTry.inputSchema.safeParse(input).success, true);
  await trying.appTry.execute(trying.appTry.inputSchema.parse(input));
  await trying.appTry.execute(trying.appTry.inputSchema.parse({ ...input, row: "r_8" }));
  assert.deepEqual(tried, ["r_7", "r_8"]);
});

// script_write names every timetable a job runs on, the engine's own (scriptChecks.js): every 15 minutes, hour, day (on
// chosen weekdays), week or month (on a day of it), so a Builder reading only the tool still offers each.
test("script_write names every timetable a job runs on, with a day job's weekdays and a month job's day", () => {
  // Its kinds' sentence, of the whole guide script_write gives: the job's settings, word for word.
  assert.ok(tools.scriptWrite.description.includes("job (settings { every: 15min|hour|day|week|month, at: \"HH:MM\", days?: [0-6] " +
    "(a day job's weekdays), day?: 0-6 (a week job's), dayOfMonth?: 1-28|\"last\" (a month job's), timeZone } or { watch: " +
    "{ table, on: create|update|any, condition? } })"));
});
