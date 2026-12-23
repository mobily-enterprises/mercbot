import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import { appsHome, botDirectoryOf } from "../support/appsHome.mjs";
import { membersOn, startApps } from "../support/appsFeatures.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";

// Removing an app (D-149, the owner, 28 Nov): owners and admins remove one after a confirmation; it leaves Apps, the
// sidebar and pins, its jobs and rules stop, its queued AI work is dropped, its public address answers unavailable and
// its chats are put away; its tables and records stay. It comes back exactly as it was from the Removed list, its jobs
// running again from then on, not catching up. The bots' chats are a stand-in here, kept to be read (the bots' own
// putting away and bringing back is proved in appBotChats.integration.test.js). The apps features start once for the
// file; each test makes its own home (setup).

// What the apps asked of the bots' chats in the test running now (setup empties it).
const chats = [];
let shared = null;
before(async () => {
  const knex = await connectTestDatabase();
  const records = {
    ...botDirectoryOf(knex),
    chats: {
      ...membersOn(knex),
      putAwayAppChats: async (input) => chats.push(["put away", input]),
      bringBackAppChats: async (input) => chats.push(["brought back", input])
    }
  };
  shared = { knex, started: await startApps({ knex, records }) };
});
after(async () => {
  await shared.started.stop();
  await shared.knex.destroy();
});

const NIGHTLY = {
  key: "nightly", kind: "job", summary: "Counts the notes", settings: { every: "day", at: "02:00", timeZone: "UTC" },
  code: `async function main() { const all = await records.list("notes"); return all.length }`,
  tests: [{ name: "counts", input: {}, records: { notes: [{ text: "A" }] }, expect: 1 }]
};
const NO_GOLD = {
  key: "no_gold", kind: "rule", summary: "No gold", settings: { table: "notes", on: ["create"] },
  code: `async function main(input) { return input.record.text === "gold" ? { refuse: "No gold here." } : {} }`,
  tests: [{ name: "gold", input: { action: "create", record: { text: "gold" } }, expect: { refuse: "No gold here." } }]
};

/**
 * Pat's home with Notes: a table, a published app with a nightly job and a rule, pinned, public, with AI work queued, and
 * one note. `chats` keeps what the app asked of the bots' chats.
 */
async function setup(context) {
  chats.length = 0;
  const home = await appsHome(context, { slug: "apps-removal", shared });
  const { knex, options, workspaceId } = home;
  const { registry, gate, apps, scripts } = home.apps;
  const actor = { type: "person", id: home.userId, name: "Pat" };
  const owner = { actor, canManage: true };
  const ctx = home.ctx(actor);
  await registry.createTable(actor, { key: "notes", fields: [{ key: "text", type: "text" }] }, options);
  const app = await apps.createApp(actor, { name: "Notes" }, options);
  for (const script of [NIGHTLY, NO_GOLD]) assert.deepEqual((await scripts.save(actor, "notes", script, options)).errors, []);
  const screens = { home: "main", screens: { main: { title: "Notes", data: { notes: { from: "notes" } }, content: [{ type: "table", rows: "=data.notes", columns: [{ label: "Text", value: "=row.text" }], empty: "Nothing here yet." }] } } };
  assert.deepEqual((await apps.saveDraft(actor, "notes", screens, "First", options)).errors, []);
  await apps.publish(actor, "notes", { canManage: true }, options);
  await apps.setPins([app.id], options);
  await knex("apps").where({ id: app.id }).update({ public_at: knex.fn.now(), visibility: "public" });
  const [bot] = await knex("bots").insert({ workspace_id: workspaceId, made_by: home.userId, name: "Otto", color: "#1E86FC" }).returning("id");
  await knex("app_jobs").insert({ workspace_id: workspaceId, app_id: app.id, bot_id: bot.id, kind: "ai_batch", title: "Tidy the notes", prompt: "Tidy them", status: "queued" });
  await gate.create(ctx, "notes", { text: "Milk" });
  const nightly = () => knex("app_scripts").where({ workspace_id: workspaceId, app_id: app.id, key: "nightly", draft: false }).first();
  const runs = async () => (await knex("app_script_runs").where({ script_id: (await nightly()).id })).length;
  /** The nightly job's slot come, and the jobs' loop run. */
  const runDue = async () => {
    await knex("app_scripts").where({ id: (await nightly()).id }).update({ next_run_at: new Date(Date.now() - 60_000) });
    await scripts.runDue({ matchChanges: home.apps.watches.matchChanges });
  };
  const listed = async () => {
    const { apps: list, pins } = await apps.list({}, options);
    return { names: list.map((entry) => entry.name), pins };
  };
  return { knex, home, app, actor, owner, ctx, chats, nightly, runs, runDue, listed };
}

