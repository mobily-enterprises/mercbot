import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import { __testables as anyapiTestables } from "../../packages/apps/src/server/anyapi.js";
import { appsParts, startAppsOnce } from "../support/appsHome.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { newHome, newPeople } from "../support/homes.mjs";
import { planOf } from "../support/queryCount.mjs";

// A home's apps' records live in AnyAPI's tables under its tenant (`ws:<home>`, and `ws:<home>:p:<copy>` for each
// practice copy), which no foreign key ties to the home (D-314): a deleted account's homes take theirs with them
// (account.deleting, homePurge.js), a batch at a time.

const { tenantOf, practiceTenantOf } = anyapiTestables;
const TENANT_TABLES = ["any_records", "any_links", "any_unique_keys", "any_resource_configs"];

const fileCleanup = cleanupStack({ after });
let shared = null;
before(async () => {
  shared = await startAppsOnce({ extras: { requires: { events: "runtime.events" } } });
  fileCleanup.after(() => shared.stop());
});

/** How many rows each of AnyAPI's tenant tables holds for `tenant`, in TENANT_TABLES' order. */
async function rowsOf(tenant) {
  const counts = [];
  for (const table of TENANT_TABLES) counts.push(Number((await shared.knex(table).where({ tenant_id: tenant }).count("* as n").first()).n));
  return counts;
}

/** A link row of `tenant`'s, as AnyAPI keeps a relationship's (the apps declare none, so a link is only ever left over). */
const linkOf = (tenant) => ({ tenant_id: tenant, relationship: "members", left_resource: "t-1", left_id: "1", right_resource: "t-2", right_id: "2" });

/**
 * A home `owner` owns, with `members` beside them, as its apps fill it: a Members table with a unique email, two
 * records, a saved test's practice copy holding a third, and a link row in each tenant. Its tenants' rows go when the
 * test ends, whatever it proved.
 */
async function filledHome(cleanup, owner, members = []) {
  const { knex, started } = shared;
  const { homeId, slug } = await newHome({ knex, cleanup }, owner, { members, slug: "purge" });
  const workspace = { id: homeId, slug };
  const options = started.memberOptions(owner, workspace);
  const parts = appsParts({ ...started, knex, workspaceId: homeId, workspace, options });
  const person = { type: "person", id: String(owner), name: "Pat" };
  await parts.registry.createTable(person, { key: "members", fields: [{ key: "name", type: "text", required: true }, { key: "email", type: "email", unique: true }] }, options);
  const ctx = { options, actor: person, via: { kind: "data" } };
  for (const name of ["Ann", "Bea"]) await parts.gate.create(ctx, "members", { name, email: `${name.toLowerCase()}@example.com` });
  const copy = parts.practices.forTest(await parts.registry.loadTables(options), options);
  await parts.gate.create({ ...ctx, practice: copy.practice() }, "members", { name: "Cy", email: "cy@example.com" });
  const tenants = [tenantOf(homeId), practiceTenantOf(homeId, copy.id)];
  await knex("any_links").insert(tenants.map(linkOf));
  cleanup.after(async () => {
    for (const table of TENANT_TABLES) await knex(table).whereIn("tenant_id", tenants).del();
  });
  return { homeId, tenants };
}

/**
 * A home a person of its own owns, with one table's slot, `records` records and a link, as its apps leave them: its rows
 * go when the test ends, whatever it proved.
 */
async function ownedHome(cleanup, records) {
  const { knex } = shared;
  const [owner] = await newPeople({ knex, cleanup }, ["Pat"]);
  const { homeId } = await newHome({ knex, cleanup }, owner, { slug: "purge-batch" });
  const tenant = tenantOf(homeId);
  cleanup.after(async () => {
    for (const table of TENANT_TABLES) await knex(table).where({ tenant_id: tenant }).del();
  });
  await knex("any_resource_configs").insert({ tenant_id: tenant, resource: "t-1", schema_json: "{}", relationships_json: "{}" });
  await knex.batchInsert("any_records", Array.from({ length: records }, (_, index) => ({ tenant_id: tenant, resource: "t-1", logical_id: String(index + 1) })), 500);
  await knex("any_links").insert(linkOf(tenant));
  return { owner, tenant };
}

