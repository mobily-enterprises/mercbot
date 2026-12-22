import assert from "node:assert/strict";
import test from "node:test";
import { createAppRemoval } from "../../packages/apps/src/server/appRemoval.js";
import { refuseBodyType, registerRoutes } from "../../packages/apps/src/server/registerRoutes.js";
import { WEBHOOK_BODY_LIMIT, WebhookError } from "../../packages/apps/src/server/appWebhooks.js";
import { BUNDLED_TEMPLATES, __testables, templateVersionOf, useTemplate } from "../../packages/apps/src/server/templates.js";
import { QUIET_CATALOGUE } from "../support/quietCatalogue.mjs";
import { callRoute, registeredRoutes } from "../support/routeStandIn.mjs";

// Every member sees every app and view and changes every table (D-66): the routes that chose who may
// are gone, so their addresses answer 404 like any address with no route. Every apps route needs
// sign-in, the live stream of table changes too.
/** The apps routes registered on `appsRuntime` (none of its parts, unless a test gives them) and `catalogue`. */
const appsRoutes = (appsRuntime = {}, catalogue = QUIET_CATALOGUE) =>
  registeredRoutes((http) => registerRoutes(http, { appsRuntime, notices: {}, streams: new Set(), catalogue }));
const registered = () => [...appsRoutes().keys()];
/** A request of member 2 (Ben) in home 3, with `permissions`, as the routes read it. */
const benAsks = (permissions, more = {}) => ({ workspace: { id: "3", slug: "home-3" }, user: { id: "2", displayName: "Ben" }, permissions, callOptions: async () => ({}), ...more });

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

test("every apps route needs sign-in, and the live stream of table changes too, but an app's webhook and a calendar's notices", () => {
  const members = new Map([...appsRoutes()].map(([route, { meta }]) => [route, meta]));
  // Another service calls a webhook (D-213): with no session or CSRF token, only POST, its body up to the limit.
  const hook = { auth: "public", csrfProtection: false, bodyLimit: WEBHOOK_BODY_LIMIT + 1024 };
  // A linked calendar's notices come to the layers' address alike (D-254).
  const open = [["POST /api/hooks/:token", hook], ["POST /api/hooks/layers/:token", hook]];
  assert.deepEqual([...members].filter(([, options]) => options?.auth !== "required"), open, "every member route needs sign-in");
  assert.deepEqual([...members.keys()].filter((route) => route.includes("/hooks")), ["POST /api/hooks/:token", "POST /api/hooks/layers/:token"]);
  assert.deepEqual(members.get("GET /api/w/:workspaceSlug/apps-events"), { auth: "required", contextPolicy: "required", visibility: "workspace_user" });
});

