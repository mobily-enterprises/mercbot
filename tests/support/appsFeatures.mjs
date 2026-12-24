import { startTestFeatures } from "@jskit-ai/resource-runtime/test";
import { UsersExtensionsProvider } from "@jskit-ai/users-core/server/UsersExtensionsProvider";
import { UsersIdentityProvider } from "@jskit-ai/users-core/server/UsersIdentityProvider";
import { WorkspaceRecordsFeature } from "@jskit-ai/workspaces-core/test/WorkspaceRecordsFeature";
import { AppsFeature } from "../../packages/apps/src/server/AppsFeature.js";
import { requestContextOptions } from "./requestContextOptions.mjs";
import { NoticesFeature } from "../../packages/notices/src/server/NoticesFeature.js";
import { createNotices } from "../../packages/notices/src/server/notices.js";
import { listenWatchingClient } from "./noticesListening.mjs";
import { homeIdOf } from "../../packages/apps/src/server/callOptions.js";
import { keepingHandles } from "./keepingHandles.mjs";

// The apps feature as the server starts it (AppsFeature, with mercbot.notices and the workspaces records it
// requires), on the test's own Knex and without HTTP, for the apps' integration tests. The tests call the
// `mercbot.apps` capability as other features do, and the routes the features registered as a browser does:
// `browser()` answers each call as the route did. A copy built on Mercbot starts its own
// features on mercbot.apps beside it (`extras`).

// A home without bots, as `mercbot.bots.records` answers for it.
export const NO_BOTS = Object.freeze({
  directory: Object.freeze({
    listHomeBots: async () => [],
    homeBotFaces: async () => [],
    findBot: async () => null,
    liveMainBot: async () => null,
    // Every home has a Builder (D-169): this stand-in's main bot, which no chat seats.
    ensureMainBot: async () => ({ id: "0", name: "Mercbot", color: "#1C1C1C", made: false })
  }),
  // The chat rules app jobs and watches narrow by (records/rowPolicies.js), as botDirectoryOf (appsHome.mjs) gives
  // them: only an anonymous caller is refused.
  rules: Object.freeze({
    chatBotRule: ({ caller }) => caller.kind !== "anonymous",
    personalRule: ({ caller }) => caller.kind !== "anonymous"
  })
});

// Connected apps for scripts (D-136, the bots' mercbot.app-connected): none in a home without bots. A test that needs
// them gives its own as the input "mercbot.app-connected".
export const NO_CONNECTED_APPS = Object.freeze({
  usable: () => false,
  choices: async () => [],
  actions: async () => [],
  guide: async () => "",
  runConfirmed: async () => {
    throw new Error("These apps tests have no connected accounts.");
  },
  run: async () => {
    throw new Error("These apps tests have no connected accounts.");
  },
  mayChange: async () => {
    throw new Error("These apps tests have no connected apps.");
  },
  // A ready-made app's bot (D-144): a home without bots makes none, so the app has no bot of its own.
  appBot: async () => null,
  // A library bot's name (D-296): these tests' homes know no library.
  botName: () => null,
  botFace: () => null
});

/**
 * The home's members as the chats records give them (`everyoneIn`, `names`, `roleIn`, `managersIn`), read from the test's
 * database: what person fields check and show; and no chats with apps' bots (`appBotChatNews`). The chats records' own
 * tests cover theirs.
 * @param {import("knex").Knex} knex
 */
export const membersOn = (knex) => Object.freeze({
  everyoneIn: async (options) => (await knex("workspace_memberships").where({ workspace_id: homeIdOf(options), status: "active" }).pluck("user_id")).map(String),
  membersAmong: async (ids, options) => new Set((await knex("workspace_memberships")
    .where({ workspace_id: homeIdOf(options), status: "active" })
    .whereIn("user_id", ids.map(String).filter((id) => /^[1-9]\d{0,18}$/u.test(id)))
    .pluck("user_id")).map(String)),
  names: async (ids) => new Map((await knex("users").whereIn("id", ids).select("id", "display_name", "username"))
    .map((user) => [String(user.id), user.display_name || user.username || "Someone"])),
  roleIn: async (userId, options) =>
    (await knex("workspace_memberships").where({ workspace_id: homeIdOf(options), user_id: userId, status: "active" }).first("role_sid"))?.role_sid ?? null,
  managersIn: async (options) => (await knex("workspace_memberships")
    .where({ workspace_id: homeIdOf(options), status: "active" })
    .whereIn("role_sid", ["owner", "admin"])
    .pluck("user_id")).map(String),
  // An app's page reads the person's chat with its bot (D-147): a home of this stand-in has no app chats.
  appBotChatNews: async () => null
});

