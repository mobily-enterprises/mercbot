import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { createTableCatalog } from "../../packages/apps/src/server/tableCatalog.js";
import { TEMPLATES_DIR } from "../../packages/bots/src/server/templateResults.js";
import { freshTemplateApp } from "../support/freshTemplateApp.mjs";
import { asMember } from "../support/templateTests.mjs";
import { earlierTransactionsEnded } from "../support/testDatabase.mjs";

// Who reaches a ready-made app's records, through the real gate (D-138 and D-140, amended 2026-12-23): a table its
// template keeps to the home's owners and admins is made so as it's installed, by the app or by its bot, and the tables
// members work in themselves (Leave requests, New starter onboarding) stay the home's; a rule sees the
// person a bot acts for (`actor.for`), so a member's bot books a room only in its person's name; and a bot's change to
// where a channel's posts go sends its approved posts back to Draft.

const botOf = (member, name = "Sage") => ({ ...member, actor: { type: "bot", id: "7", name }, via: { kind: "bot" } });
const fieldOf = async (home, table, key) =>
  (await home.apps.registry.loadTables(home.options)).find((entry) => entry.key === table).fields.find((field) => field.key === key).id;

test("Staff records' private details are its owners' and admins' from the install, and a member is refused them", async (context) => {
  const { home, cleanup, ctx, gate } = await freshTemplateApp(context, "staff", "staff-kept");
  const table = (await home.apps.registry.loadTables(home.options)).find((entry) => entry.key === "staff_private");
  assert.deepEqual(table.access, { read: "managers", change: "managers", people: [] });
  const ana = await gate.create(ctx, "staff", { name: "Ana", status: "Active" });
  await gate.create(ctx, "staff_private", { staff: ana.id, salary: 4200000 });
  assert.equal((await gate.read(ctx, "staff_private")).records.length, 1, "the owner reads them");
  const kim = await asMember(home, cleanup, "Kim");
  await assert.rejects(gate.read(kim, "staff_private"), { statusCode: 403, code: "apps_table_private" });
  await assert.rejects(gate.create(kim, "staff_private", { staff: ana.id, salary: 1 }), { statusCode: 403, code: "apps_table_private" });
});

test("a member asks for time off and ticks their own onboarding step, and is still refused Staff's private details and Hiring", async (context) => {
  const { home, cleanup, ctx, gate } = await freshTemplateApp(context, "leave", "members-hr");
  for (const key of ["onboarding", "staff", "hiring"]) assert.deepEqual((await home.apps.installTemplate(ctx, key)).errors, [], key);
  const kim = await asMember(home, cleanup, "Kim");
  const asked = await gate.create(kim, "leave_requests", { person: "Kim", from: "2027-01-04", to: "2027-01-08", kind: "Holiday" });
  assert.equal((await gate.read(kim, "leave_requests")).records.some((record) => record.id === asked.id), true, "Kim reads her own request");
  const starter = await gate.create(ctx, "starters", { name: "Kim", start_date: "2027-01-04" });
  const step = await gate.create(ctx, "onboarding_steps", { starter: starter.id, step: "Read the handbook", owner: kim.actor.id });
  const done = await fieldOf(home, "onboarding_steps", "done");
  assert.equal((await gate.update(kim, "onboarding_steps", step.id, { done: true }))[done], true, "Kim ticks her step");
  for (const table of ["staff_private", "job_openings", "candidates"]) {
    await assert.rejects(gate.read(kim, table), { statusCode: 403, code: "apps_table_private" }, table);
  }
});

test("Leeway added before its app makes its tables the home's, as the app would", async (context) => {
  const { home, ctx } = await freshTemplateApp(context, "watchlist", "leeway-first");
  const catalog = createTableCatalog({ registry: home.apps.registry, gate: home.apps.gate });
  const leeway = JSON.parse(readFileSync(path.join(TEMPLATES_DIR, "time-off-tracker.json"), "utf8"));
  for (const table of leeway.tables) await catalog.ensureOwnTable(ctx, table);
  const tables = await home.apps.registry.loadTables(home.options);
  for (const key of ["leave_requests", "leave_balances"]) assert.equal(tables.find((entry) => entry.key === key).access, null, key);
});

test("a new table is everyone's or its owners' and admins', and no other access is taken as it's made", async (context) => {
  const { home, ctx } = await freshTemplateApp(context, "watchlist", "access-made");
  await assert.rejects(home.apps.registry.createTable(ctx.actor, { key: "secrets", access: "people", fields: [{ key: "text", type: "text" }] }, home.options), {
    statusCode: 400, code: "apps_table_access_invalid", message: 'A new table is everyone\'s in the home, or "managers": its owners and admins alone.'
  });
  assert.equal((await home.apps.registry.loadTables(home.options)).some((entry) => entry.key === "secrets"), false);
});

