import assert from "node:assert/strict";
import test from "node:test";
import { asMember, day, oldTemplateApp, templateBefore } from "../support/templateTests.mjs";

// The Journal, remade on the ready-made pieces: an app made from the old template takes the new version and keeps
// every entry exactly as it was, newest first, and on the calendar. Each entry becomes its writer's own (the review's Q20):
// the journal read as each person's own, yet every member of the home saw it.
const BEFORE = await templateBefore("journalTemplateBefore.json");

test("an app on the old journal takes the new template, keeps every record where it belongs, and each entry becomes its writer's own", async (context) => {
  const { cleanup, home, ctx, takeUpdate, records, query, shown } = await oldTemplateApp(context, { key: "journal", slug: "journal-update", before: BEFORE });
  const { gate } = home.apps;
  await gate.create(ctx, "journal_entries", { day: day(-2), mood: "Good", entry: "A walk.", title: "Frost" });
  await gate.create(ctx, "journal_entries", { day: day(-1), mood: "Low", entry: "Long day." });
  const kim = await asMember(home, cleanup, "Kim");
  await gate.create(kim, "journal_entries", { day: day(-1), mood: "Okay", entry: "Kim's day." });
  const before = await records(["journal_entries"]);

  const result = await takeUpdate();
  assert.deepEqual(result, { updated: true, forked: false }, JSON.stringify(result));
  const tables = await home.apps.registry.loadTables(home.options);
  const fieldId = (key) => tables.find((table) => table.key === "journal_entries").fields.find((field) => field.key === key).id;
  const whose = fieldId("whose");
  const kimsId = before.journal_entries.find((record) => record[fieldId("entry")] === "Kim's day.").id;
  const after = await records(["journal_entries"]);
  assert.deepEqual(after.journal_entries.map(({ [whose]: _whose, ...record }) => record), before.journal_entries.filter((record) => record.id !== kimsId), "every record exactly as it was, Kim's now hers alone");
  assert.deepEqual(after.journal_entries.map((record) => record[whose]?.id), after.journal_entries.map(() => String(home.userId)), "Pat's own");
  assert.deepEqual((await gate.read(kim, "journal_entries")).records.map((record) => [record.id, record[whose]?.id]), [[kimsId, kim.actor.id]], "Kim's own");
  assert.deepEqual(await shown("entries", "journal_entries_shown", "entry"), ["Long day.", "A walk."]);
  assert.equal((await query("calendar", "journal_entries_shown")).length, 2);
});
