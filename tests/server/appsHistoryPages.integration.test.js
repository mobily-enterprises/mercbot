import assert from "node:assert/strict";
import test from "node:test";
import { appsHome } from "../support/appsHome.mjs";
import { queriesDuring } from "../support/queryCount.mjs";

// A record's history and the home's Activity come a page at a time, never a capped read shown as complete: a record
// changed 250 times shows its creation once its older pages are asked for, and the Activity filter's people are read
// only when the page asks for them, not on every page and filter change.
assert.ok(process.env.TEST_DB_NAME?.trim(), "TEST_DB_NAME must identify a disposable test database.");
assert.equal(process.env.DB_NAME, process.env.TEST_DB_NAME, "DB_NAME must match the dedicated TEST_DB_NAME.");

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
  for (let index = 1; index <= 250; index += 1) await h.apps.gate.update(h.ctx, "contacts", ana.id, { name: `Ana ${index}` });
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
});
