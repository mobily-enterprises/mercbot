import assert from "node:assert/strict";
import test from "node:test";
import { catalogueProblems, templateTables } from "../../packages/apps/src/server/appCatalogue.js";
import { sampleDayProblems } from "../../packages/apps/src/server/sampleDays.js";
import { BUNDLED_TEMPLATES } from "../../packages/apps/src/server/templates.js";

// A template's sample names the day it was written for (`sampleDay`), so installing it later moves its dates to the
// home's today: a sample with a date or a date and time and no such day is refused by the catalogue's checks, naming
// its app. Templates here have no scripts, so the script checks are never asked.
const NO_SCRIPTS = { checkScript: () => assert.fail("no script to check"), runTests: () => assert.fail("no script to test") };
const dated = (extra = {}) => ({
  key: "dated",
  name: "Dated",
  definition: { home: "list", screens: { list: { data: { tasks: { from: "dated_tasks" } }, content: [{ type: "table", rows: "=data.tasks", columns: [{ label: "Title", value: "=row.title" }], empty: "No tasks yet." }] } } },
  tables: [{ key: "dated_tasks", fields: [{ key: "title", type: "text" }, { key: "due", type: "date" }, { key: "at", type: "datetime" }] }],
  sample: { dated_tasks: [{ title: "Water the plants" }] },
  ...extra
});

test("a dated sample without the day it was written for is refused, naming its app", async () => {
  const withDate = dated({ sample: { dated_tasks: [{ title: "Water the plants", due: "2026-12-03" }] } });
  const withMoment = dated({ sample: { dated_tasks: [{ title: "Water the plants", at: "2026-12-03T09:00:00.000Z" }] } });
  const words = 'dated: its sample has dates, so it names the day they were written for, as "sampleDay": "YYYY-MM-DD"';
  assert.deepEqual(await catalogueProblems([withDate], NO_SCRIPTS), [words]);
  assert.deepEqual(await catalogueProblems([withMoment], NO_SCRIPTS), [words]);
});

test("a sampleDay that isn't a day is refused, naming its app and what it says", async () => {
  const template = dated({ sampleDay: "3 Dec", sample: { dated_tasks: [{ title: "Water the plants", due: "2026-12-03" }] } });
  assert.deepEqual(await catalogueProblems([template], NO_SCRIPTS), ['dated: sampleDay is the day its sample was written for, as "YYYY-MM-DD": "3 Dec" isn\'t']);
  assert.deepEqual(await catalogueProblems([{ ...template, sampleDay: "2026-02-30" }], NO_SCRIPTS), ['dated: sampleDay is the day its sample was written for, as "YYYY-MM-DD": "2026-02-30" isn\'t']);
});

test("a dated sample naming its day, and a sample without dates, pass", async () => {
  const template = dated({ sampleDay: "2026-12-03", sample: { dated_tasks: [{ title: "Water the plants", due: "2026-12-03" }] } });
  assert.deepEqual(await catalogueProblems([template, { ...dated(), key: "undated" }], NO_SCRIPTS), []);
});

test("every bundled template whose sample has dates names the day it was written for", () => {
  const problems = BUNDLED_TEMPLATES.flatMap((template) => sampleDayProblems(template, templateTables(template)));
  assert.deepEqual(problems, []);
});
