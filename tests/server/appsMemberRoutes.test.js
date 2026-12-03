import assert from "node:assert/strict";
import test from "node:test";
import { registerRoutes } from "../../packages/apps/src/server/registerRoutes.js";
import { WEBHOOK_BODY_LIMIT, WebhookError } from "../../packages/apps/src/server/appWebhooks.js";

// Every member sees every app and view and changes every table (D-66): the routes that chose who may
// are gone, so their addresses answer 404 like any address with no route. Every apps route needs
// sign-in, the live stream of table changes too.
function registeredWith(register = (http) => registerRoutes(http, { appsRuntime: {}, notices: {}, streams: new Set() })) {
  const routes = new Map();
  const http = { router: { register: (method, path, options) => routes.set(`${method} ${path}`, options) } };
  register(http);
  return routes;
}
const registered = () => [...registeredWith().keys()];

test("the routes that chose who in the home may see an app or view are gone", () => {
  const routes = registered();
  for (const gone of [
    "GET /api/w/:workspaceSlug/apps/:slug/access",
    "PUT /api/w/:workspaceSlug/apps/:slug/access",
    "PUT /api/w/:workspaceSlug/apps/:slug/share"
  ]) {
    assert.ok(!routes.includes(gone), `${gone} is no route`);
  }
  for (const kept of [
    "POST /api/w/:workspaceSlug/apps/:slug/retire",
    "GET /api/w/:workspaceSlug/apps/retired",
    "POST /api/w/:workspaceSlug/apps/retired/:slug/bring-back",
    "PUT /api/w/:workspaceSlug/apps/builder"
  ]) {
    assert.ok(routes.includes(kept), `${kept} stays`);
  }
});

test("the routes that chose who may change a table, and the people to choose from, are gone", () => {
  const routes = registered();
  for (const gone of ["PUT /api/w/:workspaceSlug/app-data/tables/:key/writers", "GET /api/w/:workspaceSlug/apps-people"]) {
    assert.ok(!routes.includes(gone), `${gone} is no route`);
  }
  for (const kept of [
    "POST /api/w/:workspaceSlug/app-data/tables/:key/records",
    "PATCH /api/w/:workspaceSlug/app-data/tables/:key/records/:id",
    "POST /api/w/:workspaceSlug/app-data/tables/:key/import"
  ]) {
    assert.ok(routes.includes(kept), `${kept} stays`);
  }
});

test("every apps route needs sign-in, and the live stream of table changes too, but an app's webhook", () => {
  const members = registeredWith();
  // Another service calls a webhook (D-213): with no session or CSRF token, only POST, its body up to the limit.
  const hook = { auth: "public", csrfProtection: false, bodyLimit: WEBHOOK_BODY_LIMIT + 1024 };
  assert.deepEqual([...members].filter(([, options]) => options?.auth !== "required"), [["POST /api/hooks/:token", hook]], "every member route needs sign-in");
  assert.deepEqual([...members.keys()].filter((route) => route.includes("/hooks")), ["POST /api/hooks/:token"]);
  assert.deepEqual(members.get("GET /api/w/:workspaceSlug/apps-events"), { auth: "required", contextPolicy: "required", visibility: "workspace_user" });
});

test("a webhook call is answered with its status, a refusal with its words, and a failure without its cause", async () => {
  const handlers = new Map();
  let outcome = null;
  const webhooks = { receive: async (call) => outcome(call) };
  registerRoutes({ router: { register: (method, path, _options, handler) => handlers.set(`${method} ${path}`, handler) } }, { appsRuntime: { webhooks }, notices: {}, streams: new Set() });
  async function call() {
    const answered = {};
    const reply = { code(status) { answered.status = status; return reply; }, send(sent) { answered.body = sent; return reply; } };
    await handlers.get("POST /api/hooks/:token")({ params: { token: "4.seal" }, headers: { "x-request-id": "r" }, body: { a: 1 } }, reply);
    return answered;
  }
  outcome = (given) => ({ statusCode: 202, answer: { received: true, given } });
  assert.deepEqual(await call(), { status: 202, body: { received: true, given: { token: "4.seal", headers: { "x-request-id": "r" }, body: { a: 1 } } } });
  outcome = () => {
    throw new WebhookError(429, "This webhook has taken as many calls as it can for now.", "apps_webhook_busy");
  };
  assert.deepEqual(await call(), { status: 429, body: { error: "This webhook has taken as many calls as it can for now.", code: "apps_webhook_busy" } });
  outcome = () => {
    throw new Error("connection to the database lost at 10.0.0.4");
  };
  assert.deepEqual(await call(), { status: 500, body: { error: "That webhook call didn't go through. Try again.", code: "apps_webhook_failed" } });
});

