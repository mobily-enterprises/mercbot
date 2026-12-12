import assert from "node:assert/strict";
import test from "node:test";
import { appsHome } from "../support/appsHome.mjs";
import { asOwner } from "../support/templateTests.mjs";

// Staff records: a person has one set of private details, however they're added; and Summary counts the people by
// department and by status.

/**
 * `key` installed afresh in a home of its own and published by its owner (Pat), on 8 June 2026 at noon, which stands
 * still while the test runs: their gate ctx, the gate and the app's screens' reads.
 */
async function installed(context, slug, key) {
  context.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-06-08T12:00:00.000Z") });
  const home = await appsHome(context, { slug });
  const ctx = await asOwner(home);
  const { app, errors } = await home.apps.installTemplate(ctx, key);
  assert.deepEqual(errors, []);
  await home.apps.apps.publish(ctx.actor, app.slug, { canManage: true }, home.options);
  const read = (screen, query, params = {}) => home.apps.runtime.query(ctx, { slug: app.slug, screen, query, params });
  return { home, ctx, app, gate: home.apps.gate, read };
}

test("A second set of private details for the same person is refused", async (context) => {
  const { gate, ctx } = await installed(context, "staff-private", "staff");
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

test("Summary counts the people in each department, leaving out who has left", async (context) => {
  const { gate, ctx, read } = await installed(context, "staff-departments", "staff");
  const names = await staffOfFour(gate, ctx);
  const byDepartment = (await read("summary", "byDepartment")).totals;
  assert.deepEqual(byDepartment.map((group) => [names[group.key] ?? group.key, group.count]).sort(), [[null, 1], ["Design", 2]]);
});

test("Summary counts everyone by status, who has left too", async (context) => {
  const { gate, ctx, read } = await installed(context, "staff-statuses", "staff");
  await staffOfFour(gate, ctx);
  const byStatus = (await read("summary", "byStatus")).totals;
  assert.deepEqual(byStatus.map((group) => [group.key, group.count]).sort(), [["Active", 2], ["Left", 1], ["On leave", 1]]);
});
