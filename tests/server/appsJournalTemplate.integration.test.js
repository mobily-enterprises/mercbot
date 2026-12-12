import assert from "node:assert/strict";
import test from "node:test";
import { appsHome } from "../support/appsHome.mjs";
import { asMember, asOwner, day, holdToday, oldTemplateApp, templateBefore } from "../support/templateTests.mjs";

// The Journal, remade on the ready-made pieces: an app made from the old template takes the new version and keeps
// every entry exactly as it was, newest first, and on the calendar. Each entry becomes its writer's own (the review's Q20):
// the journal read as each person's own, yet every member of the home saw it.
const BEFORE = await templateBefore("journalTemplateBefore.json");

test("an app on the old journal takes the new template, keeps every record where it belongs, and each entry becomes its writer's own", async (context) => {
  const { cleanup, home, ctx, app, takeUpdate, records, shown } = await oldTemplateApp(context, { key: "journal", slug: "journal-update", before: BEFORE });
  const { gate } = home.apps;
  // As every home's old Journal was saved: its entry page names no parent, from before every screen below the top level
  // had to (D-211). oldTemplateApp gives it one only so today's save check installs it, then takes it away again; the
  // update never needs it.
  const entryParent = async (version) => (await home.apps.apps.get(app.slug, { version }, home.options)).definition.screens.entry.parent ?? null;
  assert.deepEqual([await entryParent("live"), await entryParent("draft")], [null, null]);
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
  assert.deepEqual((await shown("calendar", "journal_entries_shown", "entry")).sort(), ["A walk.", "Long day."]);
  assert.deepEqual([await entryParent("live"), await entryParent("draft")], ["entries", "entries"]);
});

/**
 * A new home whose person (a member, as a home's owner always is) installed the Journal and published it, or left it a
 * draft (`publish: false`), as a try reads it.
 */
async function journalApp(context, slug, { publish = true } = {}) {
  holdToday(context);
  const home = await appsHome(context, { slug });
  const ctx = await asOwner(home);
  const { app, errors } = await home.apps.installTemplate(ctx, "journal");
  assert.deepEqual(errors, []);
  if (publish) await home.apps.apps.publish(ctx.actor, app.slug, { canManage: true }, home.options);
  return { home, ctx, app };
}

// Entries sit under their month's heading, newest first: the headings as the list draws them (the try's outline), each
// entry's title its own, or its day when it has none.
test("Entries lists the newest first, under each month's heading", async (context) => {
  const { home, ctx, app } = await journalApp(context, "journal-months", { publish: false });
  const { gate, trial } = home.apps;
  await gate.create(ctx, "journal_entries", { day: "2026-05-20", mood: "Okay", entry: "Rain.", title: "Spring walk" });
  await gate.create(ctx, "journal_entries", { day: "2026-06-07", mood: "Low", entry: "A quiet day." });
  await gate.create(ctx, "journal_entries", { day: "2026-06-05", mood: "Good", entry: "Cold water.", title: "First swim" });
  const list = (await trial.tryScreen(ctx, { slug: app.slug, screen: "entries" })).shown.parts.find((part) => part.list);
  assert.deepEqual(list.items.map((item) => [item.group, item.title]), [["Jun 2026", "7 Jun 2026"], ["Jun 2026", "First swim"], ["May 2026", "Spring walk"]]);
});

test("Moods counts the last 90 days' entries by mood", async (context) => {
  const { home, ctx, app } = await journalApp(context, "journal-moods");
  const { gate, runtime } = home.apps;
  for (const [days, mood] of [[-10, "Good"], [-20, "Good"], [-89, "Low"], [-91, "Bad"]]) await gate.create(ctx, "journal_entries", { day: day(days), mood, entry: "A day." });
  const moods = (await runtime.query(ctx, { slug: app.slug, screen: "moods", query: "moods" })).totals.map((group) => [group.key, group.count]);
  assert.deepEqual(moods.sort(([a], [b]) => a.localeCompare(b)), [["Good", 2], ["Low", 1]]);
});
