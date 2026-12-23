import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test from "node:test";
import { holdRegistryClock } from "../support/appsHome.mjs";
import { startApps } from "../support/appsFeatures.mjs";
import { queriesAndAnswer } from "../support/queryCount.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";
import { __testables as anyapiTestables } from "../../packages/apps/src/server/anyapi.js";
import { compile } from "../../packages/apps/src/server/visitorAccess.js";
import { testServerEnv } from "../support/testEnv.mjs";

const { tenantOf } = anyapiTestables;

// A form's link field is picked from its table's records (the first 100, or those whose title has what was typed),
// read through the gate: a member sees the home's, a visitor only what the public app lets them read (D-66). A public
// form can link a new record to the one its page is about ("=params.event"), and the gate refuses a row the visitor
// can't read.

/**
 * A home of the test person's own (its slug from `prefix`), the apps features started on `env` for it, and its gate ctx
 * as that person; all of it gone when the test ends.
 */
async function linksHome(context, prefix, name, env = testServerEnv()) {
  const knex = await connectTestDatabase();
  const userId = String((await knex("users").orderBy("id").first()).id);
  const slug = `${prefix}-${Date.now()}`;
  const [home] = await knex("workspaces").insert({ slug, name, owner_user_id: userId, is_personal: false }).returning("id");
  const workspaceId = String(home.id);
  const started = await startApps({ knex, env });
  const member = started.memberOptions(userId, { id: workspaceId, slug });
  context.after(async () => {
    await started.stop();
    await knex("any_records").where({ tenant_id: tenantOf(workspaceId) }).del();
    await knex("any_resource_configs").where({ tenant_id: tenantOf(workspaceId) }).del();
    await knex("workspaces").where({ id: workspaceId }).del();
    await knex.destroy();
  });
  const person = { type: "person", id: userId, name: "Pat" };
  const ctx = { workspaceId, actor: person, via: { kind: "data" }, options: member };
  const { registry, gate, apps, runtime } = started.apps;
  return { knex, workspaceId, started, registry, gate, apps, runtime, member, person, ctx };
}