test("a member's bot books a room only in its person's name, and the home's owner books for anyone", async (context) => {
  const { home, cleanup, ctx, gate } = await freshTemplateApp(context, "room_bookings", "rooms-for");
  const kim = await asMember(home, cleanup, "Kim");
  const room = await gate.create(ctx, "rooms", { name: "Atlas", seats: 8 });
  const booking = (hour, bookedBy) => ({ room: room.id, title: "Call", starts: `2026-12-24T${hour}:00:00.000Z`, ends: `2026-12-24T${hour}:30:00.000Z`, booked_by: bookedBy });
  await assert.rejects(gate.create(botOf(kim), "room_bookings", booking("09", home.userId)), {
    statusCode: 400, code: "apps_rule_refused", message: "A booking is in the name of whoever makes it: only an owner or admin of this home books a room for someone else."
  });
  const kept = await gate.create(botOf(kim), "room_bookings", booking("10", kim.actor.id));
  const bookedBy = await fieldOf(home, "room_bookings", "booked_by");
  assert.equal(kept[bookedBy]?.id ?? kept[bookedBy], kim.actor.id, "its person's own booking is kept");
  await gate.create(ctx, "room_bookings", booking("11", kim.actor.id));
});

test("a bot's change to where a channel posts sends its queued and typed in posts back to Draft, and a person's leaves them", async (context) => {
  const { home, ctx, gate } = await freshTemplateApp(context, "content_calendar", "desk-reapproved");
  const brand = await gate.create(ctx, "publishing_brands", { name: "Lantern Coffee" });
  const kind = await gate.create(ctx, "publishing_kinds", { name: "X post", family: "Social", max_characters: 280 });
  const channel = await gate.create(ctx, "publishing_channels", { name: "Lantern on X", brand: brand.id, kind: kind.id, handle: "@lantern" });
  const queued = await gate.create(ctx, "publishing_posts", { channel: channel.id, title: "Winter blend", text: "It's back.", status: "Queued" });
  const typed = await gate.create(ctx, "publishing_posts", { channel: channel.id, title: "Typed", text: "Typed in.", status: "Typed in" });
  const status = await fieldOf(home, "publishing_posts", "status");
  const statuses = async () => [(await gate.get(ctx, "publishing_posts", queued.id))[status], (await gate.get(ctx, "publishing_posts", typed.id))[status]];
  const runJobs = async () => {
    await earlierTransactionsEnded(home.knex);
    await home.apps.scripts.runDue({ matchChanges: home.apps.watches.matchChanges });
  };
  await gate.update(ctx, "publishing_channels", channel.id, { handle: "@lantern_coffee" });
  await runJobs();
  assert.deepEqual(await statuses(), ["Queued", "Typed in"], "a person's change leaves what they approved");
  await gate.update(botOf(ctx, "Chorus"), "publishing_channels", channel.id, { handle: "@lantern_c0ffee" });
  await runJobs();
  assert.deepEqual(await statuses(), ["Draft", "Draft"], "a bot's change is for a person to approve again");
});

test("due_now leaves out a post whose channel a bot changed after it was approved, until a person approves it again", async (context) => {
  const { home, ctx, gate, app } = await freshTemplateApp(context, "content_calendar", "desk-due");
  const appId = (await home.apps.apps.find(app.slug, home.options)).id;
  const due = async () => (await home.apps.scripts.runNamed("source", appId, "due_now", {}, { kind: "button" }, null, home.options)).map((post) => post.title).sort();
  const brand = await gate.create(ctx, "publishing_brands", { name: "Lantern Coffee" });
  const kind = await gate.create(ctx, "publishing_kinds", { name: "X post", family: "Social", max_characters: 280 });
  const channel = await gate.create(ctx, "publishing_channels", { name: "Lantern on X", brand: brand.id, kind: kind.id, handle: "@lantern" });
  const other = await gate.create(ctx, "publishing_channels", { name: "Lantern news", brand: brand.id, kind: kind.id, handle: "@news" });
  const post = await gate.create(ctx, "publishing_posts", { channel: channel.id, title: "Winter blend", text: "It's back.", status: "Queued" });
  await gate.create(ctx, "publishing_posts", { channel: other.id, title: "Elsewhere", text: "Still here.", status: "Queued" });
  assert.deepEqual(await due(), ["Elsewhere", "Winter blend"]);
  await gate.update(ctx, "publishing_channels", channel.id, { handle: "@lantern_coffee" });
  assert.deepEqual(await due(), ["Elsewhere", "Winter blend"], "a person's change leaves what they approved");
  // The watches loop hasn't run: the post is still Queued, and due_now hands no one a post bound where nobody approved.
  await gate.update(botOf(ctx, "Chorus"), "publishing_channels", channel.id, { handle: "@lantern_c0ffee" });
  assert.deepEqual(await due(), ["Elsewhere"]);
  await earlierTransactionsEnded(home.knex);
  await home.apps.scripts.runDue({ matchChanges: home.apps.watches.matchChanges });
  assert.deepEqual(await due(), ["Elsewhere"], "back in Draft");
  await gate.update(ctx, "publishing_posts", post.id, { status: "Queued" });
  assert.deepEqual(await due(), ["Elsewhere", "Winter blend"], "approved again, it's due");
});
