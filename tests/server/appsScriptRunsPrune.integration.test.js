import assert from "node:assert/strict";
import test from "node:test";
import { appsHome } from "../support/appsHome.mjs";
import { queriesDuring } from "../support/queryCount.mjs";

// The hourly prune keeps each script's newest 200 runs (scripts.js RUNS_KEPT) and deletes the older ones, in the same
// statements however many scripts have runs past their newest 200, reading at most 1000 of them a statement.

test("the hourly prune of scripts' old runs", async (context) => {
  const h = await appsHome(context, { slug: "apps-runs-prune" });
  const person = { type: "person", id: h.userId, name: "Pat" };
  await h.apps.apps.createApp(person, { name: "Runner" }, h.options);
  const appId = (await h.apps.apps.find("runner", h.options)).id;
  let made = 0;
  /** A script of the app with `runs` runs, oldest first, each `ms` its place (1 the oldest). */
  const script = async (runs) => {
    made += 1;
    const id = `s_prune${String(made).padStart(6, "0")}`;
    await h.knex("app_scripts").insert({
      id, workspace_id: h.workspaceId, app_id: appId, key: `script_${made}`, summary: `Script ${made}`,
      code: "async function main() { return {} }", created_by: person
    });
    const rows = Array.from({ length: runs }, (_, index) => ({ workspace_id: h.workspaceId, script_id: id, ok: true, ms: index + 1 }));
    for (let start = 0; start < rows.length; start += 1000) await h.knex("app_script_runs").insert(rows.slice(start, start + 1000));
    return id;
  };
  /** A script's runs kept: how many, and the oldest and newest of them (their `ms`). */
  const kept = async (id) => {
    const row = await h.knex("app_script_runs").where({ script_id: id }).count({ n: "*" }).min({ first: "ms" }).max({ last: "ms" }).first();
    return [Number(row.n), row.first, row.last];
  };

  await h.apps.scripts.prune(); // whatever else the database held
  const few = [await script(201), await script(3)];
  const sweptFew = await queriesDuring(h.knex, () => h.apps.scripts.prune());

  await context.test("each script keeps its newest 200 runs, and one with fewer keeps them all", async () => {
    assert.deepEqual([await kept(few[0]), await kept(few[1])], [[200, 2, 201], [3, 1, 3]], "the oldest run of 201 goes");
    const busy = await script(205);
    const quiet = await script(3);
    await h.apps.scripts.prune();
    assert.deepEqual([await kept(busy), await kept(quiet)], [[200, 6, 205], [3, 1, 3]], "the 5 oldest of 205 go");
  });

  await context.test("pruning 10 scripts' old runs takes the same statements as one's", async () => {
    const many = [];
    for (let index = 0; index < 10; index += 1) many.push(await script(205));
    const quiet = await script(3);
    const sweptMany = await queriesDuring(h.knex, () => h.apps.scripts.prune());
    assert.equal(sweptMany, sweptFew, `pruning 50 old runs of 10 scripts took ${sweptMany} statements, 1 run of 1 script took ${sweptFew}`);
    assert.deepEqual(await Promise.all([...many, quiet].map(kept)), [...Array(10).fill([200, 6, 205]), [3, 1, 3]]);
  });

  await context.test("the prune reads at most 1000 old runs a statement, and still deletes every one past the newest 200", async () => {
    const busy = await script(2700);
    // The rows each read of the runs past their newest answers (the read numbers each script's runs, newest first).
    const read = [];
    const answered = (response, query) => {
      if (/row_number\(\) over/u.test(String(query?.sql)) && /app_script_runs/u.test(String(query?.sql))) read.push(response.length);
    };
    h.knex.on("query-response", answered);
    try {
      await h.apps.scripts.prune();
    } finally {
      h.knex.removeListener("query-response", answered);
    }
    assert.deepEqual(read, [1000, 1000, 500], "2,500 old runs read 1000 at a time");
    assert.deepEqual(await kept(busy), [200, 2501, 2700]);
  });
});
