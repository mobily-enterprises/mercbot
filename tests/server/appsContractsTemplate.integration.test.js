import assert from "node:assert/strict";
import test from "node:test";
import { appsHome } from "../support/appsHome.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { asOwner, day, holdToday, oldTemplateApp, templateBefore } from "../support/templateTests.mjs";

// Contracts and renewals, remade on the ready-made pieces: an app made from the old template takes the new version
// with Has updates and keeps every record exactly as it was, each in its place on the new screens.
const BEFORE = await templateBefore("contractsTemplateBefore.json");
// The version whose notice date was worked out as it was shown, so Ending soon could only go by the end date.
const CALCULATED_NOTICE = await templateBefore("contractsNoticeTemplateBefore.json");

/** Each contract's values by field key, the stored notice date among them, by title. */
async function contractsByKey(home, ctx) {
  const table = (await home.apps.registry.loadTables(home.options)).find((entry) => entry.key === "contracts");
  const keyOf = new Map(table.fields.map((field) => [field.id, field.key]));
  const rows = (await home.apps.gate.read(ctx, "contracts")).records;
  return Object.fromEntries(rows.map((row) => {
    const values = Object.fromEntries(Object.entries(row).filter(([id]) => keyOf.has(id)).map(([id, value]) => [keyOf.get(id), value]));
    return [values.title, values];
  }));
}

test("an app on the old Contracts and renewals takes the new template and keeps every record where it belongs", async (context) => {
  const { home, ctx, takeUpdate, shown } = await oldTemplateApp(context, { key: "contracts", slug: "contracts-update", before: BEFORE });
  const { gate } = home.apps;
  await gate.create(ctx, "contracts", { title: "Cleaning", kind: "Supplier", ends: day(50), notice_days: 30, status: "Active" });
  await gate.create(ctx, "contracts", { title: "Old lease", kind: "Lease", ends: day(-100), status: "Ended" });
  const before = await contractsByKey(home, ctx);

  const result = await takeUpdate();
  assert.deepEqual(result, { updated: true, forked: false }, JSON.stringify(result));
  // Every record as it was, with its notice date now kept (its end less its notice; none: the end itself), and the day
  // to act by: the end, as neither renews by itself.
  assert.deepEqual(await contractsByKey(home, ctx), {
    Cleaning: { ...before.Cleaning, notice_on: day(20), act_on: day(50) },
    "Old lease": { ...before["Old lease"], notice_on: day(-100), act_on: day(-100) }
  });
  assert.deepEqual(await shown("contracts", "contracts_shown", "title"), ["Cleaning"]);
  assert.deepEqual(await shown("contracts", "contracts_shown_2", "title"), ["Cleaning"]);
});

