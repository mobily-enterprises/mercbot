import assert from "node:assert/strict";
import { Readable } from "node:stream";
import test from "node:test";
import { registerRoutes } from "../../packages/apps/src/server/registerRoutes.js";
import { QUIET_CATALOGUE } from "../support/quietCatalogue.mjs";
import { callRoute, registeredRoutes } from "../support/routeStandIn.mjs";

// What the apps routes take from a request and hand on, and what they answer of their own: each route called as Fastify
// calls it (routeStandIn.mjs), its parts stand-ins that keep what they were asked. The parts' own rules are proved in
// their own tests.

/** The apps routes registered on `appsRuntime` (none of its parts, unless a test gives them), with `uploads`. */
const appsRoutes = (appsRuntime = {}, uploads = undefined) =>
  registeredRoutes((http) => registerRoutes(http, { appsRuntime, notices: {}, streams: new Set(), uploads, catalogue: QUIET_CATALOGUE }));
const OWNER = ["workspace.settings.update"];
/** A request of member 2 (Ben) in home 3, with `permissions`, as the routes read it. */
const benAsks = (permissions, more = {}) => ({ workspace: { id: "3", slug: "home-3" }, user: { id: "2", displayName: "Ben" }, permissions, callOptions: async () => ({}), ...more });

/**
 * The runtime parts opening an app (GET /apps/:slug) reads, the app as `app` and its definition as `definition`; a copy
 * that sends no proposals to BotApps (D-300) unless `proposalOf` says otherwise.
 */
function openingRuntime(app, definition = { home: "main", screens: {} }, proposalOf = async () => ({ canPropose: false, proposal: null })) {
  return {
    proposalOf,
    apps: { get: async () => ({ app, version: { id: "9", number: 1, draft: false }, definition, tables: [] }), themeOf: async () => ({}) },
    gate: { canReach: async () => true },
    scripts: { functionCode: async () => null },
    views: { copyUpdates: async () => [], details: async () => ({}) },
    homePeople: async () => [],
    homeZone: { zoneOf: async () => "UTC", currencyOf: async () => null },
    appBots: { botFor: async () => null, chatNews: async () => null }
  };
}
const OPEN = "GET /api/w/:workspaceSlug/apps/:slug";
const opened = async (app, definition) =>
  (await callRoute(appsRoutes(openingRuntime(app, definition)).get(OPEN).handler, benAsks([], { params: { slug: app.slug }, query: {} }))).body;
const APP = (templateKey, more = {}) => ({ id: "a1", slug: "notes", name: "Notes", kind: "app", color: "#1E86FC", templateKey, connectedAccess: [], ...more });

// An app whose template needs AI says so while AI isn't switched on for it (D-136), so it never fails at its work
// unexplained; a view, and an app whose template needs none, never do.
test("opening an app says it needs AI while its template needs it and AI isn't switched on for it", async () => {
  const needs = [
    (await opened(APP("study"))).needsAi,
    (await opened(APP("study", { connectedAccess: ["ai"] }))).needsAi,
    (await opened(APP("study", { kind: "view" }))).needsAi,
    (await opened(APP("todos"))).needsAi,
    (await opened(APP(null))).needsAi
  ];
  assert.deepEqual(needs, [true, false, false, false, false]);
});

// Proposing an app to BotApps (D-300): its page says whether this person may and its latest proposal, as the runtime
// answers them for the app and this person; a view's page never asks.
test("opening an app says whether this person may propose it to BotApps and its latest proposal, a view never", async () => {
  const asked = [];
  const proposal = { url: "https://github.com/mobily-enterprises/mercbot-botapps/pull/12", at: "2026-12-12T09:30:00.000Z" };
  const proposalOf = async (app, ctx) => (asked.push([app.id, ctx.canManage]), { canPropose: true, proposal });
  const open = async (app, permissions) => {
    const runtime = { ...openingRuntime(app, undefined, proposalOf), views: { copyUpdates: async () => [], details: async () => ({ usedBy: [] }) } };
    const { body } = await callRoute(appsRoutes(runtime).get(OPEN).handler, benAsks(permissions, { params: { slug: app.slug }, query: {} }));
    return [body.canPropose, body.proposal, body.usedBy];
  };
  assert.deepEqual(await open(APP(null), OWNER), [true, proposal, undefined]);
  assert.deepEqual(await open(APP(null), []), [true, proposal, undefined]);
  assert.deepEqual(await open(APP(null, { kind: "view" }), OWNER), [undefined, undefined, []]);
  assert.deepEqual(asked, [["a1", true], ["a1", false]]);
});

// An app's own files for its programs (D-146) stay on the server: the page gets their names, never what they hold.
test("opening an app hands its computer files' names, never their contents", async () => {
  const definition = { home: "main", screens: {}, computer: { run: "python3 main.py", files: { "main.py": "print('secret')", "data.csv": "a,b" } } };
  assert.deepEqual((await opened(APP(null), definition)).definition, {
    home: "main",
    screens: {},
    computer: { run: "python3 main.py", files: ["main.py", "data.csv"] }
  });
});