test("link pickers in forms: members, visitors, search, and a public preset from the page", async (context) => {
  const { workspaceId, started, registry, gate, apps, runtime, member, person, ctx } = await linksHome(context, "apps-links", "Links test", {
    ...testServerEnv(), MERCBOT_VAULT_KEY: randomBytes(32).toString("base64")
  });
  await registry.createTable(person, { key: "events", fields: [{ key: "title", type: "text", required: true }] }, member);
  await registry.createTable(person, { key: "attendees", fields: [{ key: "name", type: "text", required: true }, { key: "event", type: "link", target: "events" }] }, member);
  const party = await gate.create(ctx, "events", { title: "Summer party" });
  await gate.create(ctx, "events", { title: "Quiz night" });
  const closed = await gate.create(ctx, "events", { title: "Closed board meeting" });

  const join = (preset) => ({
    type: "form",
    table: "attendees",
    fields: ["name", "event"],
    buttons: [{ type: "button", label: "Join", do: [{ create: { table: "attendees", values: "=form.values", ...(preset ? { preset } : {}) } }] }]
  });
  const definition = (preset) => ({
    home: "inside",
    public: {
      home: "signup",
      tables: {
        events: { can: ["list", "get"], rows: '=!title.startsWith("Closed")', read: ["title"] },
        attendees: { can: ["create"], write: ["name", "event"] }
      }
    },
    screens: {
      inside: { content: [join(null)] },
      signup: { public: true, params: { event: { type: "string" } }, content: [join(preset)] }
    }
  });
  await apps.createApp(person, { name: "Events" }, member);
  const refused = await apps.saveDraft(person, "events", definition({ event: "=params.nope" }), "v0", member);
  assert.deepEqual(refused.errors, [{
    path: "screens.signup.content[0].buttons[0].do[0].create.preset.event",
    message: 'a preset is a fixed value, "=today()" / "=now()", or one of the screen\'s params ("=params.event"); it can\'t read the form or the visitor.'
  }], "a preset reads only the screen's own params");
  assert.deepEqual((await apps.saveDraft(person, "events", definition({ event: "=params.event" }), "v1", member)).errors, []);
  await apps.publish(person, "events", {}, member);
  const appId = (await apps.find("events", member)).id;

  // ---- A member: every event, and a search on the title ----
  const choices = (c, screen, search = "") => runtime.linkChoices(c, { slug: appId, version: "live", screen, path: "content/0", field: "event", search });
  const titles = async (c, screen, search) => (await choices(c, screen, search)).items.map((item) => item.title).sort();
  assert.deepEqual(await titles(ctx, "inside"), ["Closed board meeting", "Quiz night", "Summer party"]);
  assert.deepEqual(await titles(ctx, "inside", "quiz"), ["Quiz night"]);
  await assert.rejects(runtime.linkChoices(ctx, { slug: appId, version: "live", screen: "inside", path: "content/0", field: "name" }), { code: "apps_link_field_not_found" });

  // ---- A visitor: only the events the public app lets them read ----
  const tables = await registry.loadTables(member);
  const visitor = { signedIn: false, email: "" };
  const visitorCtx = {
    workspaceId,
    actor: { type: "visitor", id: null, name: "Events (public form)" },
    via: { kind: "public" },
    visitor,
    access: compile(definition({ event: "=params.event" }), tables, visitor),
    options: started.jobOptions(workspaceId)
  };
  assert.deepEqual(await titles(visitorCtx, "signup"), ["Quiz night", "Summer party"]);
  await assert.rejects(choices(visitorCtx, "inside"), { statusCode: 404, code: "apps_screen_not_found", message: "That screen doesn't exist." }, "never an internal screen's");

  // ---- A public form links to the page's event; never to one the visitor can't read ----
  const submit = (event) => runtime.action(visitorCtx, {
    slug: appId, version: "live", screen: "signup", path: "content/0/buttons/0/do", values: { name: "Ana" }, params: { event }
  });
  await submit(party.id);
  const attendees = (await gate.read(ctx, "attendees", { page: { size: 10, number: 1 } })).records;
  const eventField = tables.find((table) => table.key === "attendees").fields.find((field) => field.key === "event").id;
  assert.deepEqual(attendees.map((row) => row[eventField]), [{ id: party.id, label: "Summer party", obsolete: false, missing: false }], "linked to the page's event");
  await assert.rejects(submit(closed.id), { statusCode: 400, code: "apps_link_value_missing", message: "Event: that Events doesn't exist." }, "a closed event isn't one the visitor can reach");
});

// A form's link field may take its choices from one of the screen's list queries of the linked table (D-144): the
// picker offers only what that query reads (its filter, with the page's values), searched the same way; the save check
// holds it to a list of the table the field links to.
test("a link field's choices can be one of the screen's lists, filter and search included", async (context) => {
  const { registry, gate, apps, runtime, member, person, ctx } = await linksHome(context, "apps-link-lists", "Link lists test");
  await registry.createTable(person, { key: "books", fields: [{ key: "title", type: "text", required: true }, { key: "ready", type: "yesno" }] }, member);
  await registry.createTable(person, { key: "courses", fields: [{ key: "goal", type: "text", required: true }, { key: "book", type: "link", target: "books" }] }, member);
  for (const [title, ready] of [["Plants", true], ["Planets", true], ["Poems", false]]) await gate.create(ctx, "books", { title, ready });
  const definition = (choices) => ({
    home: "learn",
    screens: {
      learn: {
        data: { readyBooks: { from: "books", where: "=ready == true", sort: "title" }, courses: { from: "courses" } },
        content: [{ type: "form", table: "courses", fields: ["goal", { field: "book", choices }], buttons: [] }]
      }
    }
  });
  await apps.createApp(person, { name: "Learn" }, member);
  const refused = await apps.saveDraft(person, "learn", definition("=data.courses"), "v0", member);
  assert.deepEqual(refused.errors.map((error) => error.path), ["screens.learn.content[0].fields[1].choices"]);
  assert.deepEqual((await apps.saveDraft(person, "learn", definition("=data.readyBooks"), "v1", member)).errors, []);
  await apps.publish(person, "learn", {}, member);
  const titles = async (search = "") =>
    (await runtime.linkChoices(ctx, { slug: "learn", version: "live", screen: "learn", path: "content/0", field: "book", search })).items.map((item) => item.title);
  assert.deepEqual(await titles(), ["Planets", "Plants"]);
  assert.deepEqual(await titles("plan"), ["Planets", "Plants"]);
  assert.deepEqual(await titles("poe"), [], "never one the list leaves out");
});