// Microsoft Graph checks an Outlook calendar's address before it sends notices (D-246): a POST with `validationToken`
// and an empty text/plain body, answered with the code as plain text. Only the address's own check answers it, and no
// call is recorded; any other text/plain call is still refused before its body is read.
// A linked calendar's notices (D-254): an address the server sealed brings its turn forward (202), any other is 404;
// Microsoft's check of the address has its code back as plain text, nothing changed.
test("a calendar's notice at the layers' address brings its turn forward, and Microsoft's check has its code back", async () => {
  const handlers = new Map();
  const nudged = [];
  const layerSchedule = {
    listening: async (token) => (token === "4.9.seal" ? { workspaceId: "4", calendarId: "9" } : null),
    notice: async (token) => (token === "4.9.seal" ? (nudged.push(token), true) : false)
  };
  registerRoutes({ router: { register: (method, path, _options, handler) => handlers.set(`${method} ${path}`, handler) } }, { appsRuntime: { layerSchedule }, notices: {}, streams: new Set(), catalogue: QUIET_CATALOGUE });
  const call = async (token, query = {}) => {
    const answered = {};
    const reply = {
      code(status) { answered.status = status; return reply; },
      header(name, value) { (answered.headers ||= {})[name] = value; return reply; },
      send(sent) { answered.body = sent; return reply; }
    };
    await handlers.get("POST /api/hooks/layers/:token")({ params: { token }, query, headers: {}, body: "" }, reply);
    return answered;
  };
  assert.deepEqual(await call("4.9.seal"), { status: 202, body: {} });
  assert.deepEqual(nudged, ["4.9.seal"]);
  const missing = { status: 404, body: { error: "There is no calendar at this address.", code: "apps_layer_hook_missing" } };
  assert.deepEqual(await call("4.9.forged"), missing);
  assert.deepEqual(await call("4.9.seal", { validationToken: "Validation: 1" }), {
    status: 200, headers: { "content-type": "text/plain; charset=utf-8", "x-content-type-options": "nosniff" }, body: "Validation: 1"
  });
  assert.deepEqual(await call("4.9.forged", { validationToken: "Validation: 1" }), missing);
  // A code is something to send back, up to 1,024 characters: none, or a longer one, is no check of this address.
  assert.deepEqual((await call("4.9.seal", { validationToken: "x".repeat(1024) })).body, "x".repeat(1024));
  assert.deepEqual(await call("4.9.seal", { validationToken: "" }), missing);
  assert.deepEqual(await call("4.9.seal", { validationToken: "x".repeat(1025) }), missing);
  assert.deepEqual(nudged, ["4.9.seal"], "a check nudges nothing");
});

// A notice the server fails to take (its database unreachable) is answered as an app's webhook call is: 500 without its
// cause, which the server's log keeps; the provider tries again later.
test("a calendar's notice the server fails to take is answered without its cause, which is logged", async () => {
  const lost = new Error("connection to the database lost at 10.0.0.4");
  const layerSchedule = { listening: async () => ({ workspaceId: "4", calendarId: "9" }), notice: async () => { throw lost; } };
  const hook = appsRoutes({ layerSchedule }).get("POST /api/hooks/layers/:token").handler;
  const logged = [];
  const answered = await callRoute(hook, { params: { token: "4.9.seal" }, query: {}, headers: {}, body: "", log: { error: (...args) => logged.push(args) } });
  assert.deepEqual(answered, { status: 500, body: { error: "That notice didn't go through. Try again.", code: "apps_layer_hook_failed" } });
  assert.deepEqual(logged, [[{ err: lost }, "A linked calendar's notice failed"]]);
});

test("Microsoft's check of a webhook address is answered with its code as plain text, and nothing else of its kind gets through", async () => {
  const handlers = new Map();
  const checked = [];
  const webhooks = {
    receive: async () => assert.fail("a check is no call"),
    echoCheck: async (token, code) => {
      checked.push([token, code]);
      if (code === "refused") throw new WebhookError(404, "There is no webhook at this address.", "apps_webhook_missing");
      return code;
    }
  };
  registerRoutes({ router: { register: (method, path, _options, handler) => handlers.set(`${method} ${path}`, handler) } }, { appsRuntime: { webhooks }, notices: {}, streams: new Set(), catalogue: QUIET_CATALOGUE });
  const answered = {};
  const reply = {
    code(status) { answered.status = status; return reply; },
    header(name, value) { (answered.headers ||= {})[name] = value; return reply; },
    send(sent) { answered.body = sent; return reply; }
  };
  await handlers.get("POST /api/hooks/:token")({ params: { token: "4.seal" }, query: { validationToken: "Validation: Token 1" }, headers: { "content-type": "text/plain; charset=utf-8" }, body: "" }, reply);
  assert.deepEqual(answered, { status: 200, headers: { "content-type": "text/plain; charset=utf-8", "x-content-type-options": "nosniff" }, body: "Validation: Token 1" });
  assert.deepEqual(checked, [["4.seal", "Validation: Token 1"]]);
  const refusal = {};
  const refusing = { code(status) { refusal.status = status; return refusing; }, header() { return refusing; }, send(sent) { refusal.body = sent; return refusing; } };
  await handlers.get("POST /api/hooks/:token")({ params: { token: "4.seal" }, query: { validationToken: "refused" }, headers: {}, body: "" }, refusing);
  assert.deepEqual(refusal, { status: 404, body: { error: "There is no webhook at this address.", code: "apps_webhook_missing" } });

  // The body-type guard lets the check's text/plain through, and still refuses any other text/plain call.
  let guard = null;
  refuseBodyType({ addHook: (_name, hook) => { guard = hook; } });
  const sent = {};
  const guardReply = { code(status) { sent.status = status; return guardReply; }, send(body) { sent.body = body; return guardReply; } };
  const plain = { method: "POST", routeOptions: { url: "/api/hooks/:token" }, headers: { "content-type": "text/plain; charset=utf-8" } };
  await guard({ ...plain, query: { validationToken: "x" } }, guardReply);
  assert.deepEqual(sent, {}, "the check goes on to the route");
  await guard({ ...plain, query: {} }, guardReply);
  assert.deepEqual(sent, { status: 415, body: { error: "A webhook takes a JSON body (application/json), or none: this call's is text/plain.", code: "apps_webhook_json_only" } });
});

