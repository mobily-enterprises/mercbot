import assert from "node:assert/strict";
import test from "node:test";
import { createAppProposals } from "../../packages/apps/src/server/appProposals.js";
import { registerProposalRoutes } from "../../packages/apps/src/server/proposalRoutes.js";
import { BUNDLED_TEMPLATES } from "../../packages/apps/src/server/templates.js";
import { GateError } from "../../packages/apps/src/server/validate.js";
import { callRoute, registeredRoutes } from "../support/routeStandIn.mjs";

// Proposing an app to BotApps (D-300): owners and admins only, decided before anything is read; a description of at least
// a sentence; a copy that can send; the design checked as the repository's commit checks it, nothing sent with a problem;
// then the copy's provider, whose answer is the link, written in the home's Activity. The app's design, the home's
// Activity and the provider are stand-ins recording what they were asked; the export itself is proved in
// appAsTemplate.integration.test.js, the check in appProposalChecks.test.js.

const PROPOSE = "POST /api/w/:workspaceSlug/apps/:slug/propose";
const PREVIEW = "GET /api/w/:workspaceSlug/apps/:slug/propose/preview";
const DESCRIPTION = "Adds a list of shops, so each item says where it's bought.";
const URL = "https://github.com/mobily-enterprises/mercbot-botapps/pull/12";
const TEMPLATE = Object.freeze(structuredClone(BUNDLED_TEMPLATES.find((template) => template.key === "shopping_list")));
const EXPORT = Object.freeze({ template: TEMPLATE, kind: "improvement", improves: "shopping_list" });
const OWNER = ["workspace.settings.update"];

/** Its scripts' tests as the stand-in sandbox runs them: each passes, unless its name is in `failing`. */
const scriptChecks = (failing = []) => ({
  checkScript: () => ({ errors: [] }),
  runTests: async (script) => (script.tests || []).map((entry) => ({ name: entry.name, passed: !failing.includes(entry.name) }))
});

/**
 * The propose routes on a stand-in home: `done` lists what was read, sent and written, in order; `provider` is the copy's
 * (null for none) and `failing` the scripts' tests that fail.
 */
function proposing({ provider = async () => ({ url: URL, number: 12 }), failing = [], kind = "app" } = {}) {
  const done = [];
  const auditEvents = {
    create: async (entry, options) => done.push(["audit", entry, options.returning]),
    query: async (query) => (done.push(["read", query]), { records: [] })
  };
  const apps = { find: async (slug) => (done.push(["find", slug]), { id: "40", slug, kind }) };
  const appAsTemplate = async (options, slug) => (done.push(["export", slug]), structuredClone(EXPORT));
  const proposals = provider && { propose: async (proposal, context) => (done.push(["propose", proposal, context]), provider()) };
  const runtime = createAppProposals({ auditEvents, apps, appAsTemplate, scriptChecks: scriptChecks(failing), knowsBot: () => true, proposals, version: "0.2.0" });
  const appsRuntime = { proposeApp: runtime.propose, proposalPreview: runtime.preview };
  const routes = registeredRoutes((http) => registerProposalRoutes(http, { appsRuntime }));
  /** The route `key` called as Ben, an owner (`permissions`), with `body`. */
  const call = (key, { body = { description: DESCRIPTION }, permissions = OWNER } = {}) => callRoute(routes.get(key).handler, {
    workspace: { id: "3", slug: "home-3", name: "The Smiths" },
    user: { id: "2", displayName: "Ben", email: "ben@example.com" },
    permissions,
    params: { slug: "shopping" },
    body,
    query: {},
    callOptions: async () => ({ home: "3" })
  });
  return { call, done, runtime };
}

/** What a refusal the route throws is answered with (JSKIT's error handler answers an AppError so). */
const refusal = async (calling) => {
  try {
    await calling;
  } catch (error) {
    assert.ok(error instanceof GateError, error);
    return { status: error.statusCode, code: error.code, error: error.message };
  }
  assert.fail("the route didn't refuse");
};

test("a member who isn't an owner or admin is refused before anything is read", async () => {
  const { call, done } = proposing();
  const answer = await call(PROPOSE, { permissions: [] });
  assert.deepEqual(answer, {
    status: 403,
    body: { error: "Only the home's owners and admins can propose an app to BotApps.", code: "apps_propose_forbidden", params: {} }
  });
  assert.deepEqual(await call(PREVIEW, { permissions: [] }), answer);
  assert.deepEqual(done, []);
});

test("a description shorter than a sentence is refused, nothing read", async () => {
  const { call, done } = proposing();
  const answer = await call(PROPOSE, { body: { description: "   A shops list.    " } });
  assert.deepEqual(answer, {
    status: 400,
    body: { error: "Say what the app does or what you changed, in at least a sentence.", code: "apps_propose_description", params: { least: 20, most: 4000 } }
  });
  assert.deepEqual(done, []);
});

test("a description longer than 4000 characters is refused, nothing read", async () => {
  const { call, done } = proposing();
  const answer = await call(PROPOSE, { body: { description: "a".repeat(4001) } });
  assert.deepEqual(answer, {
    status: 400,
    body: { error: "Say what the app does or what you changed in at most 4000 characters.", code: "apps_propose_description", params: { least: 20, most: 4000 } }
  });
  assert.deepEqual(done, []);
});

