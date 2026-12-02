import assert from "node:assert/strict";
import test from "node:test";
import { oldTemplateApp, templateBefore } from "../support/templateTests.mjs";

// Members and renewals, remade on the ready-made pieces: an app made from the old template takes the new version with
// Has updates and keeps every record exactly as it was, each in its place on the new screens.
const BEFORE = await templateBefore("membershipsTemplateBefore.json");

test("an app on the old Members and renewals takes the new template and keeps every record where it belongs", async (context) => {
  const { home, ctx, app, takeUpdate } = await oldTemplateApp(context, { key: "memberships", slug: "memberships-update", before: BEFORE });
  const { gate } = home.apps;
  const day = (days) => new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);
  await gate.create(ctx, "members", { name: "Hannah", plan: "Yearly", renews: day(10), status: "Active" });
  await gate.create(ctx, "members", { name: "Diego", plan: "Monthly", renews: day(-90), status: "Lapsed" });
  const read = async () => Object.fromEntries(await Promise.all(["members"].map(async (table) => [table, (await gate.read(ctx, table)).records])));
  const before = await read();

  const result = await takeUpdate();
  assert.deepEqual(result, { updated: true, forked: false }, JSON.stringify(result));
  assert.deepEqual(await read(), before, "every record exactly as it was");
  const query = async (screen, name, params = {}) => (await home.apps.runtime.query(ctx, { slug: app.slug, screen, query: name, params })).records;
  const shown = async (screen, name, field, params = {}) => (await query(screen, name, params)).map((row) => row[field]);
  assert.deepEqual(await shown("members", "members_shown", "name"), ["Diego", "Hannah"]);
  assert.deepEqual(await shown("members", "members_shown_2", "name"), ["Hannah"]);
});