test("only the home's owners and admins remove an app or bring it back, and anyone else is told so", async (context) => {
  const { home, app, actor, owner, listed } = await setup(context);
  const { appRemoval } = home.apps;
  const member = { actor, canManage: false };
  await assert.rejects(appRemoval.remove(member, app.slug, home.options), {
    statusCode: 403, code: "apps_remove_forbidden", message: "Only the home's owners and admins can remove an app."
  });
  assert.deepEqual((await listed()).names, ["Notes"], "still there");
  await appRemoval.remove(owner, app.slug, home.options);
  await assert.rejects(appRemoval.bringBack(member, app.slug, home.options), {
    statusCode: 403, code: "apps_remove_forbidden", message: "Only the home's owners and admins can bring back an app."
  });
});

test("removing an app", async (context) => {
  const { knex, home, app, owner, ctx, chats, runs, runDue, listed } = await setup(context);
  const { appRemoval, apps, gate, scripts } = home.apps;
  assert.deepEqual(await appRemoval.remove(owner, app.slug, home.options), { removed: "notes" });
  const { retired_at: removedAt } = await knex("apps").where({ id: app.id }).first("retired_at");

  await context.test("a removed app leaves Apps and the pins, and its public address is unavailable", async () => {
    assert.deepEqual(await listed(), { names: [], pins: [] });
    await assert.rejects(apps.find(app.slug, home.options), { statusCode: 404, code: "apps_app_not_found", message: 'No app "notes".' });
    assert.equal(await apps.findPublic(app.slug, home.options), null, "its public address is unavailable");
  });

  await context.test("a removed app's job stops, and its scripts aren't listed", async () => {
    await runDue();
    assert.equal(await runs(), 0, "its job doesn't run");
    assert.deepEqual((await scripts.overview({}, home.options)).map((script) => script.key), [], "nor is it listed");
  });

  await context.test("a removed app's queued AI work is dropped and its chats are put away", async () => {
    assert.deepEqual(await knex("app_jobs").where({ app_id: app.id }).first("status", "error"), { status: "failed", error: "Its app was removed before this ran." });
    assert.deepEqual(chats, [["put away", { appId: app.id, at: removedAt.toISOString() }]]);
  });

  await context.test("a removed app's records stay, it is on the Removed list, and its removal is in the Activity", async () => {
    const text = (await home.apps.registry.loadTables(home.options)).find((table) => table.key === "notes").fields[0].id;
    assert.deepEqual((await gate.read(ctx, "notes")).records.map((record) => record[text]), ["Milk"], "its records stay");
    assert.deepEqual((await appRemoval.removed(home.options)).map(({ app: slug, title }) => [slug, title]), [["notes", "Notes"]]);
    const note = await knex("audit_events").where({ workspace_id: home.workspaceId }).whereRaw("jsonb_exists(changes, 'removedApp')").first("via", "changes");
    assert.deepEqual(note, { via: { kind: "app", appId: app.id }, changes: { removedApp: { name: "Notes", slug: "notes" } } });
  });
});

test("a removed app's rule stops", async (context) => {
  const { home, app, owner, ctx } = await setup(context);
  await home.apps.appRemoval.remove(owner, app.slug, home.options);
  const text = (await home.apps.registry.loadTables(home.options)).find((table) => table.key === "notes").fields[0].id;
  assert.equal((await home.apps.gate.create(ctx, "notes", { text: "gold" }))[text], "gold", "its rule doesn't run");
});