test("a webhook call is answered with its status, a refusal with its words, and a failure without its cause", async () => {
  let outcome = null;
  const webhooks = { receive: async (call) => outcome(call) };
  const hook = appsRoutes({ webhooks }).get("POST /api/hooks/:token").handler;
  const call = () => callRoute(hook, { params: { token: "4.seal" }, headers: { "x-request-id": "r" }, body: { a: 1 } });
  outcome = (given) => ({ statusCode: 202, answer: { received: true, given } });
  assert.deepEqual(await call(), { status: 202, body: { received: true, given: { token: "4.seal", headers: { "x-request-id": "r" }, body: { a: 1 } } } });
  outcome = () => {
    throw new WebhookError(429, "This webhook takes at most 60 calls a minute and 2,000 a day: send this call again later.", "apps_webhook_busy");
  };
  assert.deepEqual(await call(), { status: 429, body: { error: "This webhook takes at most 60 calls a minute and 2,000 a day: send this call again later.", code: "apps_webhook_busy" } });
  outcome = () => {
    throw new Error("connection to the database lost at 10.0.0.4");
  };
  assert.deepEqual(await call(), { status: 500, body: { error: "That webhook call didn't go through. Try again.", code: "apps_webhook_failed" } });
});

test("only the home's owners and admins choose the Builder; everyone reads which bot it is, and whether it's the main bot", async () => {
  const chosen = [];
  const apps = {
    // As BotApp Center reads it: whether it's the home's main bot too, whose Create an app opens Making apps (19 Dec 2026).
    builderShown: async () => ({ id: "7", name: "Chef", main: true }),
    setBuilder: async (_actor, botId) => {
      chosen.push(botId);
      return { id: botId, name: "Otto" };
    }
  };
  const routes = appsRoutes({ apps });
  const call = (key, body, permissions) => callRoute(routes.get(key).handler, benAsks(permissions, { body, params: {} }));
  const member = await call("PUT /api/w/:workspaceSlug/apps/builder", { botId: "8" }, []);
  assert.deepEqual([member.status, member.body], [403, { error: "Only the home's owners and admins can choose the Builder.", code: "apps_builder_manage_forbidden", params: {} }]);
  assert.deepEqual(chosen, [], "a member's request changes nothing");
  const read = await call("GET /api/w/:workspaceSlug/apps/builder", undefined, []);
  assert.deepEqual(read.body, { builder: { id: "7", name: "Chef", main: true }, canManage: false }, "a member reads it, and may not change it");
  const owner = await call("PUT /api/w/:workspaceSlug/apps/builder", { botId: "8" }, ["workspace.settings.update"]);
  assert.deepEqual([owner.status, owner.body], [200, { builder: { id: "8", name: "Otto" } }], "the Builder as setBuilder answers it");
  assert.deepEqual(chosen, ["8"]);
});

