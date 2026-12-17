import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test from "node:test";
import migration from "../../migrations/20270204120000_multiple_selects_keep_lists.cjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";

// Every app's versions (live, draft and older, a practice copy's included, all rows of app_versions) rewritten for a
// multiple select that keeps a list (D-283, amended 2026-12-16), in a schema of its own inside a transaction rolled
// back after: an app saved before, whose filter splits the select's text at commas, comes out reading a list with `in`;
// a split of an unrelated text value and an app with no multiple select are left as they were; running it twice changes
// nothing more.

const OLD_WHERE = '=state.owners == "" || owner in state.owners.split(",")';
const NOTE_SPLIT = '=size(state.notes.split(",")) > 1 ? "Several notes" : "One note"';
const ticked = (where) => ({
  home: "pets",
  screens: {
    pets: {
      state: { owners: { type: "string", default: "" }, notes: { type: "string", default: "" } },
      data: { owners: { from: "pets", groupBy: "owner" }, pets: { from: "pets", where } },
      content: [
        { type: "select", label: "Owners", bind: "state.owners", rows: "=data.owners", option: "=row.key", value: "=row.key", multiple: true },
        { type: "list", rows: "=data.pets", title: "=row.name" },
        { type: "text", value: NOTE_SPLIT }
      ]
    }
  }
});
const PLAIN = { home: "notes", screens: { notes: { state: { tags: { type: "string", default: "" } }, content: [{ type: "text", value: '=state.tags.split(",")[0]' }] } } };

/** Runs `work` on a schema of the test's own holding app_versions, rolled back after. */
async function beforeTheRewrite(context, work) {
  const knex = await connectTestDatabase();
  context.after(() => knex.destroy());
  const schema = `select_lists_${randomBytes(4).toString("hex")}`;
  const trx = await knex.transaction();
  try {
    await trx.raw(`CREATE SCHEMA ${schema}`);
    await trx.raw(`SET LOCAL search_path TO ${schema}`);
    await trx.raw("CREATE TABLE app_versions (id bigint PRIMARY KEY, definition jsonb NOT NULL)");
    await trx("app_versions").insert([
      { id: 1, definition: JSON.stringify(ticked(OLD_WHERE)) },
      { id: 2, definition: JSON.stringify(PLAIN) },
      { id: 3, definition: JSON.stringify(ticked(OLD_WHERE)) }
    ]);
    await work(trx);
  } finally {
    await trx.rollback();
  }
}

const definitions = async (trx) => (await trx("app_versions").select("id", "definition").orderBy("id")).map((row) => row.definition);

test("an app saved before reads its multiple select's list with in, in every version", async (t) => {
  await beforeTheRewrite(t, async (trx) => {
    await migration.up(trx);
    const [first, , third] = await definitions(trx);
    for (const definition of [first, third]) {
      assert.deepEqual(definition.screens.pets.state.owners, { type: "list", default: [] });
      assert.equal(definition.screens.pets.data.pets.where, "=size(state.owners) == 0 || owner in state.owners");
    }
  });
});

test("a split of another screen value, and an app with no multiple select, are left as they were", async (t) => {
  await beforeTheRewrite(t, async (trx) => {
    await migration.up(trx);
    const [first, second] = await definitions(trx);
    assert.deepEqual(first.screens.pets.state.notes, { type: "string", default: "" });
    assert.equal(first.screens.pets.content[2].value, NOTE_SPLIT);
    assert.deepEqual(second, PLAIN);
  });
});

test("running it twice changes nothing more", async (t) => {
  await beforeTheRewrite(t, async (trx) => {
    await migration.up(trx);
    const once = await definitions(trx);
    await migration.up(trx);
    assert.deepEqual(await definitions(trx), once);
  });
});
