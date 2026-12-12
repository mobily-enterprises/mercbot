import assert from "node:assert/strict";
import test from "node:test";
import { appsHome } from "../support/appsHome.mjs";

// A calendar or a timeline asks for at most 4 windows of days (runtime.js WINDOWS_MAX) on one query: one asking for more
// reads the query as if it asked for none.

test("a calendar asking for more than 4 windows of days reads its query as if it asked for none", async (context) => {
  const h = await appsHome(context, { slug: "apps-list-windows" });
  await h.knex("workspace_memberships").insert({ workspace_id: h.workspaceId, user_id: h.userId, role_sid: "owner", status: "active" });
  const person = { type: "person", id: h.userId, name: "Pat" };
  const { registry, gate, apps, runtime } = h.apps;
  await registry.createTable(person, { key: "deals", fields: [{ key: "title", type: "text", required: true }, { key: "due", type: "date" }] }, h.options);
  // Two deals in March, which the windows show, and one in January, which they don't.
  for (const [title, due] of [["Deal A", "2026-03-02"], ["Deal B", "2026-03-20"], ["Deal C", "2026-01-15"]]) {
    await gate.create(h.ctx(person), "deals", { title, due });
  }
  await apps.createApp(person, { name: "Calendar" }, h.options);
  const content = [{ type: "table", rows: "=data.all", columns: [{ label: "Title", value: "=row.title" }], empty: "No deals yet: add one." }];
  assert.deepEqual((await apps.saveDraft(person, "calendar", { home: "main", screens: { main: { data: { all: { from: "deals", sort: "title" } }, content } } }, "v1", h.options)).errors, []);
  await apps.publish(person, "calendar", {}, h.options);
  const ask = async (windows) => {
    const answer = await runtime.query(h.ctx(person), { slug: "calendar", version: "live", screen: "main", query: "all", windows });
    return [answer.records.map((record) => record.title), answer.total];
  };
  // March's weeks, one window each.
  const weeks = [["2026-03-01", "2026-03-07"], ["2026-03-08", "2026-03-14"], ["2026-03-15", "2026-03-21"], ["2026-03-22", "2026-03-28"], ["2026-03-29", "2026-04-04"]]
    .map(([from, to]) => ({ date: "due", from, to }));

  assert.deepEqual(await ask(weeks.slice(0, 4)), [["Deal A", "Deal B"], 2], "4 windows read their days");
  assert.deepEqual(await ask(weeks), [["Deal A", "Deal B", "Deal C"], 3], "5 windows read the query as without any");
});