// Removing an app is the owners' and admins' (D-149): a member's request is refused with why, and changes nothing; an
// owner's goes through. The removal's own rules are proved in appsRemoval.integration.test.js.
test("only the home's owners and admins remove an app; a member is told why", async () => {
  const found = [];
  const apps = { find: async (slug) => (found.push(slug), { id: "a1", slug, name: "Notes", kind: "app" }), notAView: () => {} };
  const withTransaction = async () => {};
  const appRemoval = createAppRemoval({ resources: { apps: { withTransaction }, appJobs: {}, appScripts: {}, auditEvents: {} }, systemContext: () => null, records: {}, apps });
  const remove = appsRoutes({ appRemoval }).get("POST /api/w/:workspaceSlug/apps/:slug/remove").handler;
  const call = (permissions) => callRoute(remove, benAsks(permissions, { params: { slug: "notes" } }));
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
    apps: { list: async () => ({ apps: [] }), find: async (slug) => ({ slug, templateKey: "study" }), builderShown: async () => null }
  };
  const routes = appsRoutes(appsRuntime);
  const call = (key, permissions) => callRoute(routes.get(key).handler, benAsks(permissions, { params: { slug: "study" } }));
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
  const routes = appsRoutes({ runtime, apps });
  const forged = { app: { id: "a1", kind: "app", sending: { email: true, account: "mailbox-1", daily: 100000 } }, definition: { screens: {} }, tables: [], version: { draft: true, id: "9" } };
  for (const route of ["query", "action", "move", "link-choices"]) {
    await callRoute(routes.get(`POST /api/w/:workspaceSlug/apps/:slug/${route}`).handler, benAsks([], { params: { slug: "notes" }, body: { screen: "list", path: "content/0/do", loaded: forged } }));
  }
  assert.deepEqual(asked, ["query", "action", "move", "linkChoices"].map((name) => [name, { screen: "list", path: "content/0/do", slug: "notes" }]));
});

// Update all (D-221): every app in the home whose template has a newer version takes it, one after another, as
// Has updates does for one. Only owners and admins; a fork is left out, and an update that fails says why while the
// others go on. Opening the apps list asks the BotApps repository about each app made from a template, never waiting;
// updating waits for it (`read`, the repository's answer, a stand-in). Check for updates reads it again (`check`, D-248);
// `catalogue` replaces any of the stand-in's parts.
function updateAllRoutes(listed, take, read = () => {}, known = () => true, catalogueParts = {}) {
  const taken = [];
  const checked = [];
  const asked = [];
  const freshened = [];
  const listedWith = [];
  const appsRuntime = {
    takeTemplateUpdate: async (slug, _actor, _options, how) => (taken.push(slug), asked.push(how), take(slug)),
    starterApps: { ensure: async () => {} },
    apps: {
      list: async (how) => (listedWith.push(how), { apps: listed }),
      find: async (slug) => listed.find((app) => app.slug === slug),
      builderShown: async () => null,
      // An app's own page (GET /apps/:slug), and the gallery's apps in this home.
      get: async (slug) => ({ app: listed.find((app) => app.slug === slug), version: "live", definition: { home: "main", screens: {} }, tables: [] }),
      themeOf: async () => ({}),
      templateApps: async () => new Map()
    },
    gate: { canReach: async () => true },
    scripts: { functionCode: async () => null },
    views: { copyUpdates: async () => [] },
    homePeople: async () => [],
    homeZone: { zoneOf: async () => "UTC", currencyOf: async () => null },
    appBots: { botFor: async () => null, chatNews: async () => null },
    // A copy that sends no proposals to BotApps (D-300).
    proposalOf: async () => ({ canPropose: false, proposal: null }),
    registry: { loadTables: async () => [] },
    templateSummaries: () => []
  };
  const catalogue = {
    freshen: async (keys) => { freshened.push(...keys); read(keys); },
    freshenGallery: async () => freshened.push("the gallery's list"),
    known,
    checks: () => true,
    check: async (keys) => { checked.push(...keys); await read(keys); },
    ...catalogueParts
  };
  const routes = appsRoutes(appsRuntime, catalogue);
  const call = (key, permissions, params = {}, sent = undefined) => callRoute(routes.get(key).handler, benAsks(permissions, { params, body: sent }));
  return { call, taken, freshened, asked, listedWith, checked };
}
// Two apps whose templates have no version here (a key no template has) show no update; study and learn_to_program
// carry an old version, so each has one.
const APP = (slug, templateKey, extra = {}) => ({ id: slug, slug, name: slug, templateKey, templateVersion: "old", ...extra });
const UPDATE_ALL = "POST /api/w/:workspaceSlug/apps/template-update-all";

