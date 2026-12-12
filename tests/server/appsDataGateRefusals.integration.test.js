import assert from "node:assert/strict";
import test from "node:test";
import { appsHome } from "../support/appsHome.mjs";

// Refusals of the data gate (D-35) that read or change nothing: how often over fields it can't work it out by (D-164), a
// page after something that isn't a record, an upgrade's own step with no person behind it or on a draft's practice copy
// (D-169, D-145), and a call with no home.

/** A refusal as a person reads it: its status, code and words. */
const refusal = (statusCode, code, message) => (error) => {
  assert.deepEqual({ statusCode: error.statusCode, code: error.code, message: error.message }, { statusCode, code, message });
  return true;
};

/** A home with Shopping: an item, when it was bought, how many and a calculated twice of it; and two records. */
async function shoppingHome(context, slug) {
  const home = await appsHome(context, { slug });
  const person = { type: "person", id: home.userId, name: "Pat" };
  const fields = [{ key: "item", type: "text" }, { key: "bought_on", type: "date" }, { key: "qty", type: "number" }, { key: "shop", type: "text" }, { key: "twice", type: "number", formula: "=qty * 2.0" }];
  const shopping = await home.apps.registry.createTable(person, { key: "shopping", fields }, home.options);
  const id = (key) => shopping.fields.find((field) => field.key === key).id;
  const ctx = home.ctx(person);
  for (const [item, day] of [["milk", "2026-03-01"], ["milk", "2026-03-05"]]) {
    await home.apps.gate.create(ctx, "shopping", { [id("item")]: item, [id("bought_on")]: day, [id("qty")]: 2 });
  }
  return { home, person, ctx, id };
}

const EVERY_FIELDS = "How often is worked out by a stored field of Shopping, over a date field and a number field.";

test("how often, grouped by a calculated field, is refused", async (context) => {
  const { home, ctx, id } = await shoppingHome(context, "gate-every-group");
  await assert.rejects(home.apps.gate.every(ctx, "shopping", { groupBy: id("twice"), date: id("bought_on"), amount: id("qty") }), refusal(400, "apps_every_fields", EVERY_FIELDS));
});

test("how often, over a field that isn't a date, is refused", async (context) => {
  const { home, ctx, id } = await shoppingHome(context, "gate-every-date");
  await assert.rejects(home.apps.gate.every(ctx, "shopping", { groupBy: id("item"), date: id("shop"), amount: id("qty") }), refusal(400, "apps_every_fields", EVERY_FIELDS));
});

test("how often, by an amount that isn't a number, is refused", async (context) => {
  const { home, ctx, id } = await shoppingHome(context, "gate-every-amount");
  await assert.rejects(home.apps.gate.every(ctx, "shopping", { groupBy: id("item"), date: id("bought_on"), amount: id("shop") }), refusal(400, "apps_every_fields", EVERY_FIELDS));
});

test("a page of records after something that isn't a record id is refused", async (context) => {
  const { home } = await shoppingHome(context, "gate-after");
  const call = home.browser({ member: { userId: home.userId, workspace: home.workspace } });
  const answers = [];
  for (const after of ["abc", "-1", "1.5"]) {
    answers.push(await call("GET", `/api/w/${home.workspace.slug}/app-data/tables/shopping/records?size=50&after=${encodeURIComponent(after)}`));
  }
  assert.deepEqual(answers.map(({ status, body }) => [status, body.code, body.error]), Array(3).fill([400, "apps_page_after_invalid", "That isn't a record to read after."]));
});

test("an upgrade's own step with no person behind it is refused, and nothing changes", async (context) => {
  const { home, person } = await shoppingHome(context, "gate-own-nobody");
  const things = await home.apps.registry.createTable(person, { key: "things", fields: [{ key: "name", type: "text" }, { key: "whose", type: "person" }] }, home.options);
  const whose = things.fields.find((field) => field.key === "whose").id;
  const milk = await home.apps.gate.create(home.ctx(person), "things", { [things.fields[0].id]: "Milk" });
  const job = { options: home.job, actor: { type: "script", id: "1", name: "Tidy" }, via: { kind: "upgrade" }, person: null };
  await assert.rejects(home.apps.gate.upgrade(job, [{ own: { table: "things" } }]), (error) => {
    const why = "Only someone of this home makes Things each person's own.";
    assert.deepEqual({ statusCode: error.statusCode, code: error.code, message: error.message, why: error.params.why }, {
      statusCode: 403,
      code: "apps_upgrade_step_failed",
      message: `Step 1 (make Things each person's own) failed: ${why}`,
      why
    });
    return true;
  });
  assert.equal((await home.apps.gate.get(home.ctx(person), "things", milk.id))[whose], null);
  const after = (await home.apps.registry.loadTables(home.options)).find((table) => table.key === "things");
  assert.equal(after.fields.find((field) => field.id === whose).options.owner, undefined, "the table is still everyone's");
});

test("an upgrade on a draft's practice copy is refused", async (context) => {
  const { home, ctx, id } = await shoppingHome(context, "gate-upgrade-practice");
  const practice = { changes: [], simulated: [] };
  await assert.rejects(
    home.apps.gate.upgrade({ ...ctx, practice }, [{ fill: { table: "shopping", field: "shop", value: "Corner shop" } }]),
    refusal(409, "apps_upgrade_practice", "An upgrade moves the home's own records, never a draft's practice copy.")
  );
  const { records } = await home.apps.gate.read(ctx, "shopping", { page: { size: 10 } });
  assert.deepEqual(records.map((record) => record[id("shop")]), [null, null]);
  assert.deepEqual(practice, { changes: [], simulated: [] });
});

test("a read with no home is refused", async (context) => {
  const { home } = await shoppingHome(context, "gate-no-home");
  const nowhere = { options: { context: home.systemContext }, actor: { type: "system", id: null, name: "Tests" }, via: { kind: "data" } };
  await assert.rejects(home.apps.gate.read(nowhere, "shopping", {}), refusal(403, "apps_home_required", "This needs a home you belong to."));
});
