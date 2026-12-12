import assert from "node:assert/strict";
import test from "node:test";
import { registerRoutes as registerAppsRoutes } from "../../packages/apps/src/server/registerRoutes.js";
import { registerRoutes as registerFilesRoutes } from "../../packages/files/src/server/registerRoutes.js";
import { callRoute, registeredRoutes } from "../support/routeStandIn.mjs";

// The home's settings that only its owners and admins choose (workspace.settings.update), refused in the route itself
// before anything is changed, or read beyond the app a route is for: a member is told why with the refusal's code, and an owner's request reaches the
// work. Each route here had no test calling it; the work behind each is proved in its own feature's tests.

const OWNER = ["workspace.settings.update"];

/** The handlers `register` adds, called as Ben, a member (`permissions` []), or an owner: `{ status, body }` as the handler set them. */
function handlersOf(register) {
  const routes = registeredRoutes(register);
  return async function call(key, { params = {}, body = {}, permissions = [] } = {}) {
    const route = routes.get(key);
    assert.ok(route, `${key} is a route`);
    const request = { workspace: { id: "3", slug: "home-3" }, user: { id: "2", displayName: "Ben" }, permissions, params, body, query: {}, callOptions: async () => ({}) };
    // As Fastify's reply starts at 200; the answer's body is only what the handler sent.
    return callRoute(route.handler, request, { status: 200 });
  };
}

/** The apps routes on stand-ins that record each piece of work done (`done`). */
function appsRoutes() {
  const done = [];
  const did = (name, answer = {}) => async (...args) => (done.push(name), typeof answer === "function" ? answer(...args) : answer);
  const appsRuntime = {
    apps: { find: did("find", (slug) => ({ id: "a1", slug, kind: "app" })), notAView: () => {}, setHomeTheme: did("setHomeTheme", "calm"), setAppTheme: did("setAppTheme", "calm") },
    registry: { chooseAccess: did("chooseAccess", { key: "notes" }) },
    scripts: { setEnabled: did("setEnabled", { enabled: false }), sending: { choose: did("chooseSending", { email: false }) }, web: { set: did("setWebAccess", []) } },
    membersAmong: did("membersAmong", new Set(["2"])),
    installTemplate: did("installTemplate", { app: { slug: "study" }, errors: [] }),
    // An install is published at once (D-293).
    publishDraft: did("publishDraft", { number: 1 })
  };
  appsRuntime.apps.setPins = did("setPins", ["a1"]);
  const call = handlersOf((http) => registerAppsRoutes(http, { appsRuntime, notices: {}, streams: new Set() }));
  return { call, done };
}

const APPS_REFUSALS = [
  ["PUT /api/w/:workspaceSlug/app-data/tables/:key/access", { key: "notes" }, { people: ["2"] }, "apps_table_access_forbidden",
    "Only the home's owners and admins can choose who sees a table.", "chooseAccess", { table: { key: "notes" } }],
  ["POST /api/w/:workspaceSlug/apps-templates/:key/install", { key: "study" }, {}, "apps_template_install_forbidden",
    "Only the home's owners and admins can install a template; or ask the Builder.", "installTemplate",
    { app: { slug: "study" }, errors: [], published: true }],
  // The home's pins are one list for everyone in it (D-35, 2026-12-07), which those who may install apps change.
  ["PUT /api/w/:workspaceSlug/apps/pins", {}, { appIds: ["a1"] }, "apps_pins_forbidden",
    "Only the home's owners and admins can pin apps to the sidebar.", "setPins", { pins: ["a1"] }],
  ["PUT /api/w/:workspaceSlug/apps-theme", {}, { theme: "calm" }, "apps_style_manage_forbidden",
    "Only the home's owners and admins can change how apps look.", "setHomeTheme", { theme: "calm" }],
  ["PUT /api/w/:workspaceSlug/apps/:slug/theme", { slug: "notes" }, { theme: "calm" }, "apps_style_manage_forbidden",
    "Only the home's owners and admins can change how apps look.", "setAppTheme", { theme: "calm" }],
  ["PUT /api/w/:workspaceSlug/apps/:slug/sending", { slug: "notes" }, { email: false }, "apps_sending_manage_forbidden",
    "Only the home's owners and admins can choose what an app sends.", "chooseSending", { sending: { email: false } }],
  ["PUT /api/w/:workspaceSlug/apps/:slug/scripts/:key/enabled", { slug: "notes", key: "tidy" }, { enabled: false }, "apps_script_switch_forbidden",
    "Only the home's owners and admins can switch scripts off or on.", "setEnabled", { enabled: false }],
  ["PUT /api/w/:workspaceSlug/apps-web-access", {}, { entries: [] }, "apps_web_access_manage_forbidden",
    "Only the home's owners and admins can choose which addresses scripts may call.", "setWebAccess", { webAccess: [] }]
];