test("Update all is the owners' and admins': a member is refused with why, and nothing is updated", async () => {
  const { call, taken } = updateAllRoutes([APP("study", "study")], () => ({ updated: true, forked: false }));
  const member = await call(UPDATE_ALL, []);
  assert.deepEqual([member.status, member.body.code], [403, "apps_template_update_forbidden"]);
  assert.deepEqual(taken, []);
});

test("a member's update or Update all is refused before the app or the BotApps repository is read", async () => {
  const { call, taken, freshened } = updateAllRoutes([APP("study", "study")], () => ({ updated: true, forked: false }));
  const one = await call("POST /api/w/:workspaceSlug/apps/:slug/template-update", [], { slug: "study" });
  const all = await call(UPDATE_ALL, []);
  assert.deepEqual([one.status, all.status, freshened, taken], [403, 403, [], []]);
});

test("Update all takes every app's template update, leaves a fork out, and says why one that fails didn't", async () => {
  const listed = [APP("study", "study"), APP("learn", "learn_to_program"), APP("mine", "study", { forked: true }), APP("own", null), APP("gone", "no_such_template")];
  const { call, taken, asked } = updateAllRoutes(listed, (slug) => {
    if (slug === "learn") throw new Error("Its update doesn't fit this home's tables.");
    return { updated: true, forked: false };
  });
  const owner = await call(UPDATE_ALL, ["workspace.settings.update"]);
  assert.equal(owner.status ?? 200, 200);
  assert.deepEqual(owner.body.results, [
    { slug: "study", name: "study", updated: true, forked: false },
    { slug: "learn", name: "learn", updated: false, problem: "Its update doesn't fit this home's tables." }
  ]);
  assert.deepEqual(taken, ["study", "learn"], "the fork, the app of its own and the unknown template are left out");
  assert.equal(owner.body.remaining, 0);
  // A failed one is named, not handed to the Builder (AI work); its own Has updates does that (D-221).
  assert.deepEqual(asked, [{ handOff: false }, { handOff: false }]);
});

// Each round reads the home's apps once, as the apps list does, but without the person's pins, which it never uses.
test("Update all reads the home's apps without the person's pins", async () => {
  const { call, listedWith } = updateAllRoutes([APP("study", "study")], () => ({ updated: true }));
  await call(UPDATE_ALL, ["workspace.settings.update"]);
  assert.deepEqual(listedWith, [{ withPins: false }]);
});

// A home's every app can take minutes, longer than a proxy waits for one answer: each request updates apps for about
// 20 seconds, says how many are left, and the next request leaves out the ones already tried (a failed one keeps its
// update, so it would otherwise be tried again and again).
test("Update all works in rounds of about 20 seconds, each leaving out the apps already tried", async (context) => {
  context.mock.timers.enable({ apis: ["Date"] });
  const listed = ["a", "b", "c", "d"].map((slug) => APP(slug, "study"));
  const { call, taken } = updateAllRoutes(listed, (slug) => {
    context.mock.timers.tick(8000);
    return slug === "b" ? { updated: false, failed: true } : { updated: true };
  });
  const first = await call(UPDATE_ALL, ["workspace.settings.update"]);
  assert.deepEqual([first.body.results.map((result) => result.slug), first.body.remaining], [["a", "b", "c"], 1]);
  const second = await call(UPDATE_ALL, ["workspace.settings.update"], {}, { tried: ["a", "b", "c"] });
  assert.deepEqual([second.body.results.map((result) => result.slug), second.body.remaining], [["d"], 0]);
  assert.deepEqual(taken, ["a", "b", "c", "d"], "each app tried once, the failed one too");
});