test("deleting an account deletes the apps' records, links, keys and slots of the homes it owns, their practice copies' too, and no other home's", async (context) => {
  const cleanup = cleanupStack(context);
  const [pat, ben] = await newPeople({ knex: shared.knex, cleanup }, ["Pat", "Ben"]);
  const own = await filledHome(cleanup, pat);
  const theirs = await filledHome(cleanup, ben, [pat]);
  const filled = { own: [[2, 1, 1, 1], [1, 1, 1, 1]], theirs: [[2, 1, 1, 1], [1, 1, 1, 1]] };
  const rows = async () => ({
    own: [await rowsOf(own.tenants[0]), await rowsOf(own.tenants[1])],
    theirs: [await rowsOf(theirs.tenants[0]), await rowsOf(theirs.tenants[1])]
  });
  assert.deepEqual(await rows(), filled, "each home's records, link, unique key and slot, and its practice copy's");

  await shared.started.capabilities.events.publish({ type: "account.deleting", userId: pat, email: "pat@example.com" });

  assert.deepEqual(await rows(), { own: [[0, 0, 0, 0], [0, 0, 0, 0]], theirs: filled.theirs }, "a home Pat only belongs to keeps everything");
});

test("finding a deleted account's homes' practice copies reads their slots alone, as many beside 400 other homes as beside 40", async (context) => {
  const { knex } = shared;
  // Homes 9100001 and 9100002, each with a practice copy; the others' ids start with theirs (91000010, 91000021...), so a
  // pattern that took home 9100001 for a prefix would read them too. Beside fewer, PostgreSQL may read the few slots whole
  // rather than through the index's ranges, as cheap at that size.
  const owned = ["9100001", "9100002"];
  const others = (count) => Array.from({ length: count }, (_, index) => `${owned[index % 2]}${index}`);
  const made = [];
  context.after(() => knex("any_resource_configs").whereIn("tenant_id", made).del());
  const slotsOf = (homeIds) => homeIds.flatMap((homeId) => [tenantOf(homeId), practiceTenantOf(homeId, "c")])
    .flatMap((tenant) => (made.push(tenant), ["t-1", "t-2"].map((resource) => ({ tenant_id: tenant, resource, schema_json: "{}", relationships_json: "{}" }))));
  await knex("any_resource_configs").insert(slotsOf(owned));
  // The rows the plan's scans take from the table or its index (a seq scan's, or the index's however PostgreSQL reaches
  // it, bitmap or not), so the count is the same whichever way the planner picks at each size.
  const leafRows = (node) => (node.Plans
    ? node.Plans.reduce((sum, child) => sum + leafRows(child), 0)
    : ((node["Actual Rows"] || 0) + (node["Rows Removed by Filter"] || 0)) * (node["Actual Loops"] || 1));
  /** The rows the read of `owned`'s tenants reads, and the tenants it finds. */
  async function read() {
    const statements = [];
    // Its read, not AnyAPI's own reads of its slots' versions, which come every few seconds whatever the work.
    const seen = (query) => /from "any_resource_configs".* like /iu.test(String(query?.sql || "")) && statements.push({ sql: query.sql, bindings: query.bindings || [] });
    knex.on("query", seen);
    let tenants;
    try {
      tenants = await shared.started.apps.anyapi.tenantsOf(owned);
    } finally {
      knex.removeListener("query", seen);
    }
    const rowsRead = [];
    for (const statement of statements) rowsRead.push(leafRows((await planOf(knex, statement)).plan));
    return { tenants, rowsRead };
  }
  await knex("any_resource_configs").insert(slotsOf(others(40)));
  await knex.raw("analyze any_resource_configs");
  const few = await read();
  await knex("any_resource_configs").insert(slotsOf(others(400).slice(40)));
  await knex.raw("analyze any_resource_configs");
  const many = await read();

  const tenants = ["ws:9100001", "ws:9100002", "ws:9100001:p:c", "ws:9100002:p:c"];
  assert.deepEqual([few, many], [{ tenants, rowsRead: [4] }, { tenants, rowsRead: [4] }], "their copies' four slots alone, at both sizes");
});

test("deleting an account deletes its homes' records 1000 a statement: one delete for 3 records, three for 2500", async (context) => {
  const cleanup = cleanupStack(context);
  const deletes = [];
  for (const records of [3, 2500]) {
    const { owner, tenant } = await ownedHome(cleanup, records);
    let count = 0;
    const counted = (query) => {
      if (/^delete from "any_records"/iu.test(String(query?.sql || ""))) count += 1;
    };
    shared.knex.on("query", counted);
    try {
      await shared.started.capabilities.events.publish({ type: "account.deleting", userId: owner, email: "pat@example.com" });
    } finally {
      shared.knex.removeListener("query", counted);
    }
    assert.deepEqual(await rowsOf(tenant), [0, 0, 0, 0], `all ${records} records gone, with the link and the slot`);
    deletes.push(count);
  }
  assert.deepEqual(deletes, [1, 3]);
});
