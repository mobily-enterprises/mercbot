import assert from "node:assert/strict";
import test from "node:test";
import { appsHome, appsParts } from "../support/appsHome.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { createHomeZone } from "../../packages/apps/src/server/homeZone.js";
import { createLayerSchedule } from "../../packages/apps/src/server/layerSchedule.js";

// The layers' schedule (D-254) claims the next link whose turn has come, across every home, once a minute or more: at a
// realistic size (thousands of linked calendars and address books) it is found by ix_layer_links_due, never by reading
// the whole table.
test("the schedule's next due link is found by its index at thousands of links", async (context) => {
  const cleanup = cleanupStack(context);
  const home = await appsHome(cleanup, { slug: "layer-links-due" });
  const { knex } = home;
  cleanup.after(() => knex("layer_links").where({ workspace_id: home.workspaceId }).del());
  const rows = Array.from({ length: 5000 }, (_, index) => ({
    workspace_id: home.workspaceId,
    kind: index % 2 ? "calendars" : "address_books",
    record_id: `r${index}`,
    next_sync_at: knex.raw(`now() + make_interval(mins => ${(index % 300) - 5})`)
  }));
  for (let start = 0; start < rows.length; start += 500) await knex("layer_links").insert(rows.slice(start, start + 500));
  await knex.raw("analyze layer_links");
  // The claim the schedule's loop really sends (layerSchedule.js `runDue`, the resource's `due` filter), as it sent it.
  const { resources, registry, gate, systemContext } = appsParts(home, { context });
  const connected = () => ({ run: async () => assert.fail("a home with no calendar tables asks no provider") });
  const schedule = createLayerSchedule({ resources, gate, registry, connected, systemContext, homeZone: createHomeZone({ resources }), webhooks: { seal: () => "seal", base: () => "https://copy.test" } });
  const claims = [];
  const heard = (query) => {
    if (/skip locked/iu.test(String(query.sql)) && /layer_links/u.test(String(query.sql))) claims.push(query);
  };
  knex.on("query", heard);
  try {
    await schedule.runDue();
  } finally {
    knex.removeListener("query", heard);
  }
  assert.equal(claims.length, 5, "the loop claims one link at a time, five a turn, with 85 due");
  const [{ sql, bindings = [] }] = claims;
  const plan = (await knex.raw(`explain ${String(sql).replace(/\$\d+/gu, "?")}`, bindings)).rows.map((row) => row["QUERY PLAN"]).join("\n");
  assert.match(plan, /ix_layer_links_due/u, plan);
});

// A calendar or book whose home no longer has its tables (an app removed with them) has nothing to keep current: its
// turn takes it off the schedule, asking no provider, and a link whose turn hasn't come stays.
test("a link whose home has no calendar or address book tables leaves the schedule at its turn", async (context) => {
  const cleanup = cleanupStack(context);
  const home = await appsHome(cleanup, { slug: "layer-links-gone" });
  const { knex } = home;
  cleanup.after(() => knex("layer_links").where({ workspace_id: home.workspaceId }).del());
  await knex("layer_links").insert([
    { workspace_id: home.workspaceId, kind: "calendars", record_id: "61", next_sync_at: knex.raw("now() - interval '1 minute'") },
    { workspace_id: home.workspaceId, kind: "address_books", record_id: "62", next_sync_at: knex.raw("now() - interval '1 minute'") },
    { workspace_id: home.workspaceId, kind: "calendars", record_id: "63", next_sync_at: knex.raw("now() + interval '10 minutes'") }
  ]);
  const { resources, registry, gate, systemContext } = appsParts(home, { context });
  const connected = () => ({ run: async () => assert.fail("a home with no calendar tables asks no provider") });
  const schedule = createLayerSchedule({ resources, gate, registry, connected, systemContext, homeZone: createHomeZone({ resources }), webhooks: { seal: () => "seal", base: () => "https://copy.test" } });
  assert.equal(await schedule.runDue(), false);
  assert.deepEqual((await knex("layer_links").where({ workspace_id: home.workspaceId }).select("record_id")).map((row) => row.record_id), ["63"]);
});

// A sync's lease on its link (D-15): every sync of one calendar or book claims it first, so two never read it at once.
test("a link's lease is held by one sync at a time, until it lets go or the lease ends", async (context) => {
  const cleanup = cleanupStack(context);
  const home = await appsHome(cleanup, { slug: "layer-links-lease" });
  const { knex } = home;
  cleanup.after(() => knex("layer_links").where({ workspace_id: home.workspaceId }).del());
  const { resources, registry, gate, systemContext } = appsParts(home, { context });
  const connected = () => ({ run: async () => assert.fail("no provider is asked") });
  const books = createLayerSchedule({ resources, gate, registry, connected, systemContext, homeZone: createHomeZone({ resources }), webhooks: { seal: () => "seal", base: () => "https://copy.test" } })
    .forHome(home.workspaceId, "address_books");
  const first = await books.lease("51");
  assert.equal(typeof first, "function", "a link not on the schedule yet is put on, and held");
  assert.equal(await books.lease("51"), null, "held by the first");
  assert.equal(typeof (await books.lease("52")), "function", "another link is free");
  await first();
  const second = await books.lease("51");
  assert.equal(typeof second, "function", "let go, it's claimed again");
  await knex("layer_links").where({ workspace_id: home.workspaceId, record_id: "51" }).update({ lease_until: knex.raw("now() - interval '1 second'") });
  assert.equal(typeof (await books.lease("51")), "function", "an ended lease is free (its server stopped mid-sync)");
  await second();
  assert.equal(await books.lease("51"), null, "a sync whose lease ended lets go of nothing it no longer holds");
});

