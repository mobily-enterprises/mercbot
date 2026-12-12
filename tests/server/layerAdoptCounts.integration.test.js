import assert from "node:assert/strict";
import test from "node:test";
import { appsHome, appsParts } from "../support/appsHome.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { queriesDuring } from "../support/queryCount.mjs";
import { createHomeZone } from "../../packages/apps/src/server/homeZone.js";
import { layerRecords } from "../../packages/apps/src/server/layerAccess.js";
import { createLayerSchedule } from "../../packages/apps/src/server/layerSchedule.js";

// The layers' schedule puts a home's linked calendars not on it yet on it (layerSchedule.js adopt, D-254): two reads a
// kind and one write of the links it adds, whatever the home holds, each link as whoever linked it, its first turn now.

/** A home with `count` Google calendars Pat linked, none of them on the schedule yet, and the schedule over it. */
async function linkedHome(context, slug, count) {
  const cleanup = cleanupStack(context);
  const home = await appsHome(cleanup, { slug });
  const { knex } = home;
  cleanup.after(() => knex("layer_links").where({ workspace_id: home.workspaceId }).del());
  // Pat, who links them, is the home's owner: a calendar's linker is someone of the home.
  await knex("workspace_memberships").insert({ workspace_id: home.workspaceId, user_id: home.userId, role_sid: "owner", status: "active" }).onConflict(["workspace_id", "user_id"]).merge();
  const person = { type: "person", id: home.userId, name: "Pat" };
  await home.apps.catalog.ensureTable(home.ctx(person), "calendars");
  const { resources, registry, gate, systemContext } = appsParts(home, { context });
  const rec = layerRecords(gate, { ...home.ctx(person), via: { kind: "layer" } }, await registry.loadTables(home.options));
  const calendars = await rec("createMany", "calendars", Array.from({ length: count }, (_, index) => ({
    name: `Calendar ${index}`, provider: "Google", account: "pat@example.com", external_id: `c${index}@group`, linked_by: home.userId
  })));
  const connected = () => ({ run: async () => assert.fail("putting calendars on the schedule asks no provider") });
  const homes = { findById: async () => ({ ownerUserId: home.userId }) };
  const schedule = createLayerSchedule({
    resources, gate, registry, connected, systemContext, homes, homeZone: createHomeZone({ resources }), webhooks: { seal: () => "seal", base: () => "https://copy.test" }
  });
  return { home, schedule, calendars };
}

/** The statements one adopt of the home sends, and the links it then has: [record id, linked by, turn due now]. */
async function adopted({ home, schedule }) {
  const statements = await queriesDuring(home.knex, () => schedule.adopt(home.workspaceId));
  const links = await home.knex("layer_links").where({ workspace_id: home.workspaceId, kind: "calendars" }).orderBy("id")
    .select("record_id", "linked_by_user_id", home.knex.raw("next_sync_at <= now() as due"));
  return { statements, links: links.map((link) => [link.record_id, String(link.linked_by_user_id), link.due]) };
}

test("putting a home's linked calendars on the schedule sends as many statements for 60 as for 2", async (context) => {
  const few = await adopted(await linkedHome(context, "layer-adopt-few", 2));
  const many = await adopted(await linkedHome(context, "layer-adopt-many", 60));
  assert.equal(many.statements, few.statements);
});

test("each linked calendar put on the schedule is its linker's, its first turn now", async (context) => {
  const made = await linkedHome(context, "layer-adopt-links", 3);
  const { links } = await adopted(made);
  assert.deepEqual(links, made.calendars.map((calendar) => [String(calendar.id), made.home.userId, true]));
});
