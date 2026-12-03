import assert from "node:assert/strict";
import test from "node:test";
import { oldTemplateApp, templateBefore } from "../support/templateTests.mjs";

// School and activities, remade on the ready-made pieces: an app made from the old template (tables of what's to do and
// of everything) takes the new version with Has updates and keeps every item exactly as it was, each in its place: what's
// still to do soonest first, what's done apart, and everything with a date on the calendar.
const BEFORE = await templateBefore("schoolTemplateBefore.json");

test("an app on the old School takes the new one and keeps every item where it belongs", async (context) => {
  // Today stands still while the test runs: the records' dates and the screens' "today" are the same day.
  context.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const { home, ctx, app, takeUpdate } = await oldTemplateApp(context, { key: "school", slug: "school-update", before: BEFORE });
  const { gate } = home.apps;
  const day = (days) => new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);
  const trip = await gate.create(ctx, "school_items", { title: "Museum trip", child: "Maya", kind: "Trip", due: day(3), amount: 1200, done: false, notes: "Packed lunch" });
  await gate.create(ctx, "school_items", { title: "Maths sheet", child: "Theo", kind: "Homework", due: day(-1), done: false });
  await gate.create(ctx, "school_items", { title: "Swimming form", child: "Theo", kind: "Form to sign", due: day(-5), done: true });
  await gate.create(ctx, "school_items", { title: "Read a chapter", child: "Maya", kind: "Homework", due: day(10) });
  const before = (await gate.read(ctx, "school_items")).records;

  const result = await takeUpdate();
  assert.deepEqual(result, { updated: true, forked: false }, JSON.stringify(result));
  assert.deepEqual((await gate.read(ctx, "school_items")).records, before, "every item exactly as it was");
  const shown = async (screen, query, params = {}) => (await home.apps.runtime.query(ctx, { slug: app.slug, screen, query, params })).records.map((row) => row.title);
  assert.deepEqual(await shown("todo", "school_items_shown"), ["Maths sheet", "Museum trip", "Read a chapter"]);
  assert.deepEqual(await shown("todo", "school_items_shown_2"), ["Swimming form"]);
  assert.deepEqual((await shown("calendar", "school_items_shown")).sort(), ["Maths sheet", "Museum trip", "Read a chapter", "Swimming form"]);
  const page = (await home.apps.runtime.query(ctx, { slug: app.slug, screen: "item", query: "school_items_record", params: { id: String(trip.id) } })).record;
  assert.deepEqual([page.title, page.child, page.kind, page.amount, page.notes], ["Museum trip", "Maya", "Trip", 1200, "Packed lunch"]);
});
