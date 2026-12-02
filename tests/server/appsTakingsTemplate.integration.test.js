import assert from "node:assert/strict";
import test from "node:test";
import { oldTemplateApp, templateBefore } from "../support/templateTests.mjs";

// Daily takings, remade on the ready-made pieces: an app made from the old template takes the new version with Has
// updates and keeps every record exactly as it was, each in its place on the new screens.
const BEFORE = await templateBefore("takingsTemplateBefore.json");

test("an app on the old Daily takings takes the new template and keeps every record where it belongs", async (context) => {
  // Today stands still while the test runs: the records' dates and the screens' "today" are the same day.
  context.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const { home, ctx, app, takeUpdate } = await oldTemplateApp(context, { key: "takings", slug: "takings-update", before: BEFORE });
  const { gate } = home.apps;
  const day = (days) => new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);
  await gate.create(ctx, "takings", { day: day(-2), till: "Main till", cash: 1000, card: 2000 });
  await gate.create(ctx, "takings", { day: day(-1), till: "Web shop", card: 5000 });
  const read = async () => Object.fromEntries(await Promise.all(["takings"].map(async (table) => [table, (await gate.read(ctx, table)).records])));
  const before = await read();

  const result = await takeUpdate();
  assert.deepEqual(result, { updated: true, forked: false }, JSON.stringify(result));
  assert.deepEqual(await read(), before, "every record exactly as it was");
  const query = async (screen, name, params = {}) => (await home.apps.runtime.query(ctx, { slug: app.slug, screen, query: name, params })).records;
  assert.deepEqual((await query("days", "takings_shown")).map((row) => [row.till, row.total]), [["Web shop", 5000], ["Main till", 3000]]);
});