test("choosing who sees a table asks about the people named alone, refuses anyone not in the home, and chooses nothing", async () => {
  const chosen = [];
  const asked = [];
  const appsRuntime = {
    // Ben (2) and Cleo (5) are in the home.
    membersAmong: async (ids) => (asked.push(ids), new Set(ids.filter((id) => ["2", "5"].includes(id)))),
    registry: { chooseAccess: async (_actor, key, input) => (chosen.push([key, input]), { key }) }
  };
  const access = appsRoutes(appsRuntime).get("PUT /api/w/:workspaceSlug/app-data/tables/:key/access").handler;
  const call = (people) => callRoute(access, benAsks(OWNER, { params: { key: "pay" }, body: { private: true, people } }));
  assert.deepEqual(await call(["2", "9"]), { status: 400, body: { error: "Everyone named must be in the home.", code: "apps_table_access_people_unknown", params: {} } });
  assert.deepEqual(chosen, []);
  assert.deepEqual(await call(["2", 5]), { status: 200, body: { table: { key: "pay" } } });
  assert.deepEqual(chosen, [["pay", { private: true, people: ["2", 5] }]]);
  assert.deepEqual(asked, [["2", "9"], ["2", "5"]], "only the people named, by id");
});

// At most 100 people are named (D-138): more is refused in words before anyone is looked up, never cut short.
test("choosing who sees a table refuses more than 100 people, asking about nobody and choosing nothing", async () => {
  const touched = [];
  const appsRuntime = {
    membersAmong: async (ids) => (touched.push("membersAmong"), new Set(ids)),
    registry: { chooseAccess: async () => (touched.push("chooseAccess"), {}) }
  };
  const access = appsRoutes(appsRuntime).get("PUT /api/w/:workspaceSlug/app-data/tables/:key/access").handler;
  const people = Array.from({ length: 101 }, (_, index) => String(index + 1));
  assert.deepEqual(await callRoute(access, benAsks(OWNER, { params: { key: "pay" }, body: { read: "people", change: "people", people } })), {
    status: 400,
    body: { error: "Name at most 100 people who may see or change a table.", code: "apps_table_access_people_too_many", params: {} }
  });
  assert.deepEqual(touched, []);
});

// A request cut short (Cancel, a lost connection) ends its file without an error: what arrived is never set on the record.
test("a record's file whose upload stopped part way is refused, and the record isn't changed", async () => {
  const attached = [];
  const appsRuntime = {
    recordUploads: () => ({ limit: 25 * 1024 * 1024, receive: async (stream) => { for await (const chunk of stream) void chunk; } }),
    gate: { tableAs: async () => ({}), attachFile: async (...args) => (attached.push(args), { id: "5" }) }
  };
  const uploads = { readSingleMultipartFile: async () => ({ fileName: "half.png", mimeType: "image/png", stream: Readable.from([Buffer.from("half")]) }) };
  const upload = appsRoutes(appsRuntime, uploads).get("POST /api/w/:workspaceSlug/app-data/tables/:key/records/:id/files/:field").handler;
  const params = { key: "graphics", id: "5", field: "source" };
  for (const raw of [{ aborted: true }, { readableAborted: true }]) {
    assert.deepEqual(await callRoute(upload, benAsks([], { params, raw })), {
      status: 400,
      body: { error: "That file didn't arrive whole: the upload stopped. Try again.", code: "apps_file_incomplete", params: {} }
    });
  }
  assert.deepEqual(attached, []);
});

// A layer part's asks (D-246, D-249) are about the app at the address: a `slug` in the body never points them elsewhere.
test("a calendars or address books part asks about the app at its address, never one the body names", async () => {
  const read = [];
  const definition = { screens: { main: { content: [{ type: "calendars" }, { type: "address_books" }] } } };
  const appsRuntime = {
    apps: { get: async (slug) => (read.push(slug), { app: { id: "a1", workspaceId: "3" }, definition }) },
    scripts: { layerFor: () => async (op) => ({ answered: op }) }
  };
  const routes = appsRoutes(appsRuntime);
  const body = (path) => ({ slug: "payroll", screen: "main", path, op: "available" });
  const calendars = await callRoute(routes.get("POST /api/w/:workspaceSlug/apps/:slug/calendars").handler, benAsks([], { params: { slug: "notes" }, body: body("content/0") }));
  const books = await callRoute(routes.get("POST /api/w/:workspaceSlug/apps/:slug/address-books").handler, benAsks([], { params: { slug: "notes" }, body: body("content/1") }));
  assert.deepEqual([calendars, books], [{ status: 200, body: { answered: "available" } }, { status: 200, body: { answered: "available" } }]);
  assert.deepEqual(read, ["notes", "notes"]);
});