// On a server just started after the repository changed many apps, reading and checking them can take half a minute:
// that wait is part of the round's 20 seconds, so one answer stays well inside what a proxy waits for.
test("Update all's 20 seconds include waiting for the repository", async (context) => {
  context.mock.timers.enable({ apis: ["Date"] });
  const listed = ["a", "b", "c", "d"].map((slug) => APP(slug, "study"));
  const { call } = updateAllRoutes(listed, () => (context.mock.timers.tick(8000), { updated: true }), () => context.mock.timers.tick(15_000));
  const first = await call(UPDATE_ALL, ["workspace.settings.update"]);
  assert.deepEqual([first.body.results.map((result) => result.slug), first.body.remaining], [["a"], 3]);
});

test("opening the apps list asks the repository about each app made from a template, and updates none", async () => {
  const { call, taken, freshened } = updateAllRoutes([APP("study", "study"), APP("own", null)], () => ({ updated: true }));
  await call("GET /api/w/:workspaceSlug/apps", ["workspace.settings.update"]);
  assert.deepEqual([freshened, taken], [["study"], []]);
});

// Until this server has read an app's version from the repository, it can't tell whether the app is behind: an app
// already on the repository's newer version would show Has updates back to the version this server shipped with.
test("the apps list offers an app's update only once this server has read the app from the repository", async () => {
  let read = false;
  const { call } = updateAllRoutes([APP("study", "study")], () => ({ updated: true }), () => {}, (key) => key === "study" && read);
  const before = await call("GET /api/w/:workspaceSlug/apps", ["workspace.settings.update"]);
  read = true;
  const after = await call("GET /api/w/:workspaceSlug/apps", ["workspace.settings.update"]);
  assert.deepEqual([before.body.apps[0].templateUpdate, after.body.apps[0].templateUpdate], [false, true]);
});

test("opening an app asks the repository about its template, and offers its update only once this server has read it", async () => {
  let read = false;
  const { call, freshened } = updateAllRoutes([APP("study", "study")], () => ({ updated: true }), () => {}, (key) => key === "study" && read);
  const before = await call("GET /api/w/:workspaceSlug/apps/:slug", ["workspace.settings.update"], { slug: "study" });
  read = true;
  const after = await call("GET /api/w/:workspaceSlug/apps/:slug", ["workspace.settings.update"], { slug: "study" });
  assert.deepEqual([freshened, before.body.app.templateUpdate, after.body.app.templateUpdate], [["study", "study"], false, true]);
});

test("opening the Templates gallery asks the repository for its list of apps", async () => {
  const { call, freshened } = updateAllRoutes([], () => ({ updated: true }));
  const gallery = await call("GET /api/w/:workspaceSlug/apps-templates", ["workspace.settings.update"]);
  assert.deepEqual([gallery.status, freshened], [200, ["the gallery's list"]]);
});

// A server just started has only the apps it shipped with until it reads the repository: an app already on the
// repository's newer version would show an update back to the shipped one. Updating waits for the repository first.
test("updating waits for the repository's version of each app first, so an app already on it never goes back", async (context) => {
  const { TEMPLATES } = __testables;
  context.after(() => TEMPLATES.splice(0, TEMPLATES.length, ...BUNDLED_TEMPLATES));
  const study = structuredClone(BUNDLED_TEMPLATES.find((template) => template.key === "study"));
  study.definition = { ...study.definition, brief: "Study, as the repository has it." };
  const onIt = APP("study", "study", { templateVersion: templateVersionOf(study) });
  const fromRepository = (keys) => keys.includes("study") && useTemplate(study);
  const all = updateAllRoutes([onIt], () => ({ updated: true }), fromRepository);
  const owner = await all.call(UPDATE_ALL, ["workspace.settings.update"]);
  assert.deepEqual([owner.body.results, all.taken], [[], []], "nothing to update: it is on the repository's version");

  TEMPLATES.splice(0, TEMPLATES.length, ...BUNDLED_TEMPLATES);
  const order = [];
  const one = updateAllRoutes([onIt], () => (order.push("update"), { updated: false }), (keys) => order.push(`read ${keys}`));
  await one.call("POST /api/w/:workspaceSlug/apps/:slug/template-update", ["workspace.settings.update"], { slug: "study" });
  assert.deepEqual(order, ["read study", "update"]);
});

