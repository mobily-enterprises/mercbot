import assert from "node:assert/strict";
import test from "node:test";
import { oldTemplateApp, templateBefore } from "../support/templateTests.mjs";

// Chores and points, remade on the ready-made pieces: an app made from the old template takes the new version and
// keeps every chore exactly as it was, each in its place: what's to do by when, what's waiting for a grown-up's OK,
// and the points.
const BEFORE = await templateBefore("choresTemplateBefore.json");

/** A member of the home beside its owner (`name`), and their gate ctx. */
async function memberIn(home, knex, cleanup, name) {
  const stamp = `${Date.now()}${Math.random().toString(36).slice(2, 6)}`;
  const [row] = await knex("users").insert({ auth_provider: "test", auth_provider_user_sid: `${name}-${stamp}`, email: `${name.toLowerCase()}-${stamp}@example.com`, username: `${name.toLowerCase()}${stamp}`, display_name: name }).returning("id");
  const id = String(row.id ?? row);
  cleanup.after(() => knex("users").where({ id }).del());
  await knex("workspace_memberships").insert({ workspace_id: home.workspaceId, user_id: id, role_sid: "member", status: "active" });
  return { options: home.memberOptions(id, home.workspace, { role: "member", permissions: [] }), actor: { type: "person", id, name }, via: { kind: "data" } };
}

test("an app on the old chores takes the new template and keeps every record where it belongs", async (context) => {
  const { home, ctx, app, takeUpdate } = await oldTemplateApp(context, { key: "chores", slug: "chores-update", before: BEFORE });
  const { gate } = home.apps;
  const day = (days) => new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);
  await gate.create(ctx, "chores", { task: "Feed the cat", who: "Maya", points: 2, due: day(1), status: "To do" });
  await gate.create(ctx, "chores", { task: "Tidy up", who: "Theo", points: 5, due: day(-1), status: "Done" });
  await gate.create(ctx, "chores", { task: "Wash the car", who: "Maya", points: 8, due: day(-3), status: "Approved" });
  await gate.create(ctx, "chores", { task: "Water plants", who: "Theo", points: 1, due: day(2) });
  const read = async () => Object.fromEntries(await Promise.all(["chores"].map(async (table) => [table, (await gate.read(ctx, table)).records])));
  const before = await read();

  const result = await takeUpdate();
  assert.deepEqual(result, { updated: true, forked: false }, JSON.stringify(result));
  assert.deepEqual(await read(), before, "every record exactly as it was");
  const query = async (screen, name, params = {}) => (await home.apps.runtime.query(ctx, { slug: app.slug, screen, query: name, params })).records;
  const shown = async (screen, name, field, params = {}) => (await query(screen, name, params)).map((row) => row[field]);
  assert.deepEqual(await shown("chores", "chores_shown", "task"), ["Feed the cat", "Water plants"]);
  assert.deepEqual(await shown("chores", "chores_shown_2", "task"), ["Tidy up"]);
});

// "A grown-up approves" was only a button any member (a child too) could press: a rule on saving now keeps approving, taking
// an approval back and changing an approved chore's points to the home's owners and admins (D-66, amended 2026-12-02).
test("on Chores and points only a grown-up approves a chore, takes an approval back or changes an approved chore's points", async (context) => {
  const { cleanup, knex, home, ctx, takeUpdate } = await oldTemplateApp(context, { key: "chores", slug: "chores-approving", before: BEFORE });
  assert.deepEqual(await takeUpdate(), { updated: true, forked: false });
  const { gate } = home.apps;
  const maya = await memberIn(home, knex, cleanup, "Maya");
  const bot = { ...ctx, actor: { type: "bot", id: "7", name: "Sweep" } };
  const refused = (message) => ({ statusCode: 400, code: "apps_rule_refused", message });
  const approving = refused("Only a grown-up (an owner or admin of this home) approves a chore.");
  const done = await gate.create(maya, "chores", { task: "Tidy up", who: "Maya", points: 5, status: "Done" });
  await assert.rejects(gate.update(maya, "chores", done.id, { status: "Approved" }), approving, "the child who did it");
  await assert.rejects(gate.update(bot, "chores", done.id, { status: "Approved" }), approving, "a bot");
  await assert.rejects(gate.create(maya, "chores", { task: "Sneaky", who: "Maya", points: 100, status: "Approved" }), approving, "a chore added approved");
  await gate.update(ctx, "chores", done.id, { status: "Approved" });
  await assert.rejects(gate.update(maya, "chores", done.id, { points: 50 }), refused("Only a grown-up (an owner or admin of this home) changes an approved chore's points."));
  await assert.rejects(gate.update(maya, "chores", done.id, { status: "Done" }), refused("Only a grown-up (an owner or admin of this home) takes an approval back."));
  await gate.update(maya, "chores", done.id, { notes: "Bed made too" });
});