test("only the home's owners and admins choose the Builder; everyone reads which bot it is", async () => {
  const chosen = [];
  const apps = {
    builder: async () => ({ id: "7", name: "Chef" }),
    setBuilder: async (_actor, botId) => {
      chosen.push(botId);
      return { id: botId, name: "Otto" };
    }
  };
  const handlers = new Map();
  registerRoutes({ router: { register: (method, path, _options, handler) => handlers.set(`${method} ${path}`, handler) } }, { appsRuntime: { apps }, notices: {}, streams: new Set() });
  async function call(key, body, permissions) {
    const answered = {};
    const reply = { code(status) { answered.status = status; return reply; }, send(sent) { answered.body = sent; return reply; } };
    const request = { workspace: { id: "3", slug: "home-3" }, user: { id: "2", displayName: "Ben" }, permissions, body, params: {}, callOptions: async () => ({}) };
    await handlers.get(key)(request, reply);
    return answered;
  }
  const member = await call("PUT /api/w/:workspaceSlug/apps/builder", { botId: "8" }, []);
  assert.deepEqual([member.status, member.body.code], [403, "apps_builder_manage_forbidden"]);
  assert.deepEqual(chosen, [], "a member's request changes nothing");
  const read = await call("GET /api/w/:workspaceSlug/apps/builder", undefined, []);
  assert.deepEqual(read.body, { builder: { id: "7", name: "Chef" }, canManage: false }, "a member reads it, and may not change it");
  const owner = await call("PUT /api/w/:workspaceSlug/apps/builder", { botId: "8" }, ["workspace.settings.update"]);
  assert.equal(owner.status, 200);
  assert.deepEqual(chosen, ["8"]);
});

// Removing an app is the owners' and admins' (D-149): a member's request is refused with why, and changes nothing; an
// owner's goes through. The removal's own rules are proved in appsRemoval.integration.test.js.
test("only the home's owners and admins remove an app; a member is told why", async () => {
  const { createAppRemoval } = await import("../../packages/apps/src/server/appRemoval.js");
  const found = [];
  const apps = { find: async (slug) => (found.push(slug), { id: "a1", slug, name: "Notes", kind: "app" }), notAView: () => {} };
  const withTransaction = async () => {};
  const appRemoval = createAppRemoval({ resources: { apps: { withTransaction }, appJobs: {}, appScripts: {}, auditEvents: {} }, systemContext: () => null, records: {}, apps });
  const handlers = new Map();
  registerRoutes({ router: { register: (method, path, _options, handler) => handlers.set(`${method} ${path}`, handler) } }, { appsRuntime: { appRemoval }, notices: {}, streams: new Set() });
  async function call(permissions) {
    const answered = {};
    const reply = { code(status) { answered.status = status; return reply; }, send(sent) { answered.body = sent; return reply; } };
    const request = { workspace: { id: "3", slug: "home-3" }, user: { id: "2", displayName: "Ben" }, permissions, params: { slug: "notes" }, callOptions: async () => ({}) };
    await handlers.get("POST /api/w/:workspaceSlug/apps/:slug/remove")(request, reply);
    return answered;
  }
  const member = await call([]);
  assert.deepEqual([member.status, member.body.code, member.body.error ?? member.body.message], [403, "apps_remove_forbidden", "Only the home's owners and admins can remove an app."]);
  assert.deepEqual(found, [], "a member's request reads nothing");
  const owner = await call(["workspace.settings.update"]);
  assert.deepEqual([owner.status, owner.body], [200, { removed: "notes" }]);
});

