import assert from "node:assert/strict";
import test from "node:test";
import { appsHome } from "../support/appsHome.mjs";
import { queriesDuring } from "../support/queryCount.mjs";

// A record's history and the home's Activity come a page at a time, never a capped read shown as complete: a record
// changed 250 times shows its creation once its older pages are asked for, and the Activity filter's people are read
// only when the page asks for them, not on every page and filter change.

/** A home whose member is its owner, with Contacts, and its routes as the member calls them. */
async function home(context, slug) {
  const h = await appsHome(context, { slug });
  await h.knex("workspace_memberships").insert({ workspace_id: h.workspaceId, user_id: h.userId, role_sid: "owner", status: "active" });
  const person = { type: "person", id: h.userId, name: "Pat" };
  await h.apps.registry.createTable(person, { key: "contacts", fields: [{ key: "name", type: "text" }] }, h.options);
  const call = h.browser({ member: { userId: h.userId, workspace: h.workspace } });
  return { ...h, person, ctx: h.ctx(person), call };
}

test("a record changed 250 times shows its creation once its older changes are asked for, 50 at a time", async (context) => {
  const h = await home(context, "apps-history-pages");
  const ana = await h.apps.gate.create(h.ctx, "contacts", { name: "Ana 0" });
  await h.apps.gate.update(h.ctx, "contacts", ana.id, { name: "Ana 1" });
  // The other 249 changes' entries are the first's as the gate wrote it, each with its own names, written together: the
  // test reads the history's pages, not the update path (proved by the gate's own tests), which would take 249 writes.
  const first = await h.knex("audit_events").where({ workspace_id: h.workspaceId, record_id: String(ana.id), action: "update" }).first();
  const changed = JSON.stringify(first.changes);
  await h.knex.batchInsert("audit_events", Array.from({ length: 249 }, (_, index) => ({
    workspace_id: first.workspace_id, actor: first.actor, via: first.via, table_id: first.table_id, record_id: first.record_id, action: "update",
    changes: JSON.parse(changed.replace(/"Ana ([01])"/gu, (_, at) => `"Ana ${index + 1 + Number(at)}"`))
  })), 500);
  const pages = [];
  let before = null;
  do {
    const answer = await h.call("GET", `/api/w/${h.workspace.slug}/app-data/tables/contacts/records/${ana.id}/history${before ? `?before=${before}` : ""}`);
    assert.equal(answer.status, 200, JSON.stringify(answer.body));
    pages.push(answer.body);
    before = answer.body.more ? answer.body.events.at(-1).id : null;
  } while (before);
  assert.deepEqual(pages.map((page) => [page.events.length, page.more]), [[50, true], [50, true], [50, true], [50, true], [50, true], [1, false]]);
  const events = pages.flatMap((page) => page.events);
  assert.deepEqual([events[0].action, events.at(-1).action, events.at(-2).action], ["update", "create", "update"]);
  assert.equal(new Set(events.map((event) => event.id)).size, 251, "each change once");
});

test("the Activity's people are read only when the page asks for them", async (context) => {
  const h = await home(context, "apps-history-actors");
  await h.apps.gate.create(h.ctx, "contacts", { name: "Ana" });
  const activity = async (query) => {
    let answer = null;
    const sent = await queriesDuring(h.knex, async () => (answer = await h.call("GET", `/api/w/${h.workspace.slug}/app-activity${query}`)), { matching: /"audit_events"/u });
    assert.equal(answer.status, 200, JSON.stringify(answer.body));
    return { body: answer.body, sent };
  };
  const plain = await activity("");
  assert.equal(plain.body.actors, undefined);
  assert.equal(plain.body.events.length, 2, "the table made and the contact added");
  assert.equal(plain.sent, 1, "the page alone");
  const asked = await activity("?actors=1");
  assert.deepEqual(asked.body.actors.map((actor) => [actor.id, actor.type]), [[h.userId, "person"]]);
  assert.equal(asked.body.actorsMore, undefined, "everyone is listed");
});

test("the Activity's people list says when it holds only its first 1,000, never as if they were everyone", async (context) => {
  const h = await home(context, "apps-history-actors-more");
  // 1,001 bots that each changed something: one more than the list holds.
  await h.knex.batchInsert("audit_events", Array.from({ length: 1001 }, (_, index) => ({
    workspace_id: h.workspaceId, actor: { type: "bot", id: `b-${String(index).padStart(4, "0")}`, name: `Bot ${index}` },
    via: {}, table_id: "t-1", record_id: String(index), action: "update", changes: {}
  })), 500);
  const answer = await h.call("GET", `/api/w/${h.workspace.slug}/app-activity?actors=1`);
  assert.equal(answer.status, 200, JSON.stringify(answer.body));
  assert.deepEqual([answer.body.actors.length, answer.body.actorsMore], [1000, true]);
});