test("a copy with no way to send proposals says so, nothing read", async () => {
  const { call, done } = proposing({ provider: null });
  assert.deepEqual(await refusal(call(PROPOSE)), { status: 501, code: "apps_propose_unavailable", error: "This copy of Mercbot can't send proposals." });
  assert.deepEqual(done, []);
});

test("an app the repository's check refuses is refused with its problems, and nothing is sent", async () => {
  const { call, done } = proposing({ failing: ["a known item, with how many"] });
  const problems = [{ where: "script add", message: 'its test "a known item, with how many" failed' }];
  assert.deepEqual(await call(PROPOSE), {
    status: 422,
    body: { error: 'This app can\'t be proposed yet: script add: its test "a known item, with how many" failed.', code: "apps_propose_problems", params: { problems } }
  });
  assert.deepEqual(done, [["find", "shopping"], ["export", "shopping"]]);
});

test("a proposal sends exactly the design and who sends it, answers its link and is written in the Activity", async () => {
  const { call, done } = proposing();
  assert.deepEqual(await call(PROPOSE, { body: { description: `  ${DESCRIPTION}\n` } }), { status: 200, body: { url: URL, number: 12 } });
  const proposal = { kind: "improvement", key: "shopping_list", improves: "shopping_list", name: "Shopping", description: DESCRIPTION, template: TEMPLATE };
  const context = { homeId: "3", homeName: "The Smiths", by: { id: "2", name: "Ben", email: "ben@example.com" }, mercbotVersion: "0.2.0" };
  const entry = {
    actor: { type: "person", id: "2", name: "Ben" },
    via: { kind: "app", appId: "40" },
    action: "app",
    changes: { proposed: { url: URL, number: 12, kind: "improvement" } }
  };
  assert.deepEqual(done, [["find", "shopping"], ["export", "shopping"], ["propose", proposal, context], ["audit", entry, "none"]]);
});

test("a provider that fails is answered in its words, and nothing is written in the Activity", async () => {
  const { call, done } = proposing({ provider: async () => { throw new Error("GitHub refused the branch: it exists already."); } });
  assert.deepEqual(await refusal(call(PROPOSE)), { status: 502, code: "apps_propose_failed", error: "GitHub refused the branch: it exists already." });
  assert.deepEqual(done.map(([what]) => what), ["find", "export", "propose"]);
});

test("a proposal the copy only logged answers that it was logged, and nothing is written in the Activity", async () => {
  const { call, done } = proposing({ provider: async () => ({ url: null, number: null, logged: true }) });
  assert.deepEqual(await call(PROPOSE), { status: 200, body: { logged: true } });
  assert.deepEqual(done.map(([what]) => what), ["find", "export", "propose"]);
});

test("the preview answers what would be sent, sending nothing", async () => {
  const { call, done } = proposing();
  assert.deepEqual(await call(PREVIEW), { status: 200, body: EXPORT });
  assert.deepEqual(done, [["find", "shopping"], ["export", "shopping"]]);
});

test("an app's details offer Propose to an owner or admin of a copy that sends, with its latest proposal, in one read", async () => {
  const { runtime, done } = proposing();
  const app = { id: "40", kind: "app" };
  assert.deepEqual(await runtime.stateOf(app, { canManage: false, options: {} }), { canPropose: false, proposal: null });
  assert.deepEqual(await proposing({ provider: null }).runtime.stateOf(app, { canManage: true, options: {} }), { canPropose: false, proposal: null });
  assert.deepEqual(done, []);
  assert.deepEqual(await runtime.stateOf(app, { canManage: true, options: {} }), { canPropose: true, proposal: null });
  assert.deepEqual(done, [["read", { filters: { viaApp: "40", proposed: true }, sort: ["-id"], page: { size: 1 } }]]);
});

test("an app's details show its latest proposal's link and when it was sent", async () => {
  const at = "2026-12-12T09:30:00.000Z";
  const auditEvents = { query: async () => ({ records: [{ at, changes: { proposed: { url: URL, number: 12, kind: "new" } } }] }) };
  const runtime = createAppProposals({ auditEvents, apps: {}, appAsTemplate: null, scriptChecks: scriptChecks(), knowsBot: () => true, proposals: { propose: null } });
  assert.deepEqual(await runtime.stateOf({ id: "40", kind: "app" }, { canManage: true, options: {} }), { canPropose: true, proposal: { url: URL, at } });
});

// A view (D-55) is the home's live figures, not an app: its details never offer Propose, and its address is refused
// at both routes too, before anything is written out or sent.
test("a view is refused at both routes, nothing written out or sent", async () => {
  for (const key of [PROPOSE, PREVIEW]) {
    const { call, done } = proposing({ kind: "view" });
    assert.deepEqual(await call(key), { status: 409, body: { error: "A view can't be proposed.", code: "apps_view_refused", params: { what: "be proposed" } } }, key);
    assert.deepEqual(done, [["find", "shopping"]], key);
  }
});
