import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test, { after } from "node:test";
import { connectTestDatabase } from "../support/testDatabase.mjs";

// A home's scripts are read by its home alone (the Scripts tab, D-202: scripts.js overview) and found by it when the
// home is deleted (app_scripts' workspace_id foreign key cascades): both by an index, at a realistic size, never by
// reading every home's scripts.

const knex = await connectTestDatabase();
after(() => knex.destroy());

const plan = async (trx, sql, bindings) => (await trx.raw(`EXPLAIN ${sql}`, bindings)).rows.map((row) => row["QUERY PLAN"]).join("\n");

test("a home's scripts are found by its home through an index, among 200 homes' 5,000 scripts", async () => {
  const trx = await knex.transaction();
  try {
    const [anna] = (await trx("users").orderBy("id").limit(1).pluck("id")).map(String);
    const tag = randomBytes(4).toString("hex");
    const homes = await trx("workspaces")
      .insert(Array.from({ length: 200 }, (_, index) => ({ slug: `scripts-${tag}-${index}`, name: `Home ${index}`, owner_user_id: anna, is_personal: false })))
      .returning("id");
    const apps = homes.map((home, index) => ({ id: `ix${tag}${String(index).padStart(6, "0")}`, workspace_id: home.id, slug: "sales", name: "Sales" }));
    await trx("apps").insert(apps);
    // 25 scripts in each home's app.
    await trx("app_scripts").insert(apps.flatMap((app) => Array.from({ length: 25 }, (_, index) => ({
      id: `${app.id.slice(0, 18)}s${String(index).padStart(5, "0")}`,
      workspace_id: app.workspace_id,
      app_id: app.id,
      key: `script_${index}`,
      summary: "A script",
      code: "async function main() { return {} }",
      created_by: JSON.stringify({ kind: "person" })
    }))));
    await trx.raw("ANALYZE app_scripts");

    const home = homes[100].id;
    const listed = await plan(trx, "SELECT id FROM app_scripts WHERE workspace_id = ? AND draft = false", [home]);
    assert.doesNotMatch(listed, /Seq Scan on app_scripts/u, listed);
    assert.match(listed, /ix_app_scripts_home/u, listed);
  } finally {
    await trx.rollback();
  }
});
