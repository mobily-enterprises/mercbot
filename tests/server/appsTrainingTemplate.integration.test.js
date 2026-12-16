import assert from "node:assert/strict";
import test from "node:test";
import { appsHome } from "../support/appsHome.mjs";
import { freshTemplateApp } from "../support/freshTemplateApp.mjs";
import { earlierTransactionsEnded } from "../support/testDatabase.mjs";
import { asOwner, day, oldTemplateApp, templateBefore } from "../support/templateTests.mjs";

// Training records, remade on the ready-made pieces: an app made from the old template takes the new version with Has
// updates and keeps every record exactly as it was, each in its place on the new screens.
const BEFORE = await templateBefore("trainingTemplateBefore.json");

test("an app on the old Training records takes the new template and keeps every record where it belongs", async (context) => {
  const { home, ctx, takeUpdate, records, shown } = await oldTemplateApp(context, { key: "training", slug: "training-update", before: BEFORE });
  const { gate } = home.apps;
  const aid = await gate.create(ctx, "courses", { name: "First aid", kind: "Safety" });
  await gate.create(ctx, "training_records", { who: "Ana", course: aid.id, completed_on: day(-1000), expires_on: day(20) });
  await gate.create(ctx, "training_records", { who: "Bo", course: aid.id, completed_on: day(-10), expires_on: day(1000) });
  const before = await records(["courses", "training_records"]);

  const result = await takeUpdate();
  assert.deepEqual(result, { updated: true, forked: false }, JSON.stringify(result));
  // Renewed is new to its records, and empty on each of them (mark_renewed sets it as records are added or changed).
  const renewed = (await home.apps.registry.loadTables(home.options)).find((table) => table.key === "training_records").fields.find((field) => field.key === "renewed").id;
  const after = await records(["courses", "training_records"]);
  assert.deepEqual(after.training_records.map((record) => record[renewed]), [null, null]);
  assert.deepEqual({ ...after, training_records: after.training_records.map(({ [renewed]: _renewed, ...record }) => record) }, before, "every record exactly as it was");
  assert.deepEqual(await shown("records", "training_records_shown", "who"), ["Ana", "Bo"]);
  assert.deepEqual(await shown("records", "training_records_shown_2", "who"), ["Ana"]);
  assert.deepEqual(await shown("course", "training_records_shown", "who", { id: String(aid.id) }), ["Ana", "Bo"]);
});

// Its records' search box finds what its label says (quality pass, 3 Dec 2026): a search looks in the list's title, so
// the title is the person's name (a text field), never the course, a link, whose search compared the link's id and found
// nothing.
test("Training's search box finds the records of the person typed", async (context) => {
  const trainingHome = await appsHome(context, { slug: "training-search" });
  const { apps: home, options } = trainingHome;
  const ctx = await asOwner(trainingHome);
  const { app, errors } = await home.installTemplate(ctx, "training");
  assert.deepEqual(errors, []);
  await home.apps.publish(ctx.actor, app.slug, { canManage: true }, options);
  const aid = await home.gate.create(ctx, "courses", { name: "First aid" });
  const fire = await home.gate.create(ctx, "courses", { name: "Fire safety" });
  await home.gate.create(ctx, "training_records", { who: "Ana", course: aid.id, completed_on: "2026-11-01" });
  await home.gate.create(ctx, "training_records", { who: "Bo", course: fire.id, completed_on: "2026-11-02" });
  await home.gate.create(ctx, "training_records", { who: "Bo", course: aid.id, completed_on: "2026-11-03" });
  const label = (await home.apps.get(app.slug, {}, options)).definition.screens.records.content.find((part) => part.search)?.search;
  assert.equal(label, "Find someone");
  const searched = async (text) => (await home.runtime.query(ctx, { slug: app.slug, screen: "records", query: "training_records_shown", state: { training_records_search: text } })).records.map((row) => row.who);
  assert.deepEqual(await searched("an"), ["Ana"]);
  assert.deepEqual(await searched("BO"), ["Bo", "Bo"]);
});

// A course says how long its certificate is valid (Valid for, months); a record left without an expiry takes it from
// there (expiry_from_course): the day it was completed, that many months on, the month's last day where it's shorter.
// One typed in stays, and a course valid for no set time leaves it empty ("Doesn't expire").
test("a certificate recorded with no expiry takes it from its course's Valid for", async (context) => {
  const { ctx, gate, query } = await freshTemplateApp(context, "training", "training-expiry");
  const aid = await gate.create(ctx, "courses", { name: "First aid", valid_months: 36 });
  const fire = await gate.create(ctx, "courses", { name: "Fire drill", valid_months: 1 });
  const intro = await gate.create(ctx, "courses", { name: "Welcome day" });
  await gate.create(ctx, "training_records", { who: "Ana", course: aid.id, completed_on: "2026-01-31" });
  await gate.create(ctx, "training_records", { who: "Bo", course: fire.id, completed_on: "2026-01-31" });
  await gate.create(ctx, "training_records", { who: "Cy", course: aid.id, completed_on: "2026-01-31", expires_on: "2027-06-30" });
  await gate.create(ctx, "training_records", { who: "Di", course: intro.id, completed_on: "2026-01-31" });
  assert.deepEqual((await query("records", "training_records_shown")).records.map((row) => [row.who, row.expires_on || ""]), [["Ana", "2029-01-31"], ["Bo", "2026-02-28"], ["Cy", "2027-06-30"], ["Di", ""]]);
});

