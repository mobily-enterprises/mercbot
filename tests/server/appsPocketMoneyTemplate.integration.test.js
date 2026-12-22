import assert from "node:assert/strict";
import test from "node:test";
import { appsHome } from "../support/appsHome.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { queriesAndAnswer } from "../support/queryCount.mjs";
import { asOwner, day, holdToday, oldTemplateApp, templateBefore } from "../support/templateTests.mjs";

// Pocket money, remade on the ready-made pieces: an app made from the old template takes the new version and keeps
// every child and money move exactly as they were, each child's balance worked out from them (its roll-ups, money in
// and spent, added by the update and worked out for every child, D-334).
const BEFORE = await templateBefore("pocketMoneyTemplateBefore.json");

test("an app on the old pocket money takes the new template and keeps every record where it belongs", async (context) => {
  const { home, ctx, takeUpdate, records, query } = await oldTemplateApp(context, { key: "pocket_money", slug: "pocket-money-update", before: BEFORE });
  const { gate } = home.apps;
  const maya = await gate.create(ctx, "kids", { name: "Maya", weekly: 500, saving_for: "A skateboard", goal: 6000 });
  await gate.create(ctx, "money_moves", { kid: maya.id, on: day(-3), kind: "Gift", amount: 2000 });
  await gate.create(ctx, "money_moves", { kid: maya.id, on: day(-1), kind: "Spent", amount: 300 });
  const before = await records(["kids", "money_moves"]);

  const result = await takeUpdate();
  assert.deepEqual(result, { updated: true, forked: false }, JSON.stringify(result));
  // The children as they were, but for the two roll-ups the update gave them.
  const kids = (await home.apps.registry.loadTables(home.options)).find((table) => table.key === "kids");
  const added = kids.fields.filter((field) => ["money_in", "money_spent"].includes(field.key)).map((field) => field.id);
  const after = await records(["kids", "money_moves"]);
  const without = (row) => Object.fromEntries(Object.entries(row).filter(([key]) => !added.includes(key)));
  assert.deepEqual({ ...after, kids: after.kids.map(without) }, before, "every record exactly as it was");
  assert.deepEqual((await query("kids", "kids_shown")).map((row) => [row.name, row.money_in, row.money_spent]), [["Maya", 2000, 300]]);
  assert.deepEqual((await query("kid", "money_moves_shown", { id: String(maya.id) })).map((row) => [row.kind, row.amount]), [["Spent", 300], ["Gift", 2000]], "her moves, newest first");
});

// The review, 2026-12-12: Children read at most 50 children and showed them as every one, so a home with more had the
// rest missing from its list. Its list is the children's own records now, each balance a roll-up on the child: a page
// of 100 with the rest counted (Show more), in the same reads for 101 children as for 199.
test("Children lists its children a page at a time with their balances, in the same reads for 101 children as for 199", async (context) => {
  holdToday(context);
  const home = await appsHome(cleanupStack(context), { slug: "pocket-money-many" });
  const ctx = await asOwner(home);
  const { app, errors } = await home.apps.installTemplate(ctx, "pocket_money");
  assert.deepEqual(errors, []);
  await home.apps.apps.publish(ctx.actor, app.slug, { canManage: true }, home.options);
  const { gate } = home.apps;
  const names = Array.from({ length: 199 }, (_, index) => `Child ${String(index).padStart(3, "0")}`);
  // A createMany makes at most 100 records.
  const add = async (some) => (await gate.createMany(ctx, "kids", some.slice(0, 100).map((name) => ({ name, weekly: 500 })))).concat(some.length > 100 ? await add(some.slice(100)) : []);
  const kids = await add(names.slice(0, 101));
  await gate.create(ctx, "money_moves", { kid: kids[100].id, on: day(-2), kind: "Gift", amount: 700 });
  await gate.create(ctx, "money_moves", { kid: kids[100].id, on: day(-1), kind: "Spent", amount: 200 });
  const children = (page = 1) => home.apps.runtime.query(ctx, { slug: app.slug, screen: "kids", query: "kids_shown", page });

  const few = await queriesAndAnswer(home.knex, children);
  assert.deepEqual([few.answer.records.map((row) => row.name), few.answer.total], [names.slice(0, 100), 101]);
  const last = (await children(2)).records;
  assert.deepEqual(last.map((row) => [row.name, row.money_in - row.money_spent]), [[names[100], 500]], "the 101st child's balance too");
  await add(names.slice(101));
  const many = await queriesAndAnswer(home.knex, children);
  assert.deepEqual([many.answer.records.map((row) => row.name), many.answer.total], [names.slice(0, 100), 199]);
  assert.equal(many.queries, few.queries, "the same reads for 199 children as for 101");
});