// Has updates (D-162): taking an app's template update is the owners' and admins', as installing is; a member's request
// is refused with why and changes nothing, and the home's list of apps never takes one by itself.
test("only the home's owners and admins take an app's template update, and reading the apps takes none", async () => {
  const taken = [];
  const appsRuntime = {
    takeTemplateUpdate: async (slug) => (taken.push(slug), { updated: true, forked: false }),
    starterApps: { ensure: async () => {} },
    apps: { list: async () => ({ apps: [] }), builder: async () => null }
  };
  const handlers = new Map();
  registerRoutes({ router: { register: (method, path, _options, handler) => handlers.set(`${method} ${path}`, handler) } }, { appsRuntime, notices: {}, streams: new Set() });
  async function call(key, permissions) {
    const answered = {};
    const reply = { code(status) { answered.status = status; return reply; }, send(sent) { answered.body = sent; return reply; } };
    const request = { workspace: { id: "3", slug: "home-3" }, user: { id: "2", displayName: "Ben" }, permissions, params: { slug: "study" }, callOptions: async () => ({}) };
    await handlers.get(key)(request, reply);
    return answered;
  }
  await call("GET /api/w/:workspaceSlug/apps", ["workspace.settings.update"]);
  assert.deepEqual(taken, [], "reading the apps updates nothing");
  const member = await call("POST /api/w/:workspaceSlug/apps/:slug/template-update", []);
  assert.deepEqual([member.status, member.body.code], [403, "apps_template_update_forbidden"]);
  assert.deepEqual(taken, [], "a member's request changes nothing");
  const owner = await call("POST /api/w/:workspaceSlug/apps/:slug/template-update", ["workspace.settings.update"]);
  assert.deepEqual([owner.status ?? 200, owner.body, taken], [200, { updated: true, forked: false }, ["study"]]);
});


// A screen's query, button, card move and link choices run on the app as the server reads it: an app the browser sends
// (`loaded`, its definition, tables and settings, such as its email switch and mailbox) is never taken, so no request
// can switch on what the owners chose (D-137) or a step the save check refuses (D-166, D-167).
test("a screen's query, button, move and link choices never take an app the browser sends", async () => {
  const asked = [];
  const runtime = Object.fromEntries(["query", "action", "move", "linkChoices"].map((name) => [name, async (_ctx, request) => (asked.push([name, request]), {})]));
  const apps = { find: async (slug) => ({ id: "a1", slug }) };
  const handlers = new Map();
  registerRoutes({ router: { register: (method, path, _options, handler) => handlers.set(`${method} ${path}`, handler) } }, { appsRuntime: { runtime, apps }, notices: {}, streams: new Set() });
  const forged = { app: { id: "a1", kind: "app", sending: { email: true, account: "mailbox-1", daily: 100000 } }, definition: { screens: {} }, tables: [], version: { draft: true, id: "9" } };
  for (const route of ["query", "action", "move", "link-choices"]) {
    const reply = { code() { return reply; }, send() { return reply; } };
    const request = { workspace: { id: "3", slug: "home-3" }, user: { id: "2", displayName: "Ben" }, permissions: [], params: { slug: "notes" }, callOptions: async () => ({}),
      body: { screen: "list", path: "content/0/do", loaded: forged } };
    await handlers.get(`POST /api/w/:workspaceSlug/apps/:slug/${route}`)(request, reply);
  }
  assert.deepEqual(asked, ["query", "action", "move", "linkChoices"].map((name) => [name, { screen: "list", path: "content/0/do", slug: "notes" }]));
});