// A certificate renewed is a new record of the same person and course: the earlier one, expired or about to, was listed
// under "Expiring or expired" for ever. The latest completed counts, and the job mark_renewed marks the person's earlier
// records of that course Renewed as one is added or changed, which leaves them off that list.
test("a renewed certificate's earlier record is marked Renewed and leaves Expiring or expired", async (context) => {
  const { home, ctx, gate, query } = await freshTemplateApp(context, "training", "training-renewed");
  const { scripts, watches } = home.apps;
  const aid = await gate.create(ctx, "courses", { name: "First aid", valid_months: 36 });
  const fire = await gate.create(ctx, "courses", { name: "Fire safety" });
  await gate.create(ctx, "training_records", { who: "Ana", course: aid.id, completed_on: day(-1100), expires_on: day(-5) });
  await gate.create(ctx, "training_records", { who: "Ana", course: fire.id, completed_on: day(-400), expires_on: day(30) });
  await gate.create(ctx, "training_records", { who: "Bo", course: aid.id, completed_on: day(-1070), expires_on: day(25) });
  const marked = async () => {
    await earlierTransactionsEnded(home.knex);
    await scripts.runDue({ matchChanges: watches.matchChanges });
  };
  await marked();
  const expiring = async () => (await query("records", "training_records_shown_2")).records.map((row) => [row.who, row.expires_on]);
  assert.deepEqual(await expiring(), [["Ana", day(-5)], ["Bo", day(25)], ["Ana", day(30)]]);

  await gate.create(ctx, "training_records", { who: "Ana", course: aid.id, completed_on: day(-1), expires_on: day(1094) });
  await marked();
  assert.deepEqual(await expiring(), [["Bo", day(25)], ["Ana", day(30)]]);
  assert.deepEqual((await query("records", "training_records_shown")).records.filter((row) => row.who === "Ana").map((row) => [row.completed_on, row.renewed === true]).sort(), [[day(-1100), true], [day(-400), false], [day(-1), false]].sort());
});

// The latest completed counts, whichever way it got there: a record marked Renewed that is the latest again, as the
// later one's completion is corrected to before it, is unmarked, and is back under "Expiring or expired".
test("a renewed record that is the latest again is unmarked and back under Expiring or expired", async (context) => {
  const { home, ctx, gate, query } = await freshTemplateApp(context, "training", "training-unrenewed");
  const { scripts, watches } = home.apps;
  const aid = await gate.create(ctx, "courses", { name: "First aid", valid_months: 36 });
  await gate.create(ctx, "training_records", { who: "Ana", course: aid.id, completed_on: day(-1100), expires_on: day(-5) });
  const later = await gate.create(ctx, "training_records", { who: "Ana", course: aid.id, completed_on: day(-1), expires_on: day(1094) });
  const marked = async () => {
    await earlierTransactionsEnded(home.knex);
    await scripts.runDue({ matchChanges: watches.matchChanges });
  };
  const anas = async () => (await query("records", "training_records_shown")).records.map((row) => [row.completed_on, row.renewed === true]).sort();
  await marked();
  assert.deepEqual(await anas(), [[day(-1100), true], [day(-1), false]]);

  // The later one was in fact done before the first: the first is the latest again.
  await gate.update(ctx, "training_records", later.id, { completed_on: day(-1200), expires_on: day(-105) });
  await marked();
  assert.deepEqual(await anas(), [[day(-1200), true], [day(-1100), false]]);
  assert.deepEqual((await query("records", "training_records_shown_2")).records.map((row) => [row.who, row.expires_on]), [["Ana", day(-5)]]);
});

// The job reads the changed records as its watch passed them, put away ones too: a later record changed and then put
// away before the job ran no longer renews the earlier one, which counts again and is back under "Expiring or expired".
test("a later record changed and put away before mark_renewed runs leaves the earlier one unmarked", async (context) => {
  const { home, ctx, gate, query } = await freshTemplateApp(context, "training", "training-put-away");
  const { scripts, watches } = home.apps;
  const aid = await gate.create(ctx, "courses", { name: "First aid", valid_months: 36 });
  await gate.create(ctx, "training_records", { who: "Ana", course: aid.id, completed_on: day(-1100), expires_on: day(-5) });
  const later = await gate.create(ctx, "training_records", { who: "Ana", course: aid.id, completed_on: day(-1), expires_on: day(1094) });
  const marked = async () => {
    await earlierTransactionsEnded(home.knex);
    await scripts.runDue({ matchChanges: watches.matchChanges });
  };
  await marked();

  await gate.update(ctx, "training_records", later.id, { notes: "Recorded twice by mistake" });
  await gate.markObsolete(ctx, "training_records", later.id);
  await marked();
  assert.deepEqual((await query("records", "training_records_shown")).records.map((row) => [row.completed_on, row.renewed === true]), [[day(-1100), false]]);
  assert.deepEqual((await query("records", "training_records_shown_2")).records.map((row) => [row.who, row.expires_on]), [["Ana", day(-5)]]);
});

// A certificate is expired from the day after its expiry; one with no expiry never is.
test("a training record is expired after its expiry day, not on it, and never without one", async (context) => {
  const { ctx, gate, query } = await freshTemplateApp(context, "training", "training-expired");
  const aid = await gate.create(ctx, "courses", { name: "Welcome day" });
  for (const [who, expires_on] of [["Ana", day(-1)], ["Bo", day(0)], ["Cy", null]]) {
    await gate.create(ctx, "training_records", { who, course: aid.id, completed_on: day(-30), ...(expires_on ? { expires_on } : {}) });
  }
  assert.deepEqual((await query("records", "training_records_shown")).records.map((row) => [row.who, row.expired]), [["Ana", true], ["Bo", false], ["Cy", false]]);
});
