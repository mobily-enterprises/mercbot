import assert from "node:assert/strict";
import test from "node:test";
import { oldTemplateApp, templateBefore } from "../support/templateTests.mjs";

// Pocket money, remade on the ready-made pieces: an app made from the old template takes the new version and keeps
// every child and money move exactly as they were, each child's balance worked out from them.
const BEFORE = await templateBefore("pocketMoneyTemplateBefore.json");

test("an app on the old pocket money takes the new template and keeps every record where it belongs", async (context) => {
  const { home, ctx, app, takeUpdate } = await oldTemplateApp(context, { key: "pocket_money", slug: "pocket-money-update", before: BEFORE });
  const { gate } = home.apps;
  const day = (days) => new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);
  const maya = await gate.create(ctx, "kids", { name: "Maya", weekly: 500, saving_for: "A skateboard", goal: 6000 });
  await gate.create(ctx, "money_moves", { kid: maya.id, on: day(-3), kind: "Gift", amount: 2000 });
  await gate.create(ctx, "money_moves", { kid: maya.id, on: day(-1), kind: "Spent", amount: 300 });
  const read = async () => Object.fromEntries(await Promise.all(["kids", "money_moves"].map(async (table) => [table, (await gate.read(ctx, table)).records])));
  const before = await read();

  const result = await takeUpdate();
  assert.deepEqual(result, { updated: true, forked: false }, JSON.stringify(result));
  assert.deepEqual(await read(), before, "every record exactly as it was");
  const query = async (screen, name, params = {}) => (await home.apps.runtime.query(ctx, { slug: app.slug, screen, query: name, params })).records;
  assert.deepEqual((await query("kids", "kids_shown")).map((row) => [row.name, row.balance, row.left]), [["Maya", 1700, 4300]]);
  assert.deepEqual((await query("kid", "money_moves_shown", { id: String(maya.id) })).map((row) => [row.kind, row.amount]), [["Spent", 300], ["Gift", 2000]], "her moves, newest first");
});