// The ready-made apps' catalogue (D-216): reading what it is and refreshing it from its repository are for whoever runs
// this copy (mercbot.copy-runners) alone. Anyone else, an owner of a home included, and anyone on a copy that names no
// runners, is refused with why, and the catalogue is neither read nor refreshed.
function catalogueRoutes(copyRunners) {
  const asked = [];
  const catalogue = {
    status: async () => (asked.push("status"), { repository: null, commit: null, apps: 3, bundled: true }),
    refresh: async () => (asked.push("refresh"), { state: "bundled" })
  };
  const handlers = new Map();
  const register = (method, path, _options, handler) => handlers.set(`${method} ${path}`, handler);
  registerRoutes({ router: { register } }, { appsRuntime: {}, notices: {}, streams: new Set(), catalogue, copyRunners });
  async function call(key, userId) {
    const answered = {};
    const reply = { code(status) { answered.status = status; return reply; }, send(sent) { answered.body = sent; return reply; } };
    const request = { workspace: { id: "3", slug: "home-3" }, user: { id: userId, displayName: "Ben" }, permissions: ["workspace.settings.update"], params: {}, callOptions: async () => ({}) };
    await handlers.get(key)(request, reply);
    return answered;
  }
  return { call, asked };
}
const CATALOGUE_ROUTES = ["GET /api/w/:workspaceSlug/apps-catalogue", "POST /api/w/:workspaceSlug/apps-catalogue/refresh"];
const RUNNERS_ONLY = { error: "Only whoever runs this copy can see or refresh its ready-made apps.", code: "apps_catalogue_runners_only", params: {} };

test("the apps catalogue's routes refuse a home's owner who doesn't run the copy, reading nothing", async () => {
  const runners = { runsThisCopy: async (userId) => userId === "1" };
  const { call, asked } = catalogueRoutes(runners);
  for (const route of CATALOGUE_ROUTES) assert.deepEqual(await call(route, "2"), { status: 403, body: RUNNERS_ONLY }, route);
  assert.deepEqual(asked, []);
});

test("the apps catalogue's routes refuse everyone on a copy that names no runners", async () => {
  const { call, asked } = catalogueRoutes(null);
  for (const route of CATALOGUE_ROUTES) assert.deepEqual(await call(route, "1"), { status: 403, body: RUNNERS_ONLY }, route);
  assert.deepEqual(asked, []);
});

test("whoever runs the copy reads the apps catalogue and refreshes it", async () => {
  const checked = [];
  const { call, asked } = catalogueRoutes({ runsThisCopy: async (userId) => (checked.push(userId), userId === "1") });
  assert.deepEqual(await call(CATALOGUE_ROUTES[0], "1"), { status: 200, body: { repository: null, commit: null, apps: 3, bundled: true } });
  assert.deepEqual(await call(CATALOGUE_ROUTES[1], "1"), { status: 200, body: { state: "bundled" } });
  assert.deepEqual([asked, checked], [["status", "refresh"], ["1", "1"]]);
});

test("a webhook call that fails for the server's own reason is logged with its cause, and a refusal isn't", async () => {
  const handlers = new Map();
  let outcome = null;
  const webhooks = { receive: async () => outcome() };
  registerRoutes({ router: { register: (method, path, _options, handler) => handlers.set(`${method} ${path}`, handler) } }, { appsRuntime: { webhooks }, notices: {}, streams: new Set() });
  const logged = [];
  const log = { error: (...args) => logged.push(args) };
  const reply = { code() { return reply; }, send() { return reply; } };
  const call = () => handlers.get("POST /api/hooks/:token")({ params: { token: "4.seal" }, headers: {}, body: {}, log }, reply);
  outcome = () => {
    throw new WebhookError(429, "This webhook has taken as many calls as it can for now.", "apps_webhook_busy");
  };
  await call();
  assert.deepEqual(logged, [], "a refusal is the caller's, not the server's");
  const lost = new Error("connection to the database lost at 10.0.0.4");
  outcome = () => {
    throw lost;
  };
  await call();
  assert.deepEqual(logged, [[{ err: lost }, "An app's webhook call failed"]]);
});
