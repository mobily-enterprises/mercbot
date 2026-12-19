import assert from "node:assert/strict";
import test from "node:test";
import { appsHome } from "../support/appsHome.mjs";
import { queriesDuring } from "../support/queryCount.mjs";

// Who added a home's records, as a bot's card of many records names them (gate.makers, D-311): the person who made
// each, or the person a bot or script made it for, read from its creation in the home's trail, in the same statements
// for 50 records as for one.

/** A home whose owner is its member, Pat, and whose other member is Julian, another person of the test database, with Shopping. */
async function home(context, slug) {
  const h = await appsHome(context, { slug });
  const julian = String((await h.knex("users").whereNot({ id: h.userId }).orderBy("id").first("id"))?.id ?? "");
  assert.ok(julian, "the test database needs a second user row");
  await h.knex("workspace_memberships").insert([
    { workspace_id: h.workspaceId, user_id: h.userId, role_sid: "owner", status: "active" },
    { workspace_id: h.workspaceId, user_id: julian, role_sid: "member", status: "active" }
  ]);
  const pat = { type: "person", id: h.userId, name: "Pat" };
  await h.apps.registry.createTable(pat, { key: "shopping", fields: [{ key: "item", type: "text" }] }, h.options);
  return { ...h, pat, julian };
}

const nameOf = async (h, id) => {
  const user = await h.knex("users").where({ id }).first("display_name", "email");
  return user.display_name || user.email;
};

test("who added each record is the person who made it, or the one a bot made it for, and none for a bot's own", async (context) => {
  const h = await home(context, "apps-record-makers");
  // A bot working for Julian (his call), and one a home's job runs for nobody.
  const forJulian = { options: h.memberOptions(h.julian, h.workspace), actor: { type: "bot", id: "3", name: "Ada" }, via: { kind: "chat", botId: "3" } };
  const forNobody = { options: h.job, actor: { type: "bot", id: "3", name: "Ada" }, via: { kind: "watch", botId: "3" } };
  const milk = await h.apps.gate.create(h.ctx(h.pat), "shopping", { item: "Milk" });
  const eggs = await h.apps.gate.create(forJulian, "shopping", { item: "Eggs" });
  const tea = await h.apps.gate.create(forNobody, "shopping", { item: "Tea" });
  await h.apps.gate.update(forJulian, "shopping", milk.id, { item: "Oat milk" });
  const makers = await h.apps.gate.makers(h.ctx(h.pat), "shopping", [milk.id, eggs.id, tea.id]);
  assert.deepEqual(Object.fromEntries(makers), {
    [milk.id]: { id: h.userId, name: await nameOf(h, h.userId) },
    [eggs.id]: { id: h.julian, name: await nameOf(h, h.julian) }
  });
});

test("reading who added 50 records takes the statements reading who added one does", async (context) => {
  const h = await home(context, "apps-record-makers-reads");
  const made = await h.apps.gate.createMany(h.ctx(h.pat), "shopping", Array.from({ length: 50 }, (_, index) => ({ item: `Item ${index}` })));
  const statements = (records) => queriesDuring(h.knex, () => h.apps.gate.makers(h.ctx(h.pat), "shopping", records.map((record) => record.id)));
  const one = await statements(made.slice(0, 1));
  assert.equal(await statements(made), one);
});