// Each row: the route, its params and body, the member's refusal (code, message), the work an owner's request reaches
// and the owner's whole answer, the stand-in work's result as the route returns it.
for (const [key, params, body, code, error, work, ownerAnswer] of APPS_REFUSALS) {
  test(`${key} refuses a member with ${code} and does nothing, and an owner's request does it`, async () => {
    const { call, done } = appsRoutes();
    const member = await call(key, { params, body });
    assert.deepEqual([member.status, member.body.code, member.body.error], [403, code, error]);
    // A route of one app finds the app first (appRoute: an unknown app is a 404); nothing else is read or changed.
    assert.deepEqual(done, key.includes("/apps/:slug/") ? ["find"] : [], `a member's request doesn't reach ${work}, nor anything else`);
    const owner = await call(key, { params, body, permissions: OWNER });
    assert.deepEqual(owner, { status: 200, body: ownerAnswer });
    assert.deepEqual(done.filter((name) => name === work), [work], `an owner's request reaches ${work} once`);
  });
}

/** The files routes' storage choice on a stand-in storage that records what it was asked. */
function filesRoutes() {
  const done = [];
  const storage = {
    choose: async (homeId, choice) => (done.push(["choose", homeId, choice]), { kind: "mercbot" }),
    cancelMove: async (homeId) => (done.push(["cancelMove", homeId]), { cancelled: true })
  };
  const call = handlersOf((http) => registerFilesRoutes(http, { files: { store: {}, apps: null, storage, pages: {} }, records: null, uploads: null }));
  return { call, done };
}

const STORAGE_REFUSAL = Object.freeze({
  status: 403,
  body: { error: "Only the home's owners and admins can choose where its files are kept.", code: "files_storage_manage_forbidden", params: {} }
});

test("choosing where the home's files are kept refuses a member and changes nothing; an owner's choice reaches the storage", async () => {
  const { call, done } = filesRoutes();
  assert.deepEqual(await call("PUT /api/w/:workspaceSlug/files/storage", { body: { kind: "webdav" } }), STORAGE_REFUSAL);
  assert.deepEqual(done, [], "a member's request reaches nothing");
  const owner = await call("PUT /api/w/:workspaceSlug/files/storage", { body: { kind: "mercbot" }, permissions: OWNER });
  assert.deepEqual(owner, { status: 200, body: { kind: "mercbot" } });
  assert.deepEqual(done, [["choose", "3", { kind: "mercbot" }]]);
});

test("cancelling the files' move to other storage refuses a member and cancels nothing; an owner's cancels it", async () => {
  const { call, done } = filesRoutes();
  assert.deepEqual(await call("DELETE /api/w/:workspaceSlug/files/storage/move"), STORAGE_REFUSAL);
  assert.deepEqual(done, [], "a member's request reaches nothing");
  const owner = await call("DELETE /api/w/:workspaceSlug/files/storage/move", { permissions: OWNER });
  assert.deepEqual(owner, { status: 200, body: { cancelled: true } });
  assert.deepEqual(done, [["cancelMove", "3"]]);
});
