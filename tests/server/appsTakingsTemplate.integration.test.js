import assert from "node:assert/strict";
import test from "node:test";
import { day, oldTemplateApp, templateBefore } from "../support/templateTests.mjs";

// Daily takings, remade on the ready-made pieces: an app made from the old template takes the new version with Has
// updates and keeps every record exactly as it was, each in its place on the new screens.
const BEFORE = await templateBefore("takingsTemplateBefore.json");

test("an app on the old Daily takings takes the new template and keeps every record where it belongs", async (context) => {
  // Today stands still while the test runs: the records' dates and the screens' "today" are the same day.
  context.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const { home, ctx, takeUpdate, records, query } = await oldTemplateApp(context, { key: "takings", slug: "takings-update", before: BEFORE });
  const { gate } = home.apps;
  await gate.create(ctx, "takings", { day: day(-2), till: "Main till", cash: 1000, card: 2000 });
  await gate.create(ctx, "takings", { day: day(-1), till: "Web shop", card: 5000 });
  const before = await records(["takings"]);

  const result = await takeUpdate();
  assert.deepEqual(result, { updated: true, forked: false }, JSON.stringify(result));
  assert.deepEqual(await records(["takings"]), before, "every record exactly as it was");
  assert.deepEqual((await query("days", "takings_shown")).map((row) => [row.till, row.total]), [["Web shop", 5000], ["Main till", 3000]]);
});
