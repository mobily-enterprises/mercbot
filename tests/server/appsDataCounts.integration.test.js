import assert from "node:assert/strict";
import test from "node:test";
import { appsHome, appsParts } from "../support/appsHome.mjs";
import { queriesDuring } from "../support/queryCount.mjs";
import { newId } from "../../packages/apps/src/server/registry.js";

// The data gate's lists and imports and an app's publishing cost what their rows cost, never a statement per record or
// script: each is counted at a few rows and at as many as a home really holds, and the counts are the same.
assert.ok(process.env.TEST_DB_NAME?.trim(), "TEST_DB_NAME must identify a disposable test database.");
assert.equal(process.env.DB_NAME, process.env.TEST_DB_NAME, "DB_NAME must match the dedicated TEST_DB_NAME.");

/**
 * A home whose member is in it (person fields), with the apps' parts on its handles and a registry that never refreshes
 * its cached tables (only the work's own statements are counted): Contacts, and Deals linking to them with an owner.
 */
async function home(context, slug) {
  const started = await appsHome(context, { slug });
  await started.knex("workspace_memberships").insert({ workspace_id: started.workspaceId, user_id: started.userId, role_sid: "owner", status: "active" });
  const parts = appsParts(started, { trustMs: Infinity });
  const person = { type: "person", id: started.userId, name: "Pat" };
  await parts.registry.createTable(person, { key: "contacts", fields: [{ key: "name", type: "text", required: true }] }, started.options);
  const deals = await parts.registry.createTable(person, {
    key: "deals",
    fields: [
      { key: "title", type: "text", required: true },
      { key: "amount", type: "money" },
      { key: "contact", type: "link", target: "contacts" },
      { key: "owner", type: "person" }
    ]
  }, started.options);
  const field = (key) => deals.fields.find((entry) => entry.key === key).id;
  const ctx = started.ctx(person, { kind: "import", file: "deals.csv" });
  for (const name of ["Ana", "Ben"]) await parts.gate.create(ctx, "contacts", { name });
  /** `count` sheet rows from `from` on: each a deal linked to a contact by name and owned by Pat (by id). */
  const sheet = (from, count) => Array.from({ length: count }, (_, index) => ({
    [field("title")]: `Deal ${String(from + index).padStart(4, "0")}`,
    [field("amount")]: "12.50",
    [field("contact")]: (from + index) % 2 ? "Ana" : "Ben",
    [field("owner")]: started.userId
  }));
  return { ...started, ...parts, person, ctx, field, sheet };
}

test("importing 10 rows and 500 sends the same statements, each record linked, owned and audited", async (context) => {
  const h = await home(context, "apps-counts-import");
  const imported = async (from, count) => {
    let result = null;
    const sent = await queriesDuring(h.knex, async () => {
      result = await h.gate.importRecords({ ...h.ctx }, "deals", h.sheet(from, count));
    });
    assert.deepEqual(result, { imported: count, errors: [] });
    return sent;
  };
  await h.registry.loadTables(h.options); // the home's tables, cached since
  // Each import its own call, as each request's is: nothing it reads is kept from the one before.
  const checkFew = await queriesDuring(h.knex, () => h.gate.importRecords({ ...h.ctx }, "deals", h.sheet(0, 10), { dryRun: true }));
  const checkMany = await queriesDuring(h.knex, () => h.gate.importRecords({ ...h.ctx }, "deals", h.sheet(0, 500), { dryRun: true }));
  assert.equal(checkMany, checkFew, `a 500-row check took ${checkMany} statements, a 10-row one ${checkFew}`);
  const few = await imported(0, 10);
  const many = await imported(10, 500);
  assert.equal(many, few, `500 rows took ${many} statements, 10 took ${few}`);

  const { records } = await h.gate.read(h.ctx, "deals", { sort: [{ field: h.field("title"), desc: true }], page: { size: 1 } });
  assert.deepEqual(
    [records[0][h.field("title")], records[0][h.field("amount")], records[0][h.field("contact")].label, records[0][h.field("owner")].id],
    ["Deal 0509", 1250, "Ana", h.userId]
  );
  const audits = await h.knex("audit_events").where({ workspace_id: h.workspaceId, action: "create" }).whereNotNull("record_id").count({ n: "*" });
  assert.equal(Number(audits[0].n), 2 + 510, "each contact and deal its own entry");
});

test("the Data tab's page of 50 records reads the same statements in a table of 20 as of 1,000, links and people named", async (context) => {
  const h = await home(context, "apps-counts-page");
  await h.gate.importRecords(h.ctx, "deals", h.sheet(0, 20));
  const page = async () => {
    let answer = null;
    const sent = await queriesDuring(h.knex, async () => {
      answer = await h.gate.read(h.ctx, "deals", { sort: [{ field: h.field("title") }], page: { size: 50, number: 1 } });
    });
    return { sent, answer };
  };
  const few = await page();
  assert.deepEqual([few.answer.records.length, few.answer.total], [20, 20]);
  for (let from = 20; from < 1000; from += 490) await h.gate.importRecords(h.ctx, "deals", h.sheet(from, 490));
  const many = await page();
  assert.deepEqual([many.answer.records.length, many.answer.total], [50, 1000]);
  assert.deepEqual(
    [many.answer.records[49][h.field("title")], many.answer.records[49][h.field("contact")].label, many.answer.records[49][h.field("owner")].id],
    ["Deal 0049", "Ana", h.userId]
  );
  assert.equal(many.sent, few.sent, `a page of 1,000 records took ${many.sent} statements, of 20 ${few.sent}`);
});

test("publishing a draft with 2 changed scripts and with 20 sends the same statements, each script made live", async (context) => {
  const h = await home(context, "apps-counts-publish");
  const publishWith = async (name, count) => {
    const app = await h.apps.createApp(h.person, { name }, h.options);
    const screen = { data: { all: { from: "deals" } }, content: [{ type: "table", rows: "=data.all", columns: [{ label: "Title", value: "=row.title" }], empty: "Nothing here yet." }] };
    assert.deepEqual((await h.apps.saveDraft(h.person, app.slug, { home: "main", screens: { main: screen } }, "", h.options)).errors, []);
    // Each script's draft row, as saving it leaves it: half of them new, half changing a live one.
    const live = Array.from({ length: count / 2 }, (_, index) => ({ key: `s${String(index).padStart(3, "0")}`, draft: false, version: 1 }));
    const drafts = Array.from({ length: count }, (_, index) => ({ key: `s${String(index).padStart(3, "0")}`, draft: true, version: 2 }));
    await h.knex("app_scripts").insert([...live, ...drafts].map((row) => ({
      ...row, id: newId("s"), workspace_id: h.workspaceId, app_id: app.id, summary: `Script ${row.key}`, kind: "action",
      code: "async function main() { return 1 }", created_by: JSON.stringify({ type: "person", id: h.userId })
    })));
    let published = null;
    const sent = await queriesDuring(h.knex, async () => {
      published = await h.apps.publish(h.person, app.slug, {}, h.options);
    });
    assert.equal(published.number, 1);
    const rows = await h.knex("app_scripts").where({ app_id: app.id }).orderBy("key").select("key", "draft", "version");
    assert.deepEqual(rows, drafts.map(({ key }) => ({ key, draft: false, version: 2 })));
    return sent;
  };
  const few = await publishWith("Few", 2);
  const many = await publishWith("Many", 20);
  assert.equal(many, few, `publishing 20 scripts took ${many} statements, 2 took ${few}`);
});
