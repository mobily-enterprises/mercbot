import assert from "node:assert/strict";
import test from "node:test";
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
});