const CHECK = "POST /api/w/:workspaceSlug/apps/template-check";

// Check for updates (D-248): it changes nothing, so anyone in the home may ask.
test("any member can check for updates: each app made from a template is read again, and the answer names those with one", async () => {
  const listed = [APP("study", "study"), APP("learn", "learn_to_program"), APP("again", "study"), APP("own", null), APP("gone", "no_such_template")];
  const { call, checked, taken } = updateAllRoutes(listed, () => ({ updated: true }));
  const member = await call(CHECK, []);
  assert.deepEqual(member, {
    status: 200,
    body: { checked: true, finished: true, updates: [{ slug: "study", name: "study" }, { slug: "learn", name: "learn" }, { slug: "again", name: "again" }] }
  });
  assert.deepEqual([checked, taken], [["study", "learn_to_program", "no_such_template"], []]);
});

// The quality pass (6 Dec): a repository that didn't answer was "Everything is up to date". The apps whose template
// couldn't be read are named, so the page says they weren't checked; an app the check read isn't among them.
test("Check for updates names the apps it couldn't ask the repository about, beside the updates it found", async () => {
  const listed = [APP("study", "study"), APP("learn", "learn_to_program"), APP("own", null)];
  const { call } = updateAllRoutes(listed, () => ({ updated: true }), () => {}, () => true, { check: async () => ["learn_to_program"] });
  assert.deepEqual(await call(CHECK, []), {
    status: 200,
    body: { checked: true, finished: true, updates: [{ slug: "study", name: "study" }, { slug: "learn", name: "learn" }], unreached: [{ slug: "learn", name: "learn" }] }
  });
});

// A slow repository never holds the request past what a proxy waits: after 20 seconds, as Update all's round, the answer
// is what this server knows, and the reads go on.
test("Check for updates answers after 20 seconds with what it knows, while the repository is still being read", async (context) => {
  context.mock.timers.enable({ apis: ["setTimeout"] });
  const slow = new Promise(() => {});
  const { call } = updateAllRoutes([APP("study", "study")], () => ({ updated: true }), () => slow);
  const answered = call(CHECK, []);
  await new Promise((resolve) => setImmediate(resolve));
  context.mock.timers.tick(20_000);
  assert.deepEqual(await answered, { status: 200, body: { checked: true, finished: false, updates: [{ slug: "study", name: "study" }] } });
});

// Its cost (D-248): the home's apps read once, and the repository asked once a template, so 120 apps made from 60
// templates cost the one list and 60 reads, as 4 apps from 2 cost the one list and 2.
test("Check for updates reads the home's apps once and asks the repository once a template, however many apps", async () => {
  const costs = [];
  for (const [apps, templates] of [[4, 2], [120, 60]]) {
    const listed = Array.from({ length: apps }, (_, n) => APP(`app_${n}`, `template_${n % templates}`));
    const { call, checked, listedWith } = updateAllRoutes(listed, () => ({ updated: true }));
    const answered = await call(CHECK, []);
    costs.push([answered.body.updates.length, listedWith.length, checked.length, new Set(checked).size]);
  }
  assert.deepEqual(costs, [[0, 1, 2, 2], [0, 1, 60, 60]]);
});

test("Check for updates takes one request each 30 seconds from an address", () => {
  const routes = appsRoutes();
  assert.deepEqual(routes.get(CHECK).meta, { auth: "required", contextPolicy: "required", visibility: "workspace_user", rateLimit: { max: 1, timeWindow: "30 seconds" } });
});

