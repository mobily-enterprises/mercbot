import assert from "node:assert/strict";
import test from "node:test";
import { queriesDuring } from "../support/queryCount.mjs";
import { day, oldTemplateApp, templateBefore } from "../support/templateTests.mjs";

// Policies and reviews, remade on the ready-made pieces: an app made from the old template takes the new version with
// Has updates and keeps every record exactly as it was, each in its place on the new screens.
const BEFORE = await templateBefore("policiesTemplateBefore.json");

test("an app on the old Policies and reviews takes the new template and keeps every record where it belongs", async (context) => {
  const { home, ctx, takeUpdate, records, shown } = await oldTemplateApp(context, { key: "policies", slug: "policies-update", before: BEFORE });
  const { gate } = home.apps;
  await gate.create(ctx, "policies", { title: "Data", area: "Data", next_review: day(-7), status: "Approved" });
  await gate.create(ctx, "policies", { title: "Old", status: "Retired" });
  const before = await records(["policies"]);

  const result = await takeUpdate();
  assert.deepEqual(result, { updated: true, forked: false }, JSON.stringify(result));
  assert.deepEqual(await records(["policies"]), before, "every record exactly as it was");
  assert.deepEqual(await shown("policies", "policies_shown", "title"), ["Data"]);
  assert.deepEqual(await shown("policies", "policies_shown_2", "title"), ["Data"]);
  assert.deepEqual(await shown("policies", "policies_shown_3", "title"), ["Old"], "under Retired");
});

// A retired policy left every screen (the deep review, 12 Dec 2026): By area and Reviews due leave it out, so nothing
// showed it again. It waits under Retired, as Assets' retired assets do (D-234), for an app made before once it updates.
test("a retired policy waits under Retired, and only there", async (context) => {
  const { home, ctx, knex, takeUpdate, shown } = await oldTemplateApp(context, { key: "policies", slug: "policies-retired", before: BEFORE });
  const { gate } = home.apps;
  assert.deepEqual(await takeUpdate(), { updated: true, forked: false });
  await gate.create(ctx, "policies", { title: "Data", area: "Data", next_review: day(10), status: "Approved" });
  await gate.create(ctx, "policies", { title: "Old travel", area: "People", next_review: day(-30), status: "Retired" });
  await gate.create(ctx, "policies", { title: "Fax use", status: "Retired" });
  assert.deepEqual(await shown("policies", "policies_shown", "title"), ["Data"]);
  assert.deepEqual(await shown("policies", "policies_shown_2", "title"), ["Data"]);
  assert.deepEqual(await shown("policies", "policies_shown_3", "title"), ["Fax use", "Old travel"]);
  // Its read is the same with many more policies retired.
  const read = await queriesDuring(knex, () => shown("policies", "policies_shown_3", "title"));
  for (let index = 0; index < 30; index += 1) await gate.create(ctx, "policies", { title: `Retired ${String(index).padStart(2, "0")}`, status: "Retired" });
  assert.equal(await queriesDuring(knex, () => shown("policies", "policies_shown_3", "title")), read);
});
