import { __testables as anyapiTestables } from "../../packages/apps/src/server/anyapi.js";
import { CHANNEL } from "../../packages/notices/src/server/publishIn.js";

const { tenantOf, practiceTenantOf } = anyapiTestables;

// What a browser test adds to the fixtures' home (fixtures.mjs) by using it as a person does, taken away when it ends,
// so the next spec on the same Test Preview finds the home as the fixtures made it: an installed template's app, and
// the tables and the bot its install brought when the home had none (installTemplate, D-130, D-144), and a room. A
// worker's specs run one at a time, so what is new in the home while a test runs is the test's own.

/**
 * Notes what the fixtures' home (their person's personal home, slug `you` unless `home` names another) has now, on the
 * worker's test database.
 * @param {import("knex").Knex} knex
 * @param {string} [home]
 */
export async function homeAdditions(knex, home = "you") {
  const workspace = await knex("workspaces").where({ slug: home }).first("id");
  if (!workspace) throw new Error(`The fixtures' home "${home}" isn't on this database.`);
  const homeId = String(workspace.id);
  const highest = async (db, table) => Number((await db(table).where({ workspace_id: homeId }).max("id as id").first())?.id ?? 0);
  const ids = async (db, table) => new Set(await db(table).where({ workspace_id: homeId }).pluck("id"));
  const [apps, tables, bots, chats, audit] = await Promise.all([
    ids(knex, "apps"),
    ids(knex, "app_tables"),
    highest(knex, "bots"),
    highest(knex, "conversations"),
    highest(knex, "audit_events")
  ]);
  const added = async (db, table, before) => [...(await ids(db, table))].filter((id) => !before.has(id));

  return {
    /**
     * The bots and chats made since, which the test deletes as a person does (the bots' and chats' own routes: a bot's
     * direct chats go with it), before remove(). The home's main bot isn't among them: every home has one, made by
     * whatever first needs it (D-169), and it can't be deleted.
     * @param {import("knex").Knex} db
     */
    async made(db) {
      const newBots = (await db("bots").where({ workspace_id: homeId, is_main: false }).where("id", ">", bots).pluck("id")).map(String);
      const newChats = await db("conversations").where({ workspace_id: homeId }).where("id", ">", chats)
        .where((chat) => chat.whereNull("direct_bot_id").orWhereNotIn("direct_bot_id", newBots)).pluck("id");
      return { bots: newBots, chats: newChats.map(String) };
    },
    /**
     * Takes away the apps and tables made since, with their versions, pins, practice copies, fields and records, and
     * what the home's audit recorded since.
     * @param {import("knex").Knex} db
     */
    async remove(db) {
      const newApps = await added(db, "apps", apps);
      const newTables = await added(db, "app_tables", tables);
      const copies = newApps.length ? await db("app_practices").whereIn("app_id", newApps).pluck("id") : [];
      const practice = copies.map((id) => practiceTenantOf(homeId, id));
      await db.transaction(async (trx) => {
        for (const table of ["any_records", "any_resource_configs"]) {
          if (practice.length) await trx(table).whereIn("tenant_id", practice).del();
          if (newTables.length) await trx(table).where({ tenant_id: tenantOf(homeId) }).whereIn("resource", newTables).del();
        }
        // Their versions, pins, scripts and practice copies go with them (ON DELETE CASCADE), and the tables' fields.
        if (newApps.length) await trx("apps").whereIn("id", newApps).del();
        if (newTables.length) await trx("app_tables").whereIn("id", newTables).del();
        await trx("audit_events").where({ workspace_id: homeId }).where("id", ">", audit).del();
      });
      // The running server keeps the home's tables for a few seconds (registry.js): tell it they changed, as a change
      // made through it does, so an app installed again at once finds the tables it makes, not the ones just taken away.
      if (newTables.length) await db.raw("select pg_notify(?, ?)", [CHANNEL, JSON.stringify({ topic: "apps-registry", key: String(homeId), event: { from: "test-cleanup" } })]);
    }
  };
}
