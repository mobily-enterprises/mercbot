import assert from "node:assert/strict";
import test from "node:test";
import { day, oldTemplateApp, templateBefore } from "../support/templateTests.mjs";

// Leave requests, remade on the ready-made pieces: an app made from the old template takes the new version with Has
// updates and keeps every record exactly as it was, each in its place on the new screens.
const BEFORE = await templateBefore("leaveTemplateBefore.json");

test("an app on the old Leave requests takes the new template and keeps every record where it belongs", async (context) => {
  const { home, ctx, takeUpdate, records, shown } = await oldTemplateApp(context, { key: "leave", slug: "leave-update", before: BEFORE });
  const { gate } = home.apps;
  await gate.create(ctx, "leave_requests", { person: "Ana", from: day(2), to: day(4), kind: "Holiday", status: "Pending" });
  await gate.create(ctx, "leave_requests", { person: "Bo", from: day(-20), to: day(-18), kind: "Sick", status: "Approved" });
  const before = await records(["leave_requests"]);

  const result = await takeUpdate();
  assert.deepEqual(result, { updated: true, forked: false }, JSON.stringify(result));
  assert.deepEqual(await records(["leave_requests"]), before, "every record exactly as it was");
  assert.deepEqual(await shown("requests", "leave_requests_shown", "person"), ["Ana"]);
  assert.deepEqual(await shown("requests", "leave_requests_shown_2", "person"), ["Ana"]);
});
