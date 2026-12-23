import assert from "node:assert/strict";
import test from "node:test";
import { appsHome } from "../support/appsHome.mjs";
import { compile } from "../../packages/apps/src/server/visitorAccess.js";
import { toIds, toNames } from "../../packages/apps/src/shared/definitions.js";
import { isListed, listedStored } from "../../packages/apps/src/shared/visitorAccess.js";

// Changing visitor access (D-66, design 3.4): apps on the earlier visitor rules, listed as the server lists them
// (what their public screens use, reaching exactly what they reached), and a public screen's data script asking a
// person to check the list. Then restoring, narrowing, and publishing wider access on a public app, each step on an app
// of its own, so none reads what another did. The apps features run as the server starts them
// (tests/support/appsFeatures.mjs).

test("apps on the earlier visitor rules are listed, then narrowed, restored and widened", async (context) => {
  const { knex, userId, workspaceId, options: member, apps: { registry, apps } } = await appsHome(context, { slug: "apps-upgrade" });

  const person = { type: "person", id: userId, name: "Pat" };
  await registry.createTable(person, { key: "teams", fields: [{ key: "title", type: "text", required: true }] }, member);
  const teamsId = (await registry.loadTables(member)).find((table) => table.key === "teams").id;
  await registry.createTable(person, {
    key: "people",
    fields: [{ key: "name", type: "text", required: true }, { key: "email", type: "email" }, { key: "salary", type: "money" }, { key: "team", type: "link", target: teamsId }, { key: "note", type: "text" }]
  }, member);
  const tables = await registry.loadTables(member);
  const stored = (definition) => toIds(definition, tables).definition;
  // Stored definitions are jsonb, which orders an object's keys its own way: lists are compared sorted.
  const sorted = (listed) => Object.fromEntries(Object.entries(listed).map(([key, rule]) => [key, { ...rule, read: [...rule.read].sort(), write: [...rule.write].sort() }]));

  /** An app with a live version (and a draft) stored as they are, past the save check: earlier rules can't be saved any more. */
  const install = async (name, live, draft = null) => {
    const app = await apps.createApp(person, { name }, member);
    const [{ id: liveId }] = await knex("app_versions")
      .insert({ app_id: app.id, workspace_id: workspaceId, number: 1, definition: JSON.stringify(stored(live)), summary: "v1", kind: "builder", created_by: person, published_at: knex.fn.now() })
      .returning("id");
    const update = { live_version_id: liveId };
    if (draft) {
      [{ id: update.draft_version_id }] = await knex("app_versions")
        .insert({ app_id: app.id, workspace_id: workspaceId, definition: JSON.stringify(stored(draft)), summary: "draft", kind: "builder", created_by: person })
        .returning("id");
    }
    await knex("apps").where({ id: app.id }).update(update);
    return { ...app, liveId: String(liveId) };
  };
  const live = async (slugOrId) => {
    const app = await knex("apps").where({ workspace_id: workspaceId }).where((query) => query.where({ slug: slugOrId }).orWhere({ id: slugOrId })).first();
    return knex("app_versions").where({ id: app.live_version_id }).first();
  };
  const draftOf = async (slugOrId) => {
    const app = await knex("apps").where({ workspace_id: workspaceId, slug: slugOrId }).first();
    return knex("app_versions").where({ id: app.draft_version_id }).first();
  };

  const legacy = (extra = []) => ({
    home: "inside",
    public: { home: "mine", signIn: "required", tables: { people: { read: "own", owner: "email", create: true, update: "own" } } },
    screens: {
      inside: { data: { all: { from: "people" } }, content: [{ type: "table", rows: "=data.all", columns: [{ label: "Salary", value: "=row.salary" }], empty: "Nothing here yet." }] },
      mine: {
        public: true,
        data: { mine: { from: "people", sort: "name" } },
        content: [
          { type: "table", rows: "=data.mine", columns: [{ label: "Name", value: "=row.name" }, { label: "Team", value: "=row.team" }, ...extra], onRowClick: [{ go: { screen: "edit", params: { id: "=row.id" } } }], empty: "Nothing here yet." },
          { type: "form", table: "people", fields: ["name"], buttons: [{ type: "button", label: "Join", do: [{ create: { table: "people", values: "=form.values", preset: { note: "Joined online" } } }] }] }
        ]
      },
      edit: {
        public: true,
        params: { id: { type: "string" } },
        data: { me: { record: "people", id: "=params.id" } },
        content: [{ type: "form", record: "=data.me", fields: ["name", "note"], buttons: [{ type: "button", label: "Save", do: [{ update: { record: "=data.me", set: "=form.values" } }] }] }]
      }
    }
  });
  /** A public app on the earlier rules, its live version and its draft (which shows emails too) listed as the server lists them. */
  const legacyApp = async (name) => {
    const app = await install(name, legacy(), legacy([{ label: "Email", value: "=row.email" }]));
    await apps.setPublic(person, app.slug, true, member);
    await relist(app);
    const draft = await draftOf(app.slug);
    await knex("app_versions").where({ id: draft.id }).update({ definition: JSON.stringify(listedStored(draft.definition, tables)) });
    return app;
  };
  const stays = await install("Stays", legacy(), legacy([{ label: "Email", value: "=row.email" }]));
  await apps.setPublic(person, "stays", true, member);
  const board = await install("Board", {
    home: "board",
    public: { home: "board", tables: { people: { read: '=note == "public"' } } },
    screens: {
      board: {
        public: true,
        data: { list: { from: "people" }, names: { script: "names" } },
        content: [{ type: "table", rows: "=data.list", columns: [{ label: "Name", value: "=row.name" }], empty: "Nothing here yet." }, { type: "table", rows: "=data.names", columns: [{ label: "Name", value: "=row.name" }], empty: "Nothing here yet." }]
      }
    }
  });
  const listedApp = {
    home: "all",
    public: { home: "all", tables: { people: { can: ["list"], rows: "all", read: ["name"] } } },
    screens: { all: { public: true, data: { all: { from: "people" } }, content: [{ type: "table", rows: "=data.all", columns: [{ label: "Name", value: "=row.name" }], empty: "Nothing here yet." }] } }
  };
  const directory = await install("Directory", listedApp);
  const internal = await install("Internal", { home: "list", screens: { list: { data: { all: { from: "people" } }, content: [{ type: "table", rows: "=data.all", columns: [{ label: "Name", value: "=row.name" }], empty: "Nothing here yet." }] } } });

  const before = await live("stays");
  const visitor = { signedIn: true, email: "ann@example.test" };
  const reach = (definition) => compile(toNames(definition, tables), tables, visitor);
  const reachBefore = reach(before.definition);

  // The earlier rules listed as the server lists them (listedStored), stored as the visitor-access upgrade stored them:
  // a second live version of kind "upgrade" for each app on them, by Mercbot, and its draft listed in place.
  const relist = async (app) => {
    const current = await live(app.id);
    const [{ id }] = await knex("app_versions")
      .insert({ app_id: app.id, workspace_id: workspaceId, number: 2, definition: JSON.stringify(listedStored(current.definition, tables)), summary: "Visitor access listed from the earlier visitor rules", kind: "upgrade", created_by: { type: "system", name: "Mercbot" }, published_at: knex.fn.now() })
      .returning("id");
    await knex("apps").where({ id: app.id }).update({ live_version_id: id });
  };
  await relist(stays);
  await relist(board);
  const draft = await draftOf("stays");
  await knex("app_versions").where({ id: draft.id }).update({ definition: JSON.stringify(listedStored(draft.definition, tables)) });
  const after = await live("stays");
  const listedPublic = toNames(after.definition, tables).public;

  await context.test("the earlier rules are listed as the server lists them", async () => {
    assert.deepEqual([listedPublic.home, listedPublic.signIn], ["mine", "required"]);
    assert.deepEqual(sorted(listedPublic.tables), {
      people: { can: ["list", "get", "create", "update"], rows: "own", owner: "email", read: ["email", "name", "note", "team"], write: ["name", "note"] },
      teams: { can: [], rows: "all", read: ["title"], write: [] }
    });
  });

  await context.test("listing changes only the visitor access, and visitors reach exactly what they reached", async () => {
    assert.deepEqual(after.definition.screens, before.definition.screens, "only the visitor access changes");
    assert.deepEqual(reach(after.definition), reachBefore, "visitors reach exactly what they reached");
  });

  await context.test("a draft on the earlier rules lists what its own screens use", async () => {
    assert.deepEqual([...toNames((await draftOf("stays")).definition, tables).public.tables.people.read].sort(), ["email", "name", "note", "team"], "the draft lists what its own screens use");
  });

  await context.test("an app's listed rows come from its earlier read rule", async () => {
    assert.deepEqual(toNames((await live("board")).definition, tables).public.tables, { people: { can: ["list", "get"], rows: '=note == "public"', read: ["name"], write: [] } }, "rows come from the read rule");
  });

  // Listing what is listed already, or an app without visitors, changes nothing.
  await context.test("listing what is listed already, or an app without visitors, changes nothing", async () => {
    for (const app of [stays, directory, internal]) {
      const { definition } = await live(app.id);
      assert.deepEqual(listedStored(definition, tables), definition, `${app.name} stays as it is`);
    }
  });

  // A public screen's data script reads what its code says: the Overview asks a person to check.
  await context.test("a public screen's data script asks a person to check the list", async () => {
    assert.deepEqual((await apps.visitorAccess("board", member)).attention, [{ screen: "board", query: "names", script: "names" }]);
    const shown = await apps.visitorAccess("stays", member);
    assert.deepEqual(shown.attention, []);
    assert.deepEqual(shown.tables.map((table) => [table.key, table.can, table.rows, table.read.map((field) => field.label).sort()]).sort(), [
      ["people", ["list", "get", "create", "update"], "own", ["Email", "Name", "Note", "Team"]],
      ["teams", [], "all", ["Title"]]
    ]);
  });

  await context.test("restoring a version from before visitor access brings it back listed, which is no wider", async () => {
    const own = await legacyApp("Restored");
    const restored = await apps.restore(person, own.slug, own.liveId, {}, member);
    const back = await live(own.slug);
    assert.deepEqual([back.number, back.kind], [restored.number, "restore"]);
    assert.ok(isListed(back.definition.public));
    assert.deepEqual(back.definition.public, after.definition.public);
  });

  // Narrowing: saved at once as a new live version; nothing can be added through it.
  await context.test("narrowing is saved at once as a new live version, and the draft loses the same", async () => {
    const { slug } = await legacyApp("Narrowed");
    const narrow = await apps.narrowVisitorAccess(person, slug, {
      people: { can: ["list", "get", "create", "delete"], read: ["name", "team", "email", "salary"], write: ["name"] }
    }, member);
    assert.equal(narrow.changed, true);
    const narrowed = await live(slug);
    assert.deepEqual([narrowed.number, narrowed.kind], [narrow.number, "narrowing"]);
    assert.deepEqual(sorted(toNames(narrowed.definition, tables).public.tables), {
      people: { can: ["list", "get", "create"], rows: "own", owner: "email", read: ["email", "name", "team"], write: ["name"] }
    });
    const narrowedDraft = toNames((await draftOf(slug)).definition, tables).public.tables;
    assert.deepEqual(narrowedDraft.people.can, ["list", "get", "create"], "the draft loses the same");
    assert.deepEqual(narrowedDraft.people.write, ["name"]);
    assert.equal(narrowedDraft.teams, undefined);
    assert.equal((await apps.narrowVisitorAccess(person, slug, { people: { can: ["list", "get", "create"], read: ["name", "team", "email"], write: ["name"] } }, member)).changed, false);
  });

  await context.test("narrowing refuses a field the table doesn't have", async () => {
    const { slug } = await legacyApp("Refused");
    await assert.rejects(apps.narrowVisitorAccess(person, slug, { people: { read: ["wage"] } }, member), { statusCode: 400, code: "apps_visitor_access_unknown", message: 'people has no field "wage". Did you mean "name"?' });
  });

  // Widening a public app's visitor access: only an owner or admin publishes or restores it.
  const wider = structuredClone(listedApp);
  wider.public.tables.people.read.push("salary");
  /** A public app of `name` on the listed rules, published once as they are, its draft the wider rules. */
  const widening = async (name) => {
    const { slug } = await install(name, listedApp);
    assert.deepEqual((await apps.saveDraft(person, slug, listedApp, "v2", member)).errors, []);
    await apps.publish(person, slug, {}, member);
    await apps.setPublic(person, slug, true, member);
    assert.deepEqual((await apps.saveDraft(person, slug, wider, "Salaries too", member)).errors, []);
    return slug;
  };
  await context.test("only an owner or admin publishes wider visitor access on a public app", async () => {
    const slug = await widening("Wider");
    await assert.rejects(apps.publish(person, slug, {}, member), {
      statusCode: 403,
      code: "apps_visitor_access_widening",
      message: "Only the home's owners and admins can let visitors reach more of a public app: People: read Salary."
    });
    await apps.publish(person, slug, { canManage: true }, member);
    assert.deepEqual([...toNames((await live(slug)).definition, tables).public.tables.people.read].sort(), ["name", "salary"], "published by an owner");
  });

  await context.test("only an owner or admin restores a version with wider visitor access on a public app", async () => {
    const slug = await widening("Restoring wider");
    const widened = await apps.publish(person, slug, { canManage: true }, member);
    const narrower = structuredClone(listedApp);
    narrower.public.tables.people.rows = '=name != "Bob"';
    assert.deepEqual((await apps.saveDraft(person, slug, narrower, "Not Bob", member)).errors, []);
    await apps.publish(person, slug, {}, member);
    await assert.rejects(apps.restore(person, slug, widened.versionId, {}, member), { statusCode: 403, code: "apps_visitor_access_widening" });
    await apps.restore(person, slug, widened.versionId, { canManage: true }, member);
    assert.deepEqual([...toNames((await live(slug)).definition, tables).public.tables.people.read].sort(), ["name", "salary"], "restored by an owner");
  });

  // An app that isn't public: anyone publishes whatever the Builder listed.
  await context.test("an app that isn't public publishes whatever the Builder listed", async () => {
    const { slug } = await install("Not public", listedApp);
    const more = structuredClone(wider);
    more.public.tables.people.read.push("email");
    assert.deepEqual((await apps.saveDraft(person, slug, more, "Emails too", member)).errors, []);
    await apps.publish(person, slug, {}, member);
    assert.deepEqual([...toNames((await live(slug)).definition, tables).public.tables.people.read].sort(), ["email", "name", "salary"], "published as listed");
  });
});