test("a link field's choices read the same statements for a table of 3 records as of 150, from the table or a list of it", async (context) => {
  // The registry's cache clock held, so a refresh of the home's tables never lands in one count and not another.
  holdRegistryClock(context);
  const { knex, registry, gate, apps, runtime, member, person, ctx } = await linksHome(context, "apps-link-counts", "Link counts test");
  await registry.createTable(person, { key: "books", fields: [{ key: "title", type: "text", required: true }, { key: "ready", type: "yesno" }] }, member);
  await registry.createTable(person, { key: "courses", fields: [{ key: "goal", type: "text", required: true }, { key: "book", type: "link", target: "books" }] }, member);
  const books = (await registry.loadTables(member)).find((table) => table.key === "books");
  const [title, ready] = ["title", "ready"].map((key) => books.fields.find((field) => field.key === key).id);
  const add = (from, to) => gate.importRecords(ctx, "books", Array.from({ length: to - from }, (_, index) => ({ [title]: `Book ${from + index}`, [ready]: "Yes" })));
  await apps.createApp(person, { name: "Learn" }, member);
  const form = (choices) => ({ type: "form", table: "courses", fields: ["goal", choices ? { field: "book", choices } : "book"], buttons: [] });
  assert.deepEqual((await apps.saveDraft(person, "learn", {
    home: "learn",
    screens: {
      learn: { content: [form(null)] },
      pick: { parent: "learn", data: { readyBooks: { from: "books", where: "=ready == true", sort: "title" } }, content: [form("=data.readyBooks")] }
    }
  }, "v1", member)).errors, []);
  await apps.publish(person, "learn", {}, member);
  const choices = (screen) => runtime.linkChoices(ctx, { slug: "learn", version: "live", screen, path: "content/0", field: "book" });
  const counted = async () => {
    const sent = {};
    for (const [kind, screen] of [["table", "learn"], ["list", "pick"]]) {
      const { answer: { items }, queries } = await queriesAndAnswer(knex, () => choices(screen));
      sent[kind] = queries;
      sent[`${kind} choices`] = items.length;
    }
    return sent;
  };
  await add(0, 3);
  await counted(); // the app's screen, read once and kept
  const few = await counted();
  await add(3, 150);
  const many = await counted();
  assert.deepEqual([few["table choices"], few["list choices"], many["table choices"], many["list choices"]], [3, 3, 100, 100]);
  assert.deepEqual({ table: many.table, list: many.list }, { table: few.table, list: few.list });
});

// A table with no text field has no title to search: its picker offers its first 100, each by its number, whatever
// was typed.
test("a link field to a table without a title answers its records by number, whatever was typed", async (context) => {
  const { registry, gate, apps, runtime, member, person, ctx } = await linksHome(context, "apps-link-untitled", "Untitled links test");
  await registry.createTable(person, { key: "scores", fields: [{ key: "points", type: "number" }] }, member);
  await registry.createTable(person, { key: "games", fields: [{ key: "name", type: "text", required: true }, { key: "score", type: "link", target: "scores" }] }, member);
  const made = [await gate.create(ctx, "scores", { points: 3 }), await gate.create(ctx, "scores", { points: 5 })];
  await apps.createApp(person, { name: "Games" }, member);
  const form = { type: "form", table: "games", fields: ["name", "score"], buttons: [] };
  assert.deepEqual((await apps.saveDraft(person, "games", { home: "play", screens: { play: { content: [form] } } }, "v1", member)).errors, []);
  await apps.publish(person, "games", {}, member);
  const { items } = await runtime.linkChoices(ctx, { slug: "games", version: "live", screen: "play", path: "content/0", field: "score", search: "x" });
  assert.deepEqual(items.sort((a, b) => Number(a.value) - Number(b.value)), made.map((row) => ({ value: String(row.id), title: `#${row.id}` })));
});
