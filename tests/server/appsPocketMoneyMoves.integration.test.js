import assert from "node:assert/strict";
import test from "node:test";
import { freshTemplateApp } from "../support/freshTemplateApp.mjs";

// Pocket money's All money: every child's money in and out, newest first, each with whose it is, read on 8 June 2026 at
// noon.

test("All money lists every child's money in and out, newest first", async (context) => {
  context.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-06-08T12:00:00.000Z") });
  const { gate, ctx, query } = await freshTemplateApp(context, "pocket_money", "pocket-all-money");
  const maya = await gate.create(ctx, "kids", { name: "Maya" });
  const theo = await gate.create(ctx, "kids", { name: "Theo" });
  await gate.create(ctx, "money_moves", { kid: maya.id, on: "2026-06-01", kind: "Gift", amount: 2000 });
  await gate.create(ctx, "money_moves", { kid: theo.id, on: "2026-06-05", kind: "Allowance", amount: 300 });
  await gate.create(ctx, "money_moves", { kid: maya.id, on: "2026-06-03", kind: "Spent", amount: 350 });
  const { records } = await query("moves", "money_moves_shown");
  assert.deepEqual(records.map((row) => [row.kid?.label, row.on, row.kind, row.amount]), [
    ["Theo", "2026-06-05", "Allowance", 300],
    ["Maya", "2026-06-03", "Spent", 350],
    ["Maya", "2026-06-01", "Gift", 2000]
  ]);
});