// D-15: two syncs of one book claim its lease at the same moment (a part's Sync and the schedule's turn, on two
// servers), the book not on the schedule yet: its link is made once (the inserts that lost the race find it), one sync
// holds the lease, and the others are told it's held.
test("two syncs claiming one link's lease at once: one holds it, the other finds it held", async (context) => {
  const cleanup = cleanupStack(context);
  const home = await appsHome(cleanup, { slug: "layer-links-lease-race" });
  const { knex } = home;
  cleanup.after(() => knex("layer_links").where({ workspace_id: home.workspaceId }).del());
  const { resources, registry, gate, systemContext } = appsParts(home, { context });
  const connected = () => ({ run: async () => assert.fail("no provider is asked") });
  const made = () => createLayerSchedule({ resources, gate, registry, connected, systemContext, homeZone: createHomeZone({ resources }), webhooks: { seal: () => "seal", base: () => "https://copy.test" } })
    .forHome(home.workspaceId, "address_books");
  const claims = await Promise.all([made().lease("81"), made().lease("81"), made().lease("81")]);
  assert.deepEqual(claims.map((claim) => typeof claim).sort(), ["function", "object", "object"], "one lease, two told it's held (null)");
  assert.equal(Number((await knex("layer_links").where({ workspace_id: home.workspaceId, record_id: "81" }).count({ n: "*" }))[0].n), 1);
});

// The schedule looks at each home that may hold a calendar the old Calendar's update moved over (D-254, layer_homes):
// one with the old Calendar's table still there is looked at again in an hour, one without it leaves the looks.
test("a home is looked at for linked calendars again in an hour while it has an old Calendar, and leaves the looks once it has none", async (context) => {
  const cleanup = cleanupStack(context);
  const old = await appsHome(cleanup, { slug: "layer-homes-old" });
  const none = await appsHome(cleanup, { slug: "layer-homes-none" });
  const { knex } = old;
  const { resources, registry, gate, systemContext } = appsParts(old, { context });
  await registry.createTable({ type: "person", id: String(old.userId), name: "Pat" }, { key: "cal_calendars", fields: [{ key: "name", type: "text" }] }, old.options);
  await knex("layer_homes").insert([{ workspace_id: old.workspaceId }, { workspace_id: none.workspaceId }]);
  cleanup.after(() => knex("layer_homes").whereIn("workspace_id", [old.workspaceId, none.workspaceId]).del());
  const connected = () => ({ run: async () => assert.fail("a home with no linked calendar asks no provider") });
  const homes = { findById: async () => ({ ownerUserId: old.userId }) };
  const schedule = createLayerSchedule({ resources, gate, registry, connected, systemContext, homes, homeZone: createHomeZone({ resources }), webhooks: { seal: () => "seal", base: () => "https://copy.test" } });
  await schedule.runDue();
  const looks = await knex("layer_homes").whereIn("workspace_id", [old.workspaceId, none.workspaceId])
    .select("workspace_id", knex.raw("round(extract(epoch from next_look_at - now()) / 60) as minutes"));
  assert.deepEqual(looks.map((row) => [String(row.workspace_id), Number(row.minutes)]), [[String(old.workspaceId), 60]]);
});

// A link reads its first share itself (calendarSync.js and contactsSync.js `link`), maybe in a run whose transaction
// hasn't ended, so its calendar isn't there yet for anyone else: the schedule's first turn of it comes after that, never
// at once, when another server's loop would find no calendar, take it off the schedule, and nothing would keep it current.
test("a calendar just put on the schedule waits for its first turn, so a link still reading it in stays on the schedule", async (context) => {
  const cleanup = cleanupStack(context);
  const home = await appsHome(cleanup, { slug: "layer-links-first" });
  const { knex } = home;
  cleanup.after(() => knex("layer_links").where({ workspace_id: home.workspaceId }).del());
  const { resources, registry, gate, systemContext } = appsParts(home, { context });
  const connected = () => ({ run: async () => assert.fail("nothing is asked of a provider before its turn") });
  const schedule = createLayerSchedule({ resources, gate, registry, connected, systemContext, homeZone: createHomeZone({ resources }), webhooks: { seal: () => "seal", base: () => "https://copy.test" } });
  await schedule.forHome(home.workspaceId, "calendars").note({ id: "41", linked_by: home.userId });
  assert.equal(await schedule.runDue(), false);
  const [link] = await knex("layer_links").where({ workspace_id: home.workspaceId }).select("record_id", knex.raw("round(extract(epoch from next_sync_at - now()) / 60) as minutes"));
  assert.deepEqual([link?.record_id, Number(link?.minutes)], ["41", 15], "still on the schedule, its first turn in 15 minutes");
});
