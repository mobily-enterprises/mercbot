import assert from "node:assert/strict";
import test from "node:test";
import { freshTemplateApp } from "../support/freshTemplateApp.mjs";
import { day } from "../support/templateTests.mjs";

// Gift ideas' Spending, read as the owner reads it on a fresh install.

/** Rose and Sam, with gifts for them: each `[idea, for, occasion, days to its day, status, price]`. */
async function gifts(gate, ctx) {
  const rose = await gate.create(ctx, "contacts", { name: "Grandma Rose" });
  const sam = await gate.create(ctx, "contacts", { name: "Sam Okoro" });
  for (const [idea, who, occasion, when, status, price] of [
    ["Framed photo", rose, "Birthday", -20, "Given", 3500],
    ["Scarf", rose, "Christmas", 10, "Bought", 2000],
    ["Climbing voucher", sam, "Christmas", 30, "Idea", 6000],
    ["Old book", sam, "Birthday", -400, "Given", 1500]
  ]) await gate.create(ctx, "gifts", { idea, for_whom: who.id, occasion, when: day(when), status, price });
}

test("Spending adds up the last year's gifts bought for each person, leaving out ideas and older gifts", async (context) => {
  const { gate, ctx, query } = await freshTemplateApp(context, "gift_ideas", "gifts-person");
  await gifts(gate, ctx);
  const { totals, grandTotal } = await query("spending", "byPerson");
  assert.deepEqual(totals.map((row) => [row.label, row.count, row.total]), [["Grandma Rose", 2, 5500]]);
  assert.equal(grandTotal.total, 5500);
});

test("Spending adds up every gift bought for each occasion, leaving out ideas", async (context) => {
  const { gate, ctx, query } = await freshTemplateApp(context, "gift_ideas", "gifts-occasion");
  await gifts(gate, ctx);
  const { totals } = await query("spending", "byOccasion");
  assert.deepEqual(totals.map((row) => [row.key, row.count, row.total]), [["Birthday", 2, 5000], ["Christmas", 1, 2000]]);
});
