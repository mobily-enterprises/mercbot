import assert from "node:assert/strict";
import test from "node:test";
import { appsHome, appsParts, botDirectoryOf } from "../support/appsHome.mjs";
import { membersOn } from "../support/appsFeatures.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { rowsDuring } from "../support/queryCount.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";
import { createHomeZone } from "../../packages/apps/src/server/homeZone.js";
import { createScriptAi } from "../../packages/apps/src/server/scriptAi.js";
import { createGroupedQuery } from "../../packages/apps/src/server/scriptTools.js";

// The apps' reads that need a few of a row's fields name them where JSKIT reads them, in the query (its first argument),
// so the database answers those alone: never an app's theme, a script's code, AI work's prompt or what else the home's
// settings hold. Each read here finds a marker in a column it doesn't need, and the rows the database answered hold none.

const UNNEEDED = "only-a-read-that-needs-it-reads-this";
const UNNEEDED_AT = "2001-02-03T04:05:06.789Z";

/** The answered rows holding the marker of a column the read doesn't need. */
const unneeded = (rows) => rows.filter((row) => row.includes(UNNEEDED) || row.includes(UNNEEDED_AT));

/** A home of its own with apps rows as given (each with a theme holding the marker), and Pat as its member. */
async function homeWith(context, apps, { records } = {}) {
  const knex = await connectTestDatabase();
  const cleanup = cleanupStack(context);
  cleanup.after(() => knex.destroy());
  const home = await appsHome(cleanup, { slug: "apps-named-fields", knex, ...(records ? { records: records(knex) } : {}) });
  const stamp = Math.random().toString(36).slice(2, 8);
  const rows = apps.map((app, index) => ({ id: `nf${stamp}${index}`, workspace_id: home.workspaceId, theme: { seed: UNNEEDED }, ...app }));
  if (rows.length) await knex("apps").insert(rows);
  const actor = { type: "person", id: home.userId, name: "Pat" };
  return { knex, home, ids: rows.map((row) => row.id), actor };
}

test("an app found by id is read for its id, name, slug, kind and versions alone", async (context) => {
  const { knex, home, ids: [id] } = await homeWith(context, [{ slug: "ledger", name: "Ledger" }]);
  const { answer, rows } = await rowsDuring(knex, () => home.apps.apps.findApp(id, home.options));
  assert.deepEqual(answer, { id, name: "Ledger", slug: "ledger", kind: "app", liveVersionId: null, liveVersion: null, draftVersionId: null });
  assert.deepEqual(unneeded(rows), [], "an app's other columns were read");
});

test("an app found by id with a live version and a draft is read for the live one's number alone", async (context) => {
  const { knex, home, ids: [id] } = await homeWith(context, [{ slug: "ledger", name: "Ledger" }]);
  const version = (number, publishedAt) => ({ app_id: id, workspace_id: home.workspaceId, number, definition: { note: UNNEEDED }, published_at: publishedAt });
  const [live, draft] = await knex("app_versions").insert([version(2, new Date()), version(null, null)]).returning("id");
  await knex("apps").where({ id }).update({ live_version_id: live.id, draft_version_id: draft.id });
  const { answer, rows } = await rowsDuring(knex, () => home.apps.apps.findApp(id, home.options));
  assert.deepEqual(answer, { id, name: "Ledger", slug: "ledger", kind: "app", liveVersionId: String(live.id), liveVersion: 2, draftVersionId: String(draft.id) });
  assert.deepEqual(unneeded(rows), [], "a version's definition was read");
});

test("views searched by name are read for their slug and name alone", async (context) => {
  const { knex, home } = await homeWith(context, [{ slug: "big-deals", name: "Big deals", kind: "view" }, { slug: "deals-won", name: "Deals won", kind: "view" }, { slug: "people", name: "People", kind: "view" }]);
  const { answer, rows } = await rowsDuring(knex, () => home.apps.apps.searchViews("deals", home.options));
  assert.deepEqual(answer, [{ slug: "big-deals", name: "Big deals" }, { slug: "deals-won", name: "Deals won" }]);
  assert.deepEqual(unneeded(rows), [], "a view's other columns were read");
});