// What JSKIT's auth policy answers a request with no session on a route that asks for one (auth-core's plugin.js).
const SIGNED_OUT = Object.freeze({ error: "Authentication required.", code: "auth.session.required", params: {} });

/** "GET /api/w/:workspaceSlug/apps/:slug" → a matcher of a request's path that answers its params, or null. */
function routeMatcher(path) {
  const names = [];
  const pattern = path.replace(/:([A-Za-z]+)/gu, (_whole, name) => {
    names.push(name);
    return "([^/]+)";
  });
  const expression = new RegExp(`^${pattern}$`, "u");
  return (url) => {
    const found = expression.exec(url);
    return found ? Object.fromEntries(names.map((name, index) => [name, decodeURIComponent(found[index + 1])])) : null;
  };
}

/**
 * The test's env as the apps features read it: the test's own object, read as it is when read, so a key a test sets
 * after the start reaches them (and never changed, as a test may freeze it), with the change horizon every server has
 * (server/lib/runtimeEnv.js: DB_CHANGE_HORIZON=database, D-210) unless the test sets its own. startTestFeatures reads
 * it, as the tests' wait does (earlierTransactionsEnded).
 * @param {Record<string, unknown>} env
 */
function withServersHorizon(env) {
  return new Proxy(env, {
    get: (target, name, receiver) => (name === "DB_CHANGE_HORIZON" && target.DB_CHANGE_HORIZON === undefined
      ? "database"
      : Reflect.get(target, name, receiver))
  });
}

/**
 * NoticesFeature as the server starts it, except that its listening connection is watched: `listened` resolves once
 * its LISTEN is answered, so a test waits for that instead of sending notices until one is heard.
 */
function listenedNoticesFeature() {
  let answered;
  const listened = new Promise((resolve) => (answered = resolve));
  const feature = Object.freeze({
    ...NoticesFeature,
    async setup({ database }) {
      return { notices: createNotices({ knex: database.knex, newClient: listenWatchingClient(() => answered()) }) };
    }
  });
  return { feature, listened };
}

/**
 * Starts the apps features on `knex`.
 * @param {object} options
 * @param {import("knex").Knex} options.knex
 * @param {Record<string, unknown>} [options.env] The runtime env, kept as given, so a test may change it as it runs
 *   (a key, say).
 * @param {object} [options.records] `mercbot.bots.records`: by default a home without bots.
 * @param {{ features?: object[], requires?: Record<string, string>, inputs?: Record<string, unknown> }} [options.extras]
 *   Features started after AppsFeature, the capabilities the test asks for besides apps, workspaces and notices
 *   (`capabilities`), and inputs those features require.
 * @returns {Promise<{
 *   apps: import("../../packages/apps/src/server/types.js").Apps,
 *   workspaces: { findBySlug: Function },
 *   notices: import("../../packages/notices/src/server/types.js").Notices,
 *   listened: Promise<void>,
 *   capabilities: Record<string, any>,
 *   handles: Record<string, import("@jskit-ai/resource-runtime/server/types").ResourceHandle>,
 *   systemContext: import("@jskit-ai/resource-runtime/server/types").SystemContext,
 *   memberOptions: (userId: string | number, workspace: { id: string | number, slug?: string }, membership?: { role?: string, permissions?: string[] }) => { context: object },
 *   jobOptions: (workspaceId: string | number) => { context: object },
 *   browser: (from?: { member?: { userId: string | number, workspace: { id: string | number, slug?: string }, role?: string, permissions?: string[] } }) => (method: string, url: string, body?: object) => Promise<{ status: number, body: any, location: string | null }>,
 *   stop: () => Promise<void>
 * }>}
 */
