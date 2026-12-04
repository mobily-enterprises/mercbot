import assert from "node:assert/strict";
import test from "node:test";
import { appsHome } from "../support/appsHome.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";

// The layers' schedule (D-254) claims the next link whose turn has come, across every home, once a minute or more: at a
// realistic size (thousands of linked calendars and address books) it is found by ix_layer_links_due, never by reading
// the whole table.
test("the schedule's next due link is found by its index at thousands of links", async (context) => {
  const cleanup = cleanupStack(context);
  const home = await appsHome(cleanup, { slug: "layer-links-due" });
  const { knex } = home;
  cleanup.after(() => knex("layer_links").where({ workspace_id: home.workspaceId }).del());
  const rows = Array.from({ length: 5000 }, (_, index) => ({
    workspace_id: home.workspaceId,
    kind: index % 2 ? "calendars" : "address_books",
    record_id: `r${index}`,
    next_sync_at: knex.raw(`now() + make_interval(mins => ${(index % 300) - 5})`)
  }));
  for (let start = 0; start < rows.length; start += 500) await knex("layer_links").insert(rows.slice(start, start + 500));
  await knex.raw("analyze layer_links");
  const plan = (await knex.raw("explain select id from layer_links where next_sync_at <= now() order by next_sync_at limit 1 for update skip locked")).rows
    .map((row) => row["QUERY PLAN"]).join("\n");
  assert.match(plan, /ix_layer_links_due/u, plan);
});