test("bringing a removed app back", async (context) => {
  const { knex, home, app, actor, owner, ctx, chats, nightly, runs, runDue, listed } = await setup(context);
  const { appRemoval, apps, gate } = home.apps;
  await appRemoval.remove(owner, app.slug, home.options);
  const { retired_at: removedAt } = await knex("apps").where({ id: app.id }).first("retired_at");
  // Its slot passes while it's removed, and another app takes its name.
  await knex("app_scripts").where({ id: (await nightly()).id }).update({ next_run_at: new Date(Date.now() - 60_000) });
  await apps.createApp(actor, { name: "Notes" }, home.options);

  // It's brought back on a held clock (its Date alone, at the real time so its slots stay ahead of the database's):
  // the next 02:00 UTC after that moment is its nightly job's next slot. Each step below reads what the bringing back
  // did, and none what another step did. Starting its jobs again reads only their timetables and watches, never a job's
  // code or tests: what the database answered is kept.
  const answered = [];
  const heard = (response) => answered.push(...(Array.isArray(response) ? response : response?.rows || []).map((row) => JSON.stringify(row)));
  context.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const broughtBackAt = new Date();
  const twoToday = Date.UTC(broughtBackAt.getUTCFullYear(), broughtBackAt.getUTCMonth(), broughtBackAt.getUTCDate(), 2);
  const nextSlot = new Date(twoToday > broughtBackAt.getTime() ? twoToday : twoToday + 86_400_000).toISOString();
  knex.on("query-response", heard);
  let broughtBack = null;
  try {
    broughtBack = await appRemoval.bringBack(owner, app.slug, home.options);
  } finally {
    knex.removeListener("query-response", heard);
    context.mock.timers.reset();
  }

  await context.test("a removed app comes back renamed when its name was taken, listed and pinned, reading no job's code", async () => {
    assert.deepEqual(broughtBack, { app: "notes", title: "Notes (2)", renamed: true });
    assert.deepEqual(answered.filter((row) => row.includes("records.list")), [], "no job's code is read to start it again");
    assert.deepEqual(await listed(), { names: ["Notes", "Notes (2)"], pins: [app.id] });
    assert.deepEqual(await appRemoval.removed(home.options), []);
  });

  await context.test("a brought-back app's job runs from then on, never catching up the slot it missed", async () => {
    assert.equal(new Date((await nightly()).next_run_at).toISOString(), nextSlot, "its job's next slot is the next 02:00 UTC after it came back");
    await home.apps.scripts.runDue({ matchChanges: home.apps.watches.matchChanges });
    assert.equal(await runs(), 0, "the slot it missed isn't caught up");
    await runDue();
    assert.equal(await runs(), 1, "and it runs again");
  });

  await context.test("a brought-back app's rule, public address and chats come back", async () => {
    await assert.rejects(gate.create(ctx, "notes", { text: "gold" }), { message: "No gold here." });
    assert.equal((await apps.findPublic(app.slug, home.options))?.id, app.id, "its public address is back");
    assert.deepEqual(chats.at(-1), ["brought back", { appId: app.id, at: removedAt.toISOString() }]);
  });
});

test("a field removed while its app is removed goes from that app too, so it comes back without it", async (context) => {
  const { home, app, actor, owner } = await setup(context);
  const { appRemoval, apps, registry } = home.apps;
  const text = (await registry.loadTables(home.options)).find((table) => table.key === "notes").fields.find((field) => field.key === "text");
  await appRemoval.remove(owner, app.slug, home.options);
  const impact = await apps.fieldImpact(text.id, home.options);
  assert.deepEqual(impact.uses.map((use) => [use.app, use.version, use.screens]), [["Notes", "live", { main: "Notes" }]], "its removal shows the removed app it changes");
  const removed = await apps.removeField(actor, text.id, home.options);
  assert.deepEqual(removed.affected, [{ app: "Notes", version: 2, changes: 1, widened: 0 }]);
  await appRemoval.bringBack(owner, app.slug, home.options);
  const back = await apps.get(app.slug, {}, home.options);
  assert.equal(back.version.number, 2);
  assert.equal(JSON.stringify(back.definition).includes(text.id), false, "brought back, it never names the removed field");
});

test("a person's pins of a removed app are kept while they change their pins, and come back with it", async (context) => {
  const { home, app, actor, owner, listed } = await setup(context);
  const { appRemoval, apps } = home.apps;
  const other = await apps.createApp(actor, { name: "Recipes" }, home.options);
  await apps.setPins([app.id, other.id], home.options);
  await appRemoval.remove(owner, app.slug, home.options);
  assert.deepEqual((await listed()).pins, [other.id]);
  assert.deepEqual(await apps.setPins([other.id], home.options), [other.id]);
  await appRemoval.bringBack(owner, app.slug, home.options);
  assert.deepEqual((await listed()).pins, [other.id, app.id]);
});