/** The Data tab's records route on a table of a name and an amount, with what its read was asked. */
function recordsRoute() {
  const asked = [];
  const table = {
    id: "t1",
    key: "deals",
    label: "Deals",
    titleFieldId: "f_name",
    fields: [{ id: "f_name", key: "name", label: "Name", type: "text", options: {} }, { id: "f_amount", key: "amount", label: "Amount", type: "number", options: {} }]
  };
  const gate = { tableFor: async () => ({ table, tables: [table] }), read: async (_ctx, tableId, how) => (asked.push([tableId, how]), { records: [], page: {} }) };
  const handler = appsRoutes({ gate, homeZone: { currencyOf: async () => null } }).get("GET /api/w/:workspaceSlug/app-data/tables/:key/records").handler;
  return { asked, read: (query) => callRoute(handler, benAsks([], { params: { key: "deals" }, query })) };
}

test("the Data tab's records sort by the field asked, by its key or id, descending only with desc=true", async () => {
  const { asked, read } = recordsRoute();
  await read({ sort: "amount", desc: "true" });
  await read({ sort: "f_amount" });
  await read({ sort: "amount", desc: "yes" });
  await read({ sort: "colour", desc: "true" });
  assert.deepEqual(asked.map(([, how]) => how.sort), [[{ field: "f_amount", desc: true }], [{ field: "f_amount", desc: false }], [{ field: "f_amount", desc: false }], []]);
});

test("the Data tab's records include the put-away ones only with obsolete=true, on the page and size asked", async () => {
  const { asked, read } = recordsRoute();
  await read({ obsolete: "true", page: "3", size: "20" });
  await read({ obsolete: "1" });
  assert.deepEqual(asked, [
    ["t1", { where: null, sort: [], page: { size: 20, number: 3 }, includeObsolete: true }],
    ["t1", { where: null, sort: [], page: { size: 50, number: 1 }, includeObsolete: false }]
  ]);
});

// Restoring a version (POST /:slug/restore): a view's is the views' own, an app's the apps' with whether the person may
// widen what its visitors reach (D-66).
test("restoring a view restores it as a view, and an app as an app with whether the person manages the home", async () => {
  const restored = [];
  const kinds = { notes: "app", board: "view" };
  const appsRuntime = {
    apps: {
      find: async (slug) => ({ id: `id-${slug}`, slug, kind: kinds[slug] }),
      restore: async (actor, appId, versionId, how) => (restored.push(["app", actor.id, appId, versionId, how]), { number: 4 })
    },
    views: { restore: async (actor, appId, versionId) => (restored.push(["view", actor.id, appId, versionId]), { number: 2 }) }
  };
  const restore = appsRoutes(appsRuntime).get("POST /api/w/:workspaceSlug/apps/:slug/restore").handler;
  const answers = [
    await callRoute(restore, benAsks([], { params: { slug: "board" }, body: { versionId: "11" } })),
    await callRoute(restore, benAsks([], { params: { slug: "notes" }, body: { versionId: "12" } })),
    await callRoute(restore, benAsks(OWNER, { params: { slug: "notes" }, body: { versionId: "13" } }))
  ];
  assert.deepEqual(answers.map(({ status, body }) => [status, body.number]), [[200, 2], [200, 4], [200, 4]]);
  assert.deepEqual(restored, [
    ["view", "2", "id-board", "11"],
    ["app", "2", "id-notes", "12", { canManage: false }],
    ["app", "2", "id-notes", "13", { canManage: true }]
  ]);
});

test("updating an app's copy of a view takes the app and the screen from the address, as the person", async () => {
  const updated = [];
  const appsRuntime = {
    apps: { find: async (slug) => ({ id: "a1", slug, kind: "app" }) },
    views: { updateCopy: async (actor, slug, screen) => (updated.push([actor, slug, screen]), { draftVersionId: "8" }) }
  };
  const update = appsRoutes(appsRuntime).get("POST /api/w/:workspaceSlug/apps/:slug/copies/:screen/update").handler;
  const answered = await callRoute(update, benAsks([], { params: { slug: "notes", screen: "week" }, body: { slug: "payroll", screen: "list" } }));
  assert.deepEqual(answered, { status: 200, body: { draftVersionId: "8" } });
  assert.deepEqual(updated, [[{ type: "person", id: "2", name: "Ben" }, "notes", "week"]]);
});

test("pinning apps, by an owner or admin, saves the ids asked for and answers the pins kept", async () => {
  const asked = [];
  const appsRuntime = { apps: { setPins: async (appIds) => (asked.push(appIds), ["a1"]) } };
  const pins = appsRoutes(appsRuntime).get("PUT /api/w/:workspaceSlug/apps/pins").handler;
  assert.deepEqual(await callRoute(pins, benAsks(["workspace.settings.update"], { params: {}, body: { appIds: ["a1", "a_gone"] } })), { status: 200, body: { pins: ["a1"] } });
  assert.deepEqual(asked, [["a1", "a_gone"]]);
});
