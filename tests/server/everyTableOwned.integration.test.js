// Every table of the migrated database has one owner: a table resource one feature of the installed server owns
// (Mercbot's own and JSKIT's), a table a JSKIT package keeps outside resources, or a retired table nothing uses, kept until
// a later release drops it. A table no feature owns is a table anything could reach by name. The whole server is built
// as it starts, and the resource runtime it owned every table through is read once its boot is done.
import test from "node:test";
import { defineProvider } from "@jskit-ai/kernel/shared/capabilities";
import { LOCAL_AUTH_INFRASTRUCTURE_TABLES } from "@jskit-ai/auth-provider-local-db-core/server/lib/index";
import { DATABASE_RUNTIME_INFRASTRUCTURE_TABLES } from "@jskit-ai/database-runtime/server/database";
import { REALTIME_INFRASTRUCTURE_TABLES } from "@jskit-ai/realtime/server/runtime";
import { expectEveryTableOwned } from "@jskit-ai/resource-runtime/test";
import { createServerWith } from "../../server.js";
import { connectTestDatabase } from "../support/testDatabase.mjs";
import { testServerEnv } from "../support/testEnv.mjs";

// json-rest-api's AnyAPI storage, where the apps package keeps the tables people define while an app runs, each
// home's under its own tenant (packages/apps/src/server/anyapi.js); no table resource describes them.
const ANYAPI_STORAGE_TABLES = Object.freeze(["any_resource_configs", "any_field_configs", "any_relationship_configs", "any_records", "any_links", "any_unique_keys", "any_moved_slots"]);

// Retired tables, kept but read and written by nothing (D-221): BotApps are read from the repository when an app is
// opened, so the stored catalogue and the claim of its refresh are gone from the code, and their tables stay in the
// database until a later release's migration drops them (migrations only add, then remove a release later).
const RETIRED_TABLES = Object.freeze(["app_catalogues", "app_catalogue_claims"]);

// JSKIT's own infrastructure tables, which its packages' migrations create and keep outside resources: the routes'
// shared rate-limit counts (@jskit-ai/database-runtime) and the realtime events between servers (@jskit-ai/realtime).
const JSKIT_INFRASTRUCTURE_TABLES = Object.freeze([...DATABASE_RUNTIME_INFRASTRUCTURE_TABLES, ...REALTIME_INFRASTRUCTURE_TABLES]);

const runtimeEnv = Object.freeze({
  ...testServerEnv(),
  AUTH_LOCAL_SESSION_SECRET: "server-test-only-session-secret",
  DB_CLIENT: "pg",
  HOST: "127.0.0.1",
  NODE_ENV: "test",
  APP_ENV: "test",
  PORT: "0",
  SERVER_SURFACE: "all"
});

test("every table of the migrated database has an owner", async (context) => {
  const knex = await connectTestDatabase();
  context.after(() => knex.destroy());
  let resources = null;
  const ResourceRuntimeProbe = defineProvider({
    id: "test.resource-runtime-probe",
    requires: { runtime: "runtime.resources" },
    setup({ runtime }) {
      resources = runtime;
    }
  });
  const app = await createServerWith({ runtimeEnv, providers: [ResourceRuntimeProbe] });
  context.after(() => app.close());
  // The usage tables' partitions (D-73) are their parent table's, which the account feature owns.
  const { rows: partitions } = await knex.raw(`
    select c.relname as name from pg_inherits i join pg_class c on c.oid = i.inhrelid join pg_class p on p.oid = i.inhparent
    where p.relname in ('usage_daily', 'usage_events')`);
  await expectEveryTableOwned({
    knex,
    runtime: resources,
    infrastructureTables: [
      ...LOCAL_AUTH_INFRASTRUCTURE_TABLES, ...JSKIT_INFRASTRUCTURE_TABLES, ...ANYAPI_STORAGE_TABLES, ...RETIRED_TABLES, ...partitions.map((row) => row.name)
    ],
    environment: runtimeEnv
  });
});