// The person's answer to the review's question (2026-12-12): a contract that renews by itself is ending soon from four
// months before its notice date, however long its notice, so one with 180 days' notice is there before notice is due,
// not only in its last 120 days, when it's too late to give it. The notice date is kept on the contract by a rule as
// it's saved, and the update fills it in on the contracts made before.
test("an app whose notice date was only worked out takes the update: each contract keeps its notice date, and Ending soon goes by it", async (context) => {
  const { home, ctx, takeUpdate, shown } = await oldTemplateApp(context, { key: "contracts", slug: "contracts-notice", before: CALCULATED_NOTICE });
  const { gate } = home.apps;
  await gate.create(ctx, "contracts", { title: "Office lease", kind: "Lease", ends: day(200), renewal: "Renews by itself", notice_days: 180, status: "Active" });
  await gate.create(ctx, "contracts", { title: "Cleaning", kind: "Supplier", ends: day(90), renewal: "Ends", status: "Active" });
  await gate.create(ctx, "contracts", { title: "Software", kind: "Software", ends: day(300), renewal: "Renews by itself", notice_days: 30.7, status: "Active" });
  await gate.create(ctx, "contracts", { title: "Open-ended", kind: "Other", renewal: "Rolling", notice_days: 30, status: "Active" });
  // Marked as ending: its notice is given, so all that's left is its end, though it would renew by itself.
  await gate.create(ctx, "contracts", { title: "Shop lease", kind: "Lease", ends: day(110), renewal: "Renews by itself", notice_days: 30, status: "Ending" });
  assert.deepEqual(await shown("contracts", "contracts_shown_2", "title"), ["Cleaning"], "before: by the end date alone");

  assert.deepEqual(await takeUpdate(), { updated: true, forked: false });
  const noticeOf = async () => Object.fromEntries(Object.entries(await contractsByKey(home, ctx)).map(([title, values]) => [title, values.notice_on ?? null]));
  assert.deepEqual(await noticeOf(), { "Office lease": day(20), Cleaning: day(90), Software: day(270), "Open-ended": null, "Shop lease": day(80) });
  // The day to act by, the date its Ending soon chip shows: the notice date for one that renews by itself, else the end,
  // and the end for one marked as ending, as the rule keeps it on the next save.
  const actOf = async () => Object.fromEntries(Object.entries(await contractsByKey(home, ctx)).map(([title, values]) => [title, values.act_on ?? null]));
  assert.deepEqual(await actOf(), { "Office lease": day(20), Cleaning: day(90), Software: day(270), "Open-ended": null, "Shop lease": day(110) });
  // Ending soon, by when something must be done: the lease's notice in 20 days, the cleaning's end in 90, the shop's in 110.
  assert.deepEqual(await shown("contracts", "contracts_shown_2", "title"), ["Office lease", "Cleaning", "Shop lease"]);

  // A contract saved since keeps its own, and a new end or notice moves it; one whose end is taken away has none.
  const hosting = await gate.create(ctx, "contracts", { title: "Hosting", kind: "Software", ends: day(400), renewal: "Renews by itself", notice_days: 300, status: "Active" });
  assert.equal((await noticeOf()).Hosting, day(100));
  await gate.update(ctx, "contracts", hosting.id, { notice_days: 390 });
  assert.equal((await noticeOf()).Hosting, day(10));
  assert.deepEqual(await shown("contracts", "contracts_shown_2", "title"), ["Hosting", "Office lease", "Cleaning", "Shop lease"]);
  // One that ends is listed by its end, the date its chip shows, not by a notice date that asks nothing of anyone.
  await gate.create(ctx, "contracts", { title: "Wind-down lease", kind: "Lease", ends: day(100), renewal: "Ends", notice_days: 95, status: "Active" });
  assert.deepEqual(await actOf().then((acts) => acts["Wind-down lease"]), day(100));
  assert.deepEqual(await shown("contracts", "contracts_shown_2", "title"), ["Hosting", "Office lease", "Cleaning", "Wind-down lease", "Shop lease"]);
  await gate.update(ctx, "contracts", hosting.id, { ends: null });
  assert.equal((await noticeOf()).Hosting, null);
});

// The review, 2026-12-12 (the person took the recommended answer): Ending soon listed a contract that renews by itself
// whose notice date had passed, first, by that date, with "Notice by" a day gone. Ending soon lists what's still to act
// on, by the day to act by; one past its notice date that renews in the next four months waits under Renewing by
// itself, by the day it renews, and one that renews later is in neither.
test("a contract that renews by itself, past its notice date, leaves Ending soon for Renewing by itself until it renews", async (context) => {
  holdToday(context);
  const home = await appsHome(cleanupStack(context), { slug: "contracts-renewing" });
  const ctx = await asOwner(home);
  const { app, errors } = await home.apps.installTemplate(ctx, "contracts");
  assert.deepEqual(errors, []);
  await home.apps.apps.publish(ctx.actor, app.slug, { canManage: true }, home.options);
  const { gate, runtime } = home.apps;
  const shown = async (name) => (await runtime.query(ctx, { slug: app.slug, screen: "contracts", query: name })).records.map((row) => row.title);
  await gate.create(ctx, "contracts", { title: "Cleaning", kind: "Supplier", ends: day(60), renewal: "Renews by itself", notice_days: 90, status: "Active" });
  await gate.create(ctx, "contracts", { title: "Insurance", kind: "Insurance", ends: day(30), renewal: "Renews by itself", notice_days: 40, status: "Active" });
  await gate.create(ctx, "contracts", { title: "Hosting", kind: "Software", ends: day(300), renewal: "Renews by itself", notice_days: 400, status: "Active" });
  await gate.create(ctx, "contracts", { title: "Office lease", kind: "Lease", ends: day(200), renewal: "Renews by itself", notice_days: 180, status: "Active" });
  await gate.create(ctx, "contracts", { title: "Phone line", kind: "Supplier", ends: day(45), renewal: "Ends", notice_days: 60, status: "Active" });

  assert.deepEqual(await shown("contracts_shown_2"), ["Office lease", "Phone line"], "Ending soon: still to act on");
  assert.deepEqual(await shown("contracts_shown_3"), ["Insurance", "Cleaning"], "Renewing by itself: by the day it renews");
});
