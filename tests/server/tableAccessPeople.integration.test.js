import assert from "node:assert/strict";
import test from "node:test";
import { appsHome } from "../support/appsHome.mjs";
import { startBotRecords } from "../support/botRecords.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { queriesDuring, rowsFrom } from "../support/queryCount.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";

// Choosing who sees a table (D-138, PUT …/tables/:key/access) checks that everyone it names is in the home: only the
// people named, in the query, never every member of the home read to look a few up. On the test database, with the bots'
// own records of who is in a home.

const UNKNOWN = { error: "Everyone named must be in the home.", code: "apps_table_access_people_unknown", params: {} };

/** Pat's home (Pat owns it) with a Salaries table, `members(n)` adding n people to it, and its owner's browser. */
async function payHome(context) {
  const cleanup = cleanupStack(context);
  const knex = await connectTestDatabase();
  cleanup.after(() => knex.destroy());
  const records = await startBotRecords(knex, cleanup);
  const home = await appsHome(cleanup, { slug: "table-access-people", knex, records });
  const { userId: pat, workspaceId: homeId, options } = home;
  await knex("workspace_memberships").insert({ workspace_id: homeId, user_id: pat, role_sid: "owner", status: "active" }).onConflict(["workspace_id", "user_id"]).merge();
  const stamp = `${Date.now()}${Math.random().toString(36).slice(2, 6)}`;
  let made = 0;
  /** `count` new people, each a member of the home, or of no home with `outside`. */
  const members = async (count, { outside = false } = {}) => {
    const rows = Array.from({ length: count }, () => {
      made += 1;
      return { auth_provider: "test", auth_provider_user_sid: `access-${stamp}-${made}`, email: `access-${stamp}-${made}@example.com`, username: `access${stamp}${made}`, display_name: `Person ${made}` };
    });
    const ids = (await knex("users").insert(rows).returning("id")).map((row) => String(row.id));
    cleanup.after(() => knex("users").whereIn("id", ids).del());
    if (!outside) await knex("workspace_memberships").insert(ids.map((id) => ({ workspace_id: homeId, user_id: id, role_sid: "member", status: "active" })));
    return ids;
  };
  await home.apps.registry.createTable({ type: "person", id: pat, name: "Pat" }, { key: "salaries", fields: [{ key: "amount", type: "money" }] }, options);
  const owner = home.browser({ member: { userId: pat, workspace: home.workspace } });
  /** Pat lets `people` read Salaries: the route's answer, its statements and the memberships and users rows they read. */
  const choose = async (people) => {
    let answer = null;
    let users = 0;
    let statements = 0;
    const memberships = await rowsFrom(knex, "workspace_memberships", async () => {
      users = await rowsFrom(knex, "users", async () => {
        statements = await queriesDuring(knex, async () => {
          answer = await owner("PUT", `/api/w/${home.workspace.slug}/app-data/tables/salaries/access`, { read: "people", change: "managers", people });
        });
      });
    });
    return { answer, statements, memberships, users };
  };
  return { knex, home, homeId, members, choose };
}

test("choosing who sees a table reads the memberships of the people named alone, as many for a home of 3 as of 43", async (context) => {
  const { members, choose } = await payHome(context);
  const [ann, ben] = await members(2);
  const small = await choose([ann, ben]);
  await members(40);
  const large = await choose([ann, ben]);
  assert.deepEqual([small.answer.status, large.answer.status], [200, 200]);
  assert.deepEqual(large.answer.body.table.access, { read: "people", change: "managers", people: [ann, ben] });
  assert.deepEqual([small.memberships, small.users], [2, 0], "the two named people's memberships, and no one's profile");
  assert.deepEqual([large.statements, large.memberships, large.users], [small.statements, small.memberships, small.users]);
});

test("choosing who sees a table refuses someone not in the home, or an id that is no one's, and chooses nothing", async (context) => {
  const { knex, homeId, members, choose } = await payHome(context);
  const [ann] = await members(1);
  const [stranger] = await members(1, { outside: true });
  for (const people of [[ann, stranger], [ann, "not-an-id"]]) {
    const { answer } = await choose(people);
    assert.deepEqual(answer, { status: 400, body: UNKNOWN, location: null }, people.join(", "));
  }
  const [table] = await knex("app_tables").where({ workspace_id: homeId, key: "salaries" }).select("access");
  assert.equal(table.access, null, "the table is still everyone's");
});
