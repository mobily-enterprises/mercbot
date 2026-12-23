import assert from "node:assert/strict";
import test from "node:test";
import { appsHome } from "../support/appsHome.mjs";
import { queriesDuring } from "../support/queryCount.mjs";

// A record's history and the home's Activity come a page at a time, never a capped read shown as complete: a record
// changed 250 times shows its creation once its older pages are asked for, and the Activity filter's people are read
// only when the page asks for them, not on every page and filter change. A script's change names the person it ran for
// and its app, never the script.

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

test("a script's change in a record's history names the person it ran for and its app", async (context) => {
  const h = await home(context, "apps-history-script");
  const app = await h.apps.apps.createApp(h.person, { name: "Shopping" }, h.options);
  // The script's run as scripts.js makes it: a button the member pressed.
  const run = { options: h.options, actor: { type: "script", id: "s1", name: "addItem" }, via: { kind: "script", appId: app.id, script: "addItem" } };
  const ana = await h.apps.gate.create(run, "contacts", { name: "Ana" });
  const answer = await h.call("GET", `/api/w/${h.workspace.slug}/app-data/tables/contacts/records/${ana.id}/history`);
  assert.equal(answer.status, 200, JSON.stringify(answer.body));
  const user = await h.knex("users").where({ id: h.userId }).first("display_name", "username");
  assert.deepEqual(answer.body.events.map((event) => [event.via.personName, event.via.appName]), [[user.display_name || user.username, "Shopping"]]);
});

test("naming the people and apps of scripts' changes takes the same statements for a page of 5 as for a full page", async (context) => {
  const h = await home(context, "apps-history-script-reads");
  const contact = await h.apps.gate.create(h.ctx, "contacts", { name: "Ana" });
  const made = await h.knex("audit_events").where({ workspace_id: h.workspaceId, record_id: String(contact.id) }).first("table_id");
  // `count` changes to one record, each by a script of its own app, run for the member.
  const changes = (recordId, count) => h.knex.batchInsert("audit_events", Array.from({ length: count }, (_, index) => ({
    workspace_id: h.workspaceId, actor: { type: "script", id: `s-${index}`, name: "addItem" },
    via: { kind: "script", appId: `app-${index}`, script: "addItem", person: String(h.userId) },
    table_id: made.table_id, record_id: recordId, action: "update", changes: {}
  })), 500);
  const statements = async (path) => {
    let answer = null;
    const sent = await queriesDuring(h.knex, async () => (answer = await h.call("GET", `/api/w/${h.workspace.slug}${path}`)));
    assert.equal(answer.status, 200, JSON.stringify(answer.body));
    return [answer.body.events.length, sent];
  };
  await changes("few", 5);
  await changes("many", 100);
  const history = (recordId) => statements(`/app-data/tables/contacts/records/${recordId}/history`);
  const [few, full] = [await history("few"), await history("many")];
  assert.deepEqual([few[0], full[0], full[1]], [5, 50, few[1]], "a record's history");
  // The Activity's first page is the newest 50 of the home's changes: 5 more first, then 50 of the many.
  await h.knex("audit_events").where({ workspace_id: h.workspaceId }).where((rest) => rest.whereNot({ record_id: "few" }).orWhereNull("record_id")).delete();
  const before = await statements("/app-activity");
  await changes("many", 100);
  const after = await statements("/app-activity");
  assert.deepEqual([before[0], after[0], after[1]], [5, 50, before[1]], "the Activity");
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

test("the Activity says whether older changes follow a page, so exactly 50 changes offer no more", async (context) => {
  const h = await home(context, "apps-activity-more");
  await h.knex("audit_events").where({ workspace_id: h.workspaceId }).delete();
  const changes = (from, count) => h.knex.batchInsert("audit_events", Array.from({ length: count }, (_, index) => ({
    workspace_id: h.workspaceId, actor: { type: "bot", id: "b-1", name: "Bot" }, via: {}, table_id: "t-1", record_id: String(from + index), action: "update", changes: {}
  })), 500);
  const page = async () => {
    const answer = await h.call("GET", `/api/w/${h.workspace.slug}/app-activity`);
    assert.equal(answer.status, 200, JSON.stringify(answer.body));
    return [answer.body.events.length, answer.body.more];
  };
  await changes(0, 50);
  const fifty = await page();
  await changes(50, 1);
  assert.deepEqual([fifty, await page()], [[50, false], [50, true]]);
});
