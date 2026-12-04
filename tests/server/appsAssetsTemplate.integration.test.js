import assert from "node:assert/strict";
import test from "node:test";
import { day, oldTemplateApp, templateBefore } from "../support/templateTests.mjs";

// The Asset register, remade on the ready-made pieces: an app made from the old template takes the new version with
// Has updates and keeps every record exactly as it was, each in its place on the new screens.
const BEFORE = await templateBefore("assetsTemplateBefore.json");

test("an app on the old Asset register takes the new template and keeps every record where it belongs", async (context) => {
  // Today stands still while the test runs: the records' dates and the screens' "today" are the same day.
  context.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const { home, ctx, takeUpdate, records, shown } = await oldTemplateApp(context, { key: "assets", slug: "assets-update", before: BEFORE });
  const { gate } = home.apps;
  await gate.create(ctx, "assets", { name: "Laptop", kind: "Laptop", status: "In use", warranty_until: day(20) });
  await gate.create(ctx, "assets", { name: "Old chair", kind: "Furniture", status: "Retired" });
  const before = await records(["assets"]);

  const result = await takeUpdate();
  assert.deepEqual(result, { updated: true, forked: false }, JSON.stringify(result));
  assert.deepEqual(await records(["assets"]), before, "every record exactly as it was");
  assert.deepEqual(await shown("assets", "assets_shown", "name"), ["Laptop"]);
  assert.deepEqual(await shown("assets", "assets_shown_2", "name"), ["Laptop"]);
});
