import assert from "node:assert/strict";
import test from "node:test";
import { freshTemplateApp } from "../support/freshTemplateApp.mjs";
import { day } from "../support/templateTests.mjs";

// Customer feedback's Scores, read as the owner reads them on a fresh install.

/** Feedback of each `[rating, topic]`. */
async function rated(gate, ctx, rows) {
  for (const [rating, about] of rows) await gate.create(ctx, "feedback", { rating, about, comments: `${about}: ${rating} of 5`, status: "New", received: day(-1) });
}

test("Scores averages the rating of each topic", async (context) => {
  const { gate, ctx, query } = await freshTemplateApp(context, "feedback", "feedback-topics");
  await rated(gate, ctx, [[2, "Delivery"], [4, "Delivery"], [5, "Service"], [4, "Service"], [3, "Service"]]);
  const { totals } = await query("scores", "byTopic");
  assert.deepEqual(totals.map((row) => [row.key, row.count, row.total]), [["Service", 3, 4], ["Delivery", 2, 3]]);
});

test("Scores counts the feedback given each rating", async (context) => {
  const { gate, ctx, query } = await freshTemplateApp(context, "feedback", "feedback-ratings");
  await rated(gate, ctx, [[2, "Delivery"], [4, "Delivery"], [4, "Service"], [5, "Service"]]);
  const { totals } = await query("scores", "byRating");
  assert.deepEqual(totals.map((row) => [row.key, row.count]), [[4, 2], [2, 1], [5, 1]]);
});