// Publishing and taking template updates each run the app's saved tests first, up to a minute of the server's work
// (D-175): 10 requests a minute from an address, past which JSKIT's limiter answers 429 (its wiring is proved once in
// appsPublishLimits.integration.test.js).
test("publishing and taking template updates take 10 requests a minute from an address", () => {
  const routes = appsRoutes();
  const testsFirst = { auth: "required", contextPolicy: "required", visibility: "workspace_user", rateLimit: { max: 10, timeWindow: "1 minute" } };
  for (const key of [
    "POST /api/w/:workspaceSlug/apps/:slug/publish",
    "POST /api/w/:workspaceSlug/apps/:slug/template-update",
    "POST /api/w/:workspaceSlug/apps/template-update-all"
  ]) {
    assert.deepEqual(routes.get(key)?.meta, testsFirst, key);
  }
});

test("a copy with no BotApps repository answers there is nothing to check, and reads nothing", async () => {
  const { call, checked, listedWith } = updateAllRoutes([APP("study", "study")], () => ({ updated: true }), () => {}, () => true, { checks: () => false });
  assert.deepEqual([await call(CHECK, []), checked, listedWith], [{ status: 200, body: { checked: false } }, [], []]);
});

// The page offers Check for updates only where there is a repository to check.
test("the apps list says whether there is a BotApps repository to check", async () => {
  const named = updateAllRoutes([], () => ({ updated: true }));
  const none = updateAllRoutes([], () => ({ updated: true }), () => {}, () => true, { checks: () => false });
  const lists = [await named.call("GET /api/w/:workspaceSlug/apps", []), await none.call("GET /api/w/:workspaceSlug/apps", [])];
  assert.deepEqual(lists.map((list) => list.body.checksUpdates), [true, false]);
});

test("the apps catalogue's timer routes are gone: each app is read when it is opened", () => {
  for (const gone of ["GET /api/w/:workspaceSlug/apps-catalogue", "POST /api/w/:workspaceSlug/apps-catalogue/refresh"]) {
    assert.ok(!registered().includes(gone), gone);
  }
});

// A failure of the server's own carries no code of its own to the caller (a database's, a missing secret's): it answers
// with the route's code and words, and the log keeps the cause.
test("a webhook call that fails for the server's own reason answers with the route's own code, never the error's", async () => {
  let thrown = null;
  const webhooks = { receive: async () => { throw thrown; } };
  const hook = appsRoutes({ webhooks }).get("POST /api/hooks/:token").handler;
  const logged = [];
  const call = () => callRoute(hook, { params: { token: "4.seal" }, headers: {}, body: {}, log: { error: (...args) => logged.push(args) } });
  const failed = { status: 500, body: { error: "That webhook call didn't go through. Try again.", code: "apps_webhook_failed" } };
  const refusedConnection = Object.assign(new Error("connect ECONNREFUSED 10.0.0.4:5432"), { code: "ECONNREFUSED" });
  thrown = refusedConnection;
  assert.deepEqual(await call(), failed);
  const unavailable = new WebhookError(503, "Webhooks can't be reached on this server right now.", "apps_webhooks_unavailable");
  thrown = unavailable;
  assert.deepEqual(await call(), failed);
  assert.deepEqual(logged, [[{ err: refusedConnection }, "An app's webhook call failed"], [{ err: unavailable }, "An app's webhook call failed"]], "each cause is logged");
});

test("a webhook call that fails for the server's own reason is logged with its cause, and a refusal isn't", async () => {
  let outcome = null;
  const webhooks = { receive: async () => outcome() };
  const hook = appsRoutes({ webhooks }).get("POST /api/hooks/:token").handler;
  const logged = [];
  const log = { error: (...args) => logged.push(args) };
  const call = () => callRoute(hook, { params: { token: "4.seal" }, headers: {}, body: {}, log });
  outcome = () => {
    throw new WebhookError(429, "This webhook takes at most 60 calls a minute and 2,000 a day: send this call again later.", "apps_webhook_busy");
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