test("an app brought back reads only the names of the home's apps to find it a free one", async (context) => {
  const chats = (knex) => ({ ...botDirectoryOf(knex), chats: { ...membersOn(knex), bringBackAppChats: async () => {} } });
  const { knex, home, actor } = await homeWith(context, [
    { slug: "notes", name: "Notes", theme: null, retired_at: new Date() },
    { slug: "notes-2", name: "Notes" }
  ], { records: chats });
  const { answer, rows } = await rowsDuring(knex, () => home.apps.appRemoval.bringBack({ actor, canManage: true }, "notes", home.options));
  assert.deepEqual(answer, { app: "notes", title: "Notes (2)", renamed: true });
  assert.deepEqual(unneeded(rows), [], "a live app's other columns were read");
});

test("a view brought back reads only the names of the home's apps to find it a free one", async (context) => {
  const { knex, home, actor } = await homeWith(context, [
    { slug: "deals", name: "Deals", kind: "view", theme: null, retired_at: new Date() },
    { slug: "deals-2", name: "Deals" }
  ]);
  const { answer, rows } = await rowsDuring(knex, () => home.apps.views.bringBack({ actor, canManage: true }, "deals", home.options));
  assert.deepEqual(answer, { view: "deals", title: "Deals (2)", renamed: true });
  assert.deepEqual(unneeded(rows), [], "a live app's other columns were read");
});

test("an app's AI work for its Logic tab is read without its prompt", async (context) => {
  const { knex, home, ids: [appId] } = await homeWith(context, [{ slug: "ledger", name: "Ledger" }]);
  const [bot] = await knex("bots").insert({ workspace_id: home.workspaceId, made_by: home.userId, name: "Otto", color: "#1E86FC" }).returning("id");
  const [job] = await knex("app_jobs").insert({
    workspace_id: home.workspaceId, app_id: appId, bot_id: bot.id, kind: "ai_batch", title: "Tidy the notes", prompt: UNNEEDED, status: "queued",
    steps: JSON.stringify([{ done: true }, { done: false }])
  }).returning(["id", "created_at"]);
  const scriptAi = createScriptAi({ resources: home.handles, systemContext: () => home.systemContext, registry: null, directory: null });
  const { answer, rows } = await rowsDuring(knex, () => scriptAi.listFor(appId, home.options));
  assert.deepEqual(answer, [{
    id: String(job.id), kind: "ai_batch", title: "Tidy the notes", status: "queued", done: 1, total: 2, error: null,
    createdAt: new Date(job.created_at).toISOString(), finishedAt: null
  }]);
  assert.deepEqual(unneeded(rows), [], "AI work's prompt was read");
});

test("the home's time zone is read without the rest of its apps' settings", async (context) => {
  const { knex, home } = await homeWith(context, []);
  await knex("app_settings").insert({ workspace_id: home.workspaceId, time_zone: "Europe/Rome", starter_apps_at: UNNEEDED_AT }).onConflict("workspace_id").merge();
  const { answer, rows } = await rowsDuring(knex, () => createHomeZone({ resources: home.handles }).zoneOf(home.options));
  assert.equal(answer, "Europe/Rome");
  assert.deepEqual(unneeded(rows), [], "the home's other apps' settings were read");
});

test("records.query reads the tables an app uses without reading its theme or its scripts' code", async (context) => {
  // The app's tables come from its versions' definitions (apps.tablesUsed): the app itself is read for its names alone.
  const { knex, home, ids: [appId], actor } = await homeWith(context, [{ slug: "ledger", name: "Ledger" }]);
  await knex("app_scripts").insert({
    id: `${appId}s`, workspace_id: home.workspaceId, app_id: appId, key: "on_save", kind: "rule", summary: "Checks a save",
    code: `async function main() { return "${UNNEEDED}" }`, settings: { table: "t_used" }, created_by: actor
  });
  const { resources, registry, gate, apps } = appsParts(home);
  const tables = { used: { id: "t_used", label: "Used", fields: [] }, other: { id: "t_other", label: "Other", fields: [] } };
  const query = createGroupedQuery({ apps, appScripts: resources.appScripts, registry, gate })(home.ctx(actor), { appId }, async (from) => tables[from]);
  const { answer, rows } = await rowsDuring(knex, () => query({ from: "other" }).catch((error) => error.message));
  assert.equal(answer, "records.query reads only the tables this app uses, and Other isn't one of them.");
  assert.deepEqual(unneeded(rows), [], "an app's theme or a script's code was read");
  // The script's own table is one the app uses: the query goes on, to its own checks.
  await assert.rejects(query({ from: "used" }), { message: "records.query needs every: { date, amount? }, how often each group runs out; records.totals counts and adds up." });
});