export async function startApps({ knex, env = {}, records = NO_BOTS, extras = {} }) {
  const routes = [];
  const closing = [];
  const kept = {};
  const notices = listenedNoticesFeature();
  const started = await startTestFeatures({
    knex,
    // The users' providers own the profiles a workspace's owner links to (a home is read by its slug).
    features: [notices.feature, WorkspaceRecordsFeature, UsersIdentityProvider, UsersExtensionsProvider, keepingHandles(AppsFeature, kept), ...(extras.features || [])],
    requires: { apps: "mercbot.apps", workspaces: "workspaces", notices: "mercbot.notices", ...extras.requires },
    inputs: {
      "runtime.http": { router: { register: (method, path, options, handler) => routes.push({ method, match: routeMatcher(path), options, handler }) } },
      "runtime.database": { knex },
      // Never listening ("onListen" never runs), so the watch loop doesn't run behind the test's back; "preClose" runs on
      // stop().
      "runtime.fastify": { addHook: (name, hook) => name === "preClose" && closing.push(hook) },
      "runtime.env": withServersHorizon(env),
      // Uploads aren't part of these tests' routes: a record's file is given to the gate directly.
      "runtime.uploads": { readSingleMultipartFile: async () => { throw new Error("These apps tests upload no files."); } },
      // No home is made through JSKIT here (a test's home is a row it writes), so no step a home's making runs is taken.
      "mercbot.home-created": { step: () => {} },
      // Person fields read the home's members through the chats records; a stand-in without them gets the database's.
      "mercbot.bots.records": records.chats ? records : { ...records, chats: membersOn(knex) },
      "mercbot.app-connected": NO_CONNECTED_APPS,
      ...extras.inputs
    }
  });
  const testContext = started.resources.declareSystemScope("tests.apps", "set up and check the apps tests' homes");

  /**
   * A browser on the features' routes, over HTTPS. With `member`, it is that person's, signed in, in the home their
   * route names, as JSKIT fills a member route's request once it has checked the membership. Without one, a route that
   * asks for a session (`auth: "required"`) refuses it as JSKIT's auth policy does, with its 401 and words. Its other
   * route options (membership of that home, rate and body limits, CSRF) are JSKIT's own work, never done here: a refusal
   * of theirs is proved on a booted app (tests/support/browser.mjs).
   */
  function browser({ member = null } = {}) {
    return async function call(method, url, body) {
      const [path, search = ""] = url.split("?");
      const route = routes.map((entry) => ({ entry, params: entry.method === method && entry.match(path) })).find(({ params }) => params);
      if (!route) return { status: 404, body: null, location: null };
      if (!member && route.entry.options?.auth === "required") return { status: 401, body: { ...SIGNED_OUT, params: {} }, location: null };
      const request = {
        method,
        url,
        params: route.params,
        query: Object.fromEntries(new URLSearchParams(search)),
        body: body ?? null,
        ip: "203.0.113.10",
        protocol: "https",
        headers: {},
        ...(member ? memberRequest(member) : {})
      };
      request.callOptions = async () => requestContextOptions(request);
      const reply = {
        statusCode: 200,
        payload: null,
        location: null,
        code(status) {
          this.statusCode = status;
          return this;
        },
        type() {
          return this;
        },
        send(payload) {
          this.payload = payload ?? null;
          return this;
        },
        header() {
          return this;
        },
        redirect(location, status = 302) {
          this.location = location;
          this.statusCode = status;
          return this;
        }
      };
      await route.entry.handler(request, reply);
      return { status: reply.statusCode, body: reply.payload, location: reply.location };
    };
  }

  /** What JSKIT puts on a member route's request: the person, their home, their role and its permissions. */
  function memberRequest({ userId, workspace, role = "owner", permissions = ["workspace.settings.update"] }) {
    return {
      user: { id: String(userId) },
      workspace: { id: String(workspace.id), slug: workspace.slug },
      membership: { roleSid: role },
      permissions
    };
  }

  return Object.freeze({
    apps: started.capabilities.apps,
    workspaces: started.capabilities.workspaces,
    /** mercbot.notices, as the features got it: a test's own listeners. */
    notices: started.capabilities.notices,
    /** Resolves once the notices' listening connection listens: every notice published from then on is heard. */
    listened: notices.listened,
    /** Every capability the test asked for, `extras.requires`' too. */
    capabilities: started.capabilities,
    /** AppsFeature's handles of the tables it owns. */
    handles: kept.handles,
    /** A system context that reads every home, for expectScoped. */
    systemContext: testContext("set up and check the apps tests' homes"),
    /** A member's call options, as a route's request.callOptions() gives them for a request of `userId` in `workspace` (synchronously). */
    memberOptions: (userId, workspace, { role, permissions } = {}) => requestContextOptions(memberRequest({ userId, workspace, role, permissions })),
    /** A job's call options in one home, for a test's own setup and checks. */
    jobOptions: (workspaceId) => ({ context: testContext("set up and check the apps tests' homes").forWorkspace(String(workspaceId)) }),
    browser,
    async stop() {
      for (const hook of closing) await hook();
      await started.stop();
    }
  });
}
