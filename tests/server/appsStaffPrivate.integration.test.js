import assert from "node:assert/strict";
import test from "node:test";
import { freshTemplateApp } from "../support/freshTemplateApp.mjs";

// Staff records: a person has one set of private details, however they're added; and Summary counts the people by
// department and by status. Its owner (Pat) works on 8 June 2026 at noon, which stands still while the test runs.

/** Staff installed afresh in a home of its own and published by Pat. */
function installed(context, slug) {
  context.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-06-08T12:00:00.000Z") });
  return freshTemplateApp(context, "staff", slug);
}

test("A second set of private details for the same person is refused", async (context) => {
  const { gate, ctx } = await installed(context, "staff-private");
  const ana = await gate.create(ctx, "staff", { name: "Ana Lima", status: "Active" });
  const ben = await gate.create(ctx, "staff", { name: "Ben Ode", status: "Active" });
  await gate.create(ctx, "staff_private", { staff: ana.id, contract: "Permanent" });
  await assert.rejects(gate.create(ctx, "staff_private", { staff: ana.id, contract: "Part time" }), {
    status: 409,
    code: "apps_link_unique_taken",
    message: "Person: that record already has one, and it can have only one."
  });
  await gate.create(ctx, "staff_private", { staff: ben.id, contract: "Part time" });
  assert.equal((await gate.read(ctx, "staff_private")).records.length, 2);
});

/** Four people: Ana and Ben in Design (Ben on leave), Cy who left Sales, and Dee in no department. */
async function staffOfFour(gate, ctx) {
  const design = await gate.create(ctx, "departments", { name: "Design" });
  const sales = await gate.create(ctx, "departments", { name: "Sales" });
  await gate.create(ctx, "staff", { name: "Ana", department: design.id, status: "Active" });
  await gate.create(ctx, "staff", { name: "Ben", department: design.id, status: "On leave" });
  await gate.create(ctx, "staff", { name: "Cy", department: sales.id, status: "Left" });
  await gate.create(ctx, "staff", { name: "Dee", status: "Active" });
  return { [design.id]: "Design", [sales.id]: "Sales" };
}

test("Summary, of four people", async (context) => {
  const { gate, ctx, query } = await installed(context, "staff-summary");
  const names = await staffOfFour(gate, ctx);

  await context.test("counts the people in each department, leaving out who has left", async () => {
    const byDepartment = (await query("summary", "byDepartment")).totals;
    assert.deepEqual(byDepartment.map((group) => [names[group.key] ?? group.key, group.count]).sort(), [[null, 1], ["Design", 2]]);
  });

  await context.test("counts everyone by status, who has left too", async () => {
    const byStatus = (await query("summary", "byStatus")).totals;
    assert.deepEqual(byStatus.map((group) => [group.key, group.count]).sort(), [["Active", 2], ["Left", 1], ["On leave", 1]]);
  });
});
