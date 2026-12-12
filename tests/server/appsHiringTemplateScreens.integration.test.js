import assert from "node:assert/strict";
import test from "node:test";
import { freshTemplateApp } from "../support/freshTemplateApp.mjs";

// The Hiring pipeline's Pipeline chart, read as the owner reads it on a fresh install.

test("Pipeline counts the candidates at each stage", async (context) => {
  const { gate, ctx, query } = await freshTemplateApp(context, "hiring", "hiring-stages");
  const designer = await gate.create(ctx, "job_openings", { title: "Designer", status: "Open" });
  for (const [name, stage] of [["Ada", "Interview"], ["Ben", "Applied"], ["Cy", "Applied"], ["Di", "Offer"], ["Eve", "Hired"], ["Flo", "Rejected"]]) {
    await gate.create(ctx, "candidates", { name, opening: designer.id, stage });
  }
  const { totals } = await query("pipeline", "byStage");
  assert.deepEqual(totals.map((row) => [row.key, row.count]), [["Applied", 2], ["Hired", 1], ["Interview", 1], ["Offer", 1], ["Rejected", 1]]);
});
