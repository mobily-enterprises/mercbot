import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { managesHome } from "@local/account/manages-home";
import { streamPlaces } from "@local/account/stream-places";
import { homeOf } from "@local/homes/server/homeOf";
import { checkRouteVisibility } from "@jskit-ai/kernel/shared/support/visibility";
import { fieldByNames, isCalculated } from "../shared/calculated.js";
import { accessOf } from "../shared/tableAccess.js";
import { IMPORT_LIMITS } from "../shared/sheetColumns.js";
import { scopeStyle } from "./appStyle.js";
import { templateNeedsAi } from "./templates.js";
import { withTemplateState } from "./templateFollow.js";
import { CATALOG, needsOf } from "./tableCatalog.js";
import { GateError, isRefusal } from "./validate.js";
import { filesUnavailable } from "./recordFiles.js";
import { sendingOf } from "./appSending.js";
import { WEBHOOK_BODY_LIMIT, WEBHOOK_PATH, bodyTypeRefusal } from "./appWebhooks.js";
import { createLayerParts } from "./layerParts.js";
import { drawDraftScreen } from "./draftPictures.js";
import { PHONE } from "./screenPictures.js";
import { meOf } from "./runtime.js";
import { TABLE_ACCESS_PEOPLE_MOST, tooManyPeople } from "./registry.js";

/**
 * A request's answer: the work's result, or the error it raised as a 4xx with its message, code
 * (such as "sign_in") and the values its sentence names; anything else is a server error. Other
 * features' routes about apps answer the same way.
 */
export async function answer(reply, work) {
  try {
    reply.code(200).send(await work());
  } catch (error) {
    if (!isRefusal(error)) throw error;
    reply.code(error.statusCode).send({ error: error.message, code: error.code, params: error.params });
  }
}

/**
 * A member's route in their home: `work(request, ctx)` gets the request's call options, the home, the person as the
 * audit's actor and whether they may manage the home's settings, and its answer is `answer`'s.
 */
export function handle(work) {
  return (request, reply) => answer(reply, async () => {
    const home = homeOf(request);
    const actor = {
      type: "person",
      id: String(home.userId),
      name: request.user?.displayName || request.user?.display_name || request.user?.username || "Someone"
    };
    // Owners and admins of the home choose its settings: the Builder, looks, scripts' switches and
    // web addresses, templates. Everyone in it uses every app and table (D-66).
    const canManage = managesHome(request);
    // `options` are the request's call options: every handle call is in this home, as this person.
    return work(request, { options: await request.callOptions(), workspaceId: home.workspaceId, userId: home.userId, actor, canManage });
  });
}

const forbidden = (message, code) => new GateError(403, message, { code });
/** The Activity filter's people, and `actorsMore` when it lists only the first of them (auditReads.js actorsListed). */
async function actorsOf(gate, ctx) {
  const { actors, more } = await gate.actorsListed(ctx);
  return { actors, ...(more ? { actorsMore: true } : {}) };
}

/** The tables as an app's screens need them: field names, labels, types and choices; never record data. */
const screenTables = (tables) =>
  tables
    .filter((table) => !table.obsolete)
    .map((table) => ({
      id: table.id,
      key: table.key,
      label: table.label,
      // Its title field's name: what a quick-add box's suggestions show of each record (D-165).
      titleField: table.fields.find((field) => field.id === table.titleFieldId && !field.obsolete)?.key ?? null,
      fields: table.fields
        .filter((field) => !field.obsolete)
        .map((field) => fieldByNames(table, field, tables))
        .map(({ key, label, type, options }) => ({ key, label, type, options }))
    }));

/**
 * A call to an app's webhook (D-213), answered with its status, a refusal with its words, and the server's own failure
 * without its cause, which is logged.
 * @param {{ receive: (call: object) => Promise<{ statusCode: number, answer: object }> }} webhooks appWebhooks.js
 */
const answerWebhook = (webhooks) => async (request, reply) => {
  try {
    // Microsoft Graph's check of an Outlook calendar's address (D-246): its code back as plain text, nothing recorded.
    if (request.query?.validationToken !== undefined) {
      const code = await webhooks.echoCheck(request.params.token, request.query.validationToken);
      reply.code(200).header("content-type", "text/plain; charset=utf-8").header("x-content-type-options", "nosniff").send(code);
      return;
    }
    const call = { token: request.params.token, headers: request.headers, body: request.body };
    const { statusCode, answer } = await webhooks.receive(call);
    reply.code(statusCode).send(answer);
  } catch (error) {
    const statusCode = error.statusCode >= 400 && error.statusCode < 500 ? error.statusCode : 500;
    // A failure of the server's own answers in the route's words and code, never its cause's (a database's code), which
    // is logged; a refusal keeps its status, code and words.
    if (statusCode === 500) {
      request.log?.error({ err: error }, "An app's webhook call failed");
      reply.code(500).send({ error: "That webhook call didn't go through. Try again.", code: "apps_webhook_failed" });
      return;
    }
    reply.code(statusCode).send({ error: error.message, code: error.code || "apps_webhook_failed" });
  }
};

/** The Activity's page: the home's changes come this many at a time (AppsActivity.vue's Show older). */
const ACTIVITY_PAGE = 50;

/** Where Google's and Outlook's notices of a linked calendar come (D-254). */
const LAYER_HOOK_PATH = "/api/hooks/layers/:token";
/** The most apps-events streams one person keeps open in a home on one server: one a page that shows an app. */
const APPS_EVENTS_MOST = 8;

/**
 * A notice at a linked calendar's address (D-254): 202 once taken (its turn brought forward, at most once a minute), 404
 * for an address the server didn't seal or whose calendar is on no schedule, 403 for a home the copy's publish check
 * refuses (D-267); Microsoft Graph's check of the address answered with its code as plain text, nothing changed; a
 * failure of the server's own is 500 without its cause, which is logged.
 * @param {{ listening: (token: string) => Promise<object | null>, notice: (token: string) => Promise<boolean> }} schedule
 */
const answerLayerNotice = (schedule) => async (request, reply) => {
  const missing = { error: "There is no calendar at this address.", code: "apps_layer_hook_missing" };
  try {
    if (request.query?.validationToken !== undefined) {
      const code = String(request.query.validationToken ?? "");
      if (!(await schedule.listening(request.params.token)) || !code || code.length > 1024) return reply.code(404).send(missing);
      return reply.code(200).header("content-type", "text/plain; charset=utf-8").header("x-content-type-options", "nosniff").send(code);
    }
    return (await schedule.notice(request.params.token)) ? reply.code(202).send({}) : reply.code(404).send(missing);
  } catch (error) {
    // As an app's webhook call (answerWebhook): a refusal with its words, the server's own failure without its cause,
    // which is logged; the provider sends its notice again later.
    const statusCode = error.statusCode >= 400 && error.statusCode < 500 ? error.statusCode : 500;
    if (statusCode === 500) request.log?.error({ err: error }, "A linked calendar's notice failed");
    if (statusCode === 500) return reply.code(500).send({ error: "That notice didn't go through. Try again.", code: "apps_layer_hook_failed" });
    return reply.code(statusCode).send({ error: error.message, code: error.code || "apps_layer_hook_failed" });
  }
};

/**
 * GET apps-events (registerRoutes): which of the home's tables changed, as server-sent events from any server, for open
 * views: only the tables the person may read (D-138), as every list of tables names them, so a private table's changes
 * never reach the rest. `streamPlace` (streamPlaces) holds the server's count of each person's streams.
 */
const appsEvents = ({ registry, gate, notices, streams, streamPlace }) => async (request, reply) => {
  const { workspaceId, userId } = homeOf(request);
  const options = await request.callOptions();
  // Each stream holds a notices subscription and checks its tables at every change: a person's are few on a server
  // (one a page), and one past APPS_EVENTS_MOST is refused until one of theirs closes.
  const release = streamPlace(`${workspaceId}:${userId}`);
  const busy = `You have ${APPS_EVENTS_MOST} pages open on this home's live data: close one, then reload this page.`;
  if (!release) {
    reply.code(429).send({ error: busy, code: "apps_events_too_many" });
    return;
  }
  // A private table is checked as the person is at that event (a fresh ctx: a role taken away counts at once).
  const readable = async (event) => {
    const ids = Array.isArray(event?.tables) ? event.tables.map(String) : [];
    const tables = await registry.loadTables(options);
    const ctx = { options, workspaceId, userId, actor: { type: "person", id: String(userId), name: "Someone" } };
    const kept = [];
    for (const id of ids) {
      const table = tables.find((entry) => String(entry.id) === id);
      if (!table) continue;
      if (accessOf(table).read === "everyone" || (await gate.canReach(ctx, table, "read"))) kept.push(id);
    }
    return kept;
  };
  let unsubscribe = null;
  let keepAlive = null;
  let stopped = false;
  const stop = () => {
    if (stopped) return;
    stopped = true;
    clearInterval(keepAlive);
    unsubscribe?.();
    streams.delete(reply.raw);
    release();
  };
  // Events are written in the order they came, each once its tables are checked; one naming none the person reads isn't.
  let written = Promise.resolve();
  const send = (event) => {
    written = written.then(async () => {
      const tables = await readable(event);
      if (tables.length && !reply.raw.writableEnded) reply.raw.write(`event: data\ndata: ${JSON.stringify({ ...event, tables })}\n\n`);
    }).catch((error) => console.error("An apps-events notice couldn't be checked for its reader:", error));
  };
  // A stream that fails as it starts (its page already gone) gives its place back and holds nothing.
  try {
    reply.hijack();
    reply.raw.writeHead(200, {
      "content-type": "text/event-stream",
      "cache-control": "no-cache, no-transform",
      connection: "keep-alive",
      "x-accel-buffering": "no"
    });
    reply.raw.write(": connected\n\n");
    unsubscribe = notices.subscribe("apps-data", workspaceId, send);
    keepAlive = setInterval(() => reply.raw.write(": keep-alive\n\n"), 20000);
    streams.add(reply.raw);
  } catch (error) {
    stop();
    throw error;
  }
  // A page that went while the request was checked has already closed, so the stream stops at once.
  if (request.raw.destroyed) stop();
  else request.raw.on("close", stop);
};

/** How long one Update all request goes on starting updates: less than a proxy waits for an answer. */
const UPDATE_ALL_MS = 20_000;

/**
 * What opening an app (GET /apps/:slug) reads besides the app, started together, as none needs another's answer: its
 * theme, its tables with whether this person may change each (`canChange`), its functions, its copies' updates, the
 * home's people, time zone and currency, and an app's bot, this person's chat with it, whether they may propose it to BotApps
 * and its latest proposal (`canPropose`, `proposal`, D-300), or a view's details.
 */
function openReads(appsRuntime, canChange, request, ctx, { app, definition, tables }) {
  const { apps, scripts, views, homePeople, homeZone, appBots } = appsRuntime;
  const view = app.kind === "view";
  return Promise.all([
    apps.themeOf({ color: app.color, theme: app.themeOverride }, ctx.options),
    canChange(screenTables(tables), tables, ctx),
    scripts.functionCode(app.id, ctx.options, { draft: request.query?.version === "draft" }),
    views.copyUpdates(definition, ctx.options),
    homePeople(ctx.options),
    homeZone.zoneOf(ctx.options),
    homeZone.currencyOf(ctx.options),
    view ? null : appBots.botFor(app, ctx.options),
    view ? null : appBots.chatNews(app, ctx.options),
    view ? views.details(app, ctx.options) : appsRuntime.proposalOf(app, ctx)
  ]);
}

/**
 * Update all (D-221): every app in the home whose template has a newer version takes it, one after another, as Has
 * updates does for one; a fork is left to its own Has updates, and an update that doesn't go through leaves its app as it
 * was, named, and is not handed to the Builder (AI work: its own Has updates does that). The repository is read first
 * and waited for: a server just started has only the apps it shipped with, and an app already on the repository's
 * version would otherwise "update" back to one of those. One request
 * starts updates for about UPDATE_ALL_MS and says how many are `remaining`; the next leaves out the slugs `tried`.
 */
async function updateEveryApp({ apps, takeTemplateUpdate, catalogue }, ctx, triedSlugs) {
  const tried = new Set([triedSlugs].flat().filter((slug) => typeof slug === "string"));
  // The round's time starts with the request: waiting for the repository (seconds of checks on a server just started
  // after it changed many apps) is part of it.
  const started = Date.now();
  const { apps: listed } = await apps.list({ withPins: false }, ctx.options);
  const following = listed.filter((app) => app.templateKey && !app.forked && !tried.has(app.slug));
  await catalogue.freshen(following.map((app) => app.templateKey));
  const due = following.map((app) => withTemplateState(app, { known: catalogue.known })).filter((app) => app.templateUpdate);
  const results = [];
  for (const app of due) {
    if (results.length && Date.now() - started >= UPDATE_ALL_MS) break;
    try {
      const taken = await takeTemplateUpdate(app.slug, ctx.actor, ctx.options, { handOff: false });
      results.push({ slug: app.slug, name: app.name, ...taken });
    } catch (error) {
      results.push({ slug: app.slug, name: app.name, updated: false, problem: String(error.message || error) });
    }
  }
  return { results, remaining: due.length - results.length };
}

/** How long Check for updates waits for the repository before answering what it knows: as Update all's round. */
const CHECK_MS = 20_000;

/**
 * Check for updates (D-248): each app in the home made from a template is read from the BotApps repository again now,
 * however recently this server read it, and the answer names those with an update. It changes nothing. After CHECK_MS
 * it answers what this server knows (`finished: false`) and the reads go on; a copy with no repository has nothing to
 * check (`checked: false`). The apps whose template couldn't be read (the repository didn't answer) are named
 * (`unreached`), so the page never says they're up to date.
 */
async function checkEveryApp({ apps, catalogue }, ctx) {
  if (!catalogue.checks()) return { checked: false };
  const { apps: listed } = await apps.list({ withPins: false }, ctx.options);
  let bound;
  const waited = new Promise((resolve) => (bound = setTimeout(resolve, CHECK_MS, null)));
  const keys = [...new Set(listed.map((app) => app.templateKey).filter(Boolean))];
  const unread = await Promise.race([catalogue.check(keys).then((missed) => new Set(missed || [])), waited]);
  clearTimeout(bound);
  const updates = listed.map((app) => withTemplateState(app, { known: catalogue.known })).filter((app) => app.templateUpdate);
  const unreached = unread ? listed.filter((app) => unread.has(app.templateKey)).map(({ slug, name }) => ({ slug, name })) : [];
  const named = updates.map(({ slug, name }) => ({ slug, name }));
  return { checked: true, finished: Boolean(unread), updates: named, ...(unreached.length ? { unreached } : {}) };
}

/**
 * The ready-made layer parts' asks (layerParts.js): Calendars' (D-246) and Address books' (D-249), the calendars or
 * address books to link, and one linked, unlinked or synced, as the member using the app.
 */
function registerLayerParts(router, { home, base }, { apps, scripts }) {
  const parts = createLayerParts({ apps, scripts });
  const asks = (type) => handle((request, ctx) => parts.ask(ctx.options, type, { ...(request.body || {}), slug: request.params.slug }));
  // Each ask reaches the home's calendar and contact services (every provider's list, a page of a sync): one address
  // makes at most 120 a minute, room for a part reading a big address book on (layerPart.js), never a flood of calls.
  const reaching = Object.freeze({ ...home, rateLimit: { max: 120, timeWindow: "1 minute" } });
  router.register("POST", `${base}/:slug/calendars`, reaching, asks("calendars"));
  router.register("POST", `${base}/:slug/address-books`, reaching, asks("address_books"));
}

/**
 * The routes that bring a home's apps up to their templates: Has updates for one (D-162), Update all (D-221) and Check
 * for updates (D-248).
 */
function registerTemplateUpdates(router, { home, testsFirst, base }, { apps, takeTemplateUpdate, catalogue }) {
  // Has updates: an app that follows its template takes its latest version, the repository's read first (as in
  // updateEveryApp), with no AI. Owners and admins; a fork is refused (409 apps_template_forked), the Builder's to merge.
  router.register("POST", `${base}/:slug/template-update`, testsFirst, handle(async (request, ctx) => {
    if (!ctx.canManage) throw forbidden("Only the home's owners and admins can update an app.", "apps_template_update_forbidden");
    await catalogue.freshen([(await apps.find(request.params.slug, ctx.options)).templateKey].filter(Boolean));
    return takeTemplateUpdate(request.params.slug, ctx.actor, ctx.options);
  }));
  // Update all: owners and admins.
  router.register("POST", `${base}/template-update-all`, testsFirst, handle(async (request, ctx) => {
    if (!ctx.canManage) throw forbidden("Only the home's owners and admins can update apps.", "apps_template_update_forbidden");
    return updateEveryApp({ apps, takeTemplateUpdate, catalogue }, ctx, request.body?.tried);
  }));
  // Check for updates: anyone in the home, as it changes nothing; one request each 30 seconds from an address, each
  // server counting its own (D-15), so a press can't keep GitHub busy.
  const checking = { ...home, rateLimit: { max: 1, timeWindow: "30 seconds" } };
  router.register("POST", `${base}/template-check`, checking, handle((_request, ctx) => checkEveryApp({ apps, catalogue }, ctx)));
}

/** What a picture's ask may hold: a screen of the draft, its params as text, and a width a phone or a tablet has. */
function pictureAsk(body) {
  const { screen = "", params = {}, width = PHONE.width } = body || {};
  const valid = typeof screen === "string" && screen.length <= 200 && params && typeof params === "object" && !Array.isArray(params) &&
    Object.values(params).every((value) => ["string", "number"].includes(typeof value) && String(value).length <= 200) &&
    Number.isInteger(width) && width >= 320 && width <= 1024;
  if (!valid) {
    throw new GateError(400, "Ask for a screen of the draft by its key, its params as text, and a width from 320 to 1024.", { code: "apps_picture_ask" });
  }
  return { screen, params, width };
}

/**
 * A draft screen as a picture (D-334): anyone in the home who may try the draft (as app_try, D-71) gets its screen as a
 * PNG, drawn at a phone's width on its practice copy, signed in as themselves by a one-time ticket the page spends on this
 * server's own loopback address (pictureTickets.js). Each draws a browser for seconds: one person asks for at most 20 a
 * minute.
 */
function registerScreenPicture(router, { home, base }, { apps, screenPictures }) {
  const drawing = Object.freeze({ ...home, rateLimit: { max: 20, timeWindow: "1 minute" } });
  router.register("POST", `${base}/:slug/screen-picture`, drawing, (request, reply) => handle(async (_request, ctx) => {
    const ask = pictureAsk(request.body);
    const pictures = { apps, screenPictures, server: request.server.server };
    const { workspaceSlug, slug } = request.params;
    const png = await drawDraftScreen(pictures, ctx, { home: workspaceSlug, slug, ...ask, cookie: request.headers.cookie });
    reply.type("image/png").header("cache-control", "no-store");
    return png;
  })(request, reply));
}

/**
 * Scripts (the Logic tab): an app's, with the connected apps they may use and what they may send, and the home's with the
 * web addresses they may call.
 */
function registerScripts(router, { home, base, appRoute, body }, { apps, scripts, appsRuntime }) {
  router.register(
    "GET",
    `${base}/:slug/scripts`,
    home,
    appRoute(async (request, ctx) => ({
      ...(await scripts.list(request.params.slug, {}, ctx.options)),
      connected: await appsRuntime.connectedAccess.forApp(request.params.slug, ctx.options),
      canManage: ctx.canManage
    }))
  );
  // A button's change in a connected app, confirmed by the person it waited for (D-136): theirs alone, once.
  router.register("POST", `${base}/:slug/connected-confirm/:id`, home, handle(async (request, ctx) => {
    const app = await apps.find(request.params.slug, ctx.options);
    return scripts.confirmConnected(app.id, request.params.id, ctx.options);
  }));
  // The connected apps an app's scripts may use (D-136): owners and admins choose, checked before anything else.
  router.register("PUT", `${base}/:slug/connected-access`, home, appRoute(async (request, ctx) => {
    if (!ctx.canManage) {
      throw forbidden("Only the home's owners and admins can choose which connected accounts scripts may use.", "apps_connected_manage_forbidden");
    }
    return { allowed: await appsRuntime.connectedAccess.allowConnected(ctx.actor, request.params.slug, body(request).apps, ctx.options) };
  }));
  // What an app's jobs and public forms may send without a button press (D-137): owners and admins switch it on, choose
  // the mailbox and the daily limit; the Logic tab reads it with the home's mailboxes and today's counts.
  router.register("GET", `${base}/:slug/sending`, home, appRoute(async (request, ctx) => {
    const app = await apps.find(request.params.slug, ctx.options);
    return {
      sending: sendingOf(app),
      today: await scripts.sending.today(app, ctx.options),
      mailboxes: ctx.canManage ? await appsRuntime.connectedMailboxes(ctx.options) : [],
      canManage: ctx.canManage
    };
  }));
  router.register("PUT", `${base}/:slug/sending`, home, appRoute(async (request, ctx) => {
    if (!ctx.canManage) throw forbidden("Only the home's owners and admins can choose what an app sends.", "apps_sending_manage_forbidden");
    const app = await apps.find(request.params.slug, ctx.options);
    apps.notAView(app, "send");
    return { sending: await scripts.sending.choose(ctx.actor, app, body(request), ctx.options) };
  }));
  router.register("PUT", `${base}/:slug/scripts/:key/enabled`, home, appRoute((request, ctx) => {
    if (!ctx.canManage) throw forbidden("Only the home's owners and admins can switch scripts off or on.", "apps_script_switch_forbidden");
    return scripts.setEnabled(ctx.actor, request.params.slug, request.params.key, body(request).enabled === true, ctx.options);
  }));
  router.register(
    "GET",
    "/api/w/:workspaceSlug/apps-scripts",
    home,
    handle(async (_request, ctx) => ({
      scripts: await scripts.overview({}, ctx.options),
      webAccess: await scripts.web.list(ctx.options),
      canManage: ctx.canManage
    }))
  );
  router.register("PUT", "/api/w/:workspaceSlug/apps-web-access", home, handle(async (request, ctx) => {
    if (!ctx.canManage) {
      throw forbidden("Only the home's owners and admins can choose which addresses scripts may call.", "apps_web_access_manage_forbidden");
    }
    return { webAccess: await scripts.web.set(ctx.actor, body(request).entries, ctx.options) };
  }));
}

/**
 * The apps' routes (D-35, D-36). Every route is under the home's address; JSKIT checks membership,
 * and every app, table and record is looked up inside that home only.
 * @param {import("@jskit-ai/kernel/server/types").RuntimeHttp} http
 * @param {object} capabilities
 * @param {import("./types.js").Apps} capabilities.appsRuntime
 * @param {import("@local/notices/server/types").Notices} capabilities.notices
 * @param {Set<import("node:http").ServerResponse>} capabilities.streams the open live streams, closed on shutdown
 * @param {import("@jskit-ai/uploads-runtime/server/types").RuntimeUploads} capabilities.uploads a record's file, uploaded
 * @param {{ known: Function, freshen: Function, freshenGallery: Function }} capabilities.catalogue the BotApps repository's
 *   templates as this server has read them (appCatalogue.js, D-221)
 * @param {{ draw: Function, tickets: ReturnType<typeof import("./pictureTickets.js").createPictureTickets> }} capabilities.screenPictures
 *   this server's pictures of draft screens and their tickets (D-334)
 */
export function registerRoutes(http, { appsRuntime, notices, streams, uploads, catalogue, screenPictures }) {
  const { registry, gate, apps, icons, practices, views, runtime, scripts, watches, homePeople, membersAmong, recordUploads } = appsRuntime;
  const { starterApps, takeTemplateUpdate, appBots, appRemoval, webhooks } = appsRuntime;
  const router = http.router;
  const home = Object.freeze({ auth: "required", contextPolicy: "required", visibility: checkRouteVisibility("workspace_user") });
  // Publishing and taking a template's update first run the app's saved tests, up to a minute of the server's work
  // (D-175): one client does each at most 10 times a minute.
  const testsFirst = Object.freeze({ ...home, rateLimit: { max: 10, timeWindow: "1 minute" } });
  const streamPlace = streamPlaces(APPS_EVENTS_MOST);

  // A call to an app's webhook (D-213, appWebhooks.js): no session, its address is its key; a record in the app's
  // table at once, or 404, 413, 415 (refuseBodyType), 429 or a repeat's 200, never a bot or the AI.
  const hook = Object.freeze({ auth: "public", csrfProtection: false, bodyLimit: WEBHOOK_BODY_LIMIT + 1024 });
  router.register("POST", WEBHOOK_PATH, hook, answerWebhook(webhooks));
  // A provider's notice that a linked calendar changed (D-254, layerSchedule.js): no session, the address is its key;
  // its turn on the layers' schedule brought forward, or 404. Microsoft's check of the address has its code back.
  // Its address is anyone's who has it: at most 120 notices a minute from one client address.
  router.register("POST", LAYER_HOOK_PATH, Object.freeze({ ...hook, rateLimit: { max: 120, timeWindow: "1 minute" } }), answerLayerNotice(appsRuntime.layerSchedule));
  /** Routes for one app answer "not found" when the home has no such app. */
  const appRoute = (work) => handle(async (request, ctx) => {
    await apps.find(request.params.slug, ctx.options);
    return work(request, ctx);
  });
  /**
   * A route for one app whose work reads the app first (apps.get, or the runtime's screen, which reads it so), and so
   * answers its "not found" itself: the app isn't read twice. A screen's every query, button and move is one.
   */
  const readsAppFirst = handle;
  const base = "/api/w/:workspaceSlug/apps";
  /** Screen tables, each with `canChange`: whether the person behind `ctx` may change its records (D-138). */
  const withCanChange = async (shown, all, ctx) => {
    const changes = await Promise.all(shown.map((entry) => gate.canReach(ctx, all.find((table) => table.id === entry.id), "change")));
    return shown.map((entry, index) => ({ ...entry, canChange: changes[index] }));
  };
  const body = (request) => request.body || {};
  // Has updates shows once this server has read the app's template from the BotApps repository (D-221).
  const templateState = (app) => withTemplateState(app, { known: catalogue.known });
  // What a screen asks of its app: never the app itself (`loaded`) or a saved test's row (`testRow`), which only the server's
  // own callers hand on, so a browser can't send a definition, tables or settings (an email switch, D-137) of its own making.
  const screenAsk = (request) => {
    const { loaded: _loaded, testRow: _testRow, ...asked } = body(request);
    return { ...asked, slug: request.params.slug };
  };

  // The home's list of apps is read as it opens (its sidebar): its starter apps come first, once (D-130); an app whose
  // template improved says so (templateUpdate), and takes the update only when asked (D-162).
  router.register("GET", base, home, handle(async (_request, ctx) => {
    const seen = await starterApps.ensure(ctx.options); // the home's settings row, read once for the Builder too
    const listed = await apps.list({}, ctx.options);
    // Each app made from a template is read from the BotApps repository (D-221): an update shows once read.
    void catalogue.freshen(listed.apps.map((app) => app.templateKey).filter(Boolean));
    // Whether it's the home's main bot too, whose Create an app opens Making apps (19 Dec 2026).
    const builder = await apps.builderShown(ctx.options, seen);
    // Whether there is a repository for Check for updates to read (D-248).
    return { ...listed, apps: listed.apps.map(templateState), builder, canManage: ctx.canManage, checksUpdates: catalogue.checks() };
  }));
  const builderNow = async (_request, ctx) => ({ builder: await apps.builderShown(ctx.options), canManage: ctx.canManage });
  router.register("GET", `${base}/builder`, home, handle(builderNow));
  // Has updates, Update all and Check for updates (D-162, D-221, D-248).
  registerTemplateUpdates(router, { home, testsFirst, base }, { apps, takeTemplateUpdate, catalogue });
  registerLayerParts(router, { home, base }, { apps, scripts });
  registerScreenPicture(router, { home, base }, { apps, screenPictures });
  // Ask Builder: the app's chat with the Builder, made the first time (D-41). Any member, as every app is everyone's.
  router.register("POST", `${base}/:slug/chat`, home, handle(async (request, ctx) => ({ chat: await apps.appChat(request.params.slug, ctx.options) })));
  // The app's chat button: the person's own chat with the app's bot, made the first time (D-147). Any member.
  router.register("POST", `${base}/:slug/bot-chat`, home, handle((request, ctx) => appBots.botChat(request.params.slug, ctx.options)));
  // Which bot changes everyone's apps is the owners' and admins' choice (owner, 2026-10-31).
  router.register("PUT", `${base}/builder`, home, handle(async (request, ctx) => {
    if (!ctx.canManage) throw forbidden("Only the home's owners and admins can choose the Builder.", "apps_builder_manage_forbidden");
    return { builder: await apps.setBuilder(ctx.actor, body(request).botId, ctx.options) };
  }));
  // The home's pins (D-35, 2026-12-07): one list for everyone in it, which those who may install apps change.
  router.register("PUT", `${base}/pins`, home, handle(async (request, ctx) => {
    if (!ctx.canManage) throw forbidden("Only the home's owners and admins can pin apps to the sidebar.", "apps_pins_forbidden");
    return { pins: await apps.setPins(body(request).appIds, ctx.options) };
  }));
  router.register("GET", `${base}/:slug`, home, readsAppFirst(async (request, ctx) => {
    const { app, version, definition, tables } = await apps.get(request.params.slug, {
      version: request.query?.version === "draft" ? "draft" : "live"
    }, ctx.options);
    if (app.templateKey) void catalogue.freshen([app.templateKey]);
    const [theme, changeable, functions, copyUpdates, people, timeZone, currency, bot, botChat, details] =
      await openReads(appsRuntime, withCanChange, request, ctx, { app, definition, tables });
    return {
      app: templateState(app),
      version,
      // An app's own files for its programs (D-146) stay on the server: the screens show their names only.
      definition: definition?.computer?.files
        ? { ...definition, computer: { ...definition.computer, files: Object.keys(definition.computer.files) } }
        : definition,
      // Each says whether this person may change its records (D-138): a private table's screens offer them no change.
      tables: changeable,
      theme,
      functions,
      style: scopeStyle(app.id, definition?.style),
      copyUpdates,
      // Who is using it (`me` in its formulas, their role from their membership of the home) and the home's people, for
      // person fields.
      me: meOf(ctx),
      people,
      // The home's time zone, which "today" in its formulas is in (D-140).
      timeZone,
      // The home's currency, which its money shows in ("EUR"), or null to show it bare.
      currency,
      // The bot its chat button opens a chat with (D-147): its own, else the home's main bot.
      bot,
      // The person's chat with it, whose news the button shows: { chatId, unread }, or null before they have one.
      botChat,
      // Whether this person may remove it (D-149), or switch on the AI it needs: the home's owners and admins.
      canManage: ctx.canManage,
      // Its template needs AI and it isn't switched on (D-136): the app says so, so it never fails at its work unexplained.
      needsAi: app.kind !== "view" && templateNeedsAi(app.templateKey) && !(app.connectedAccess || []).includes("ai"),
      ...details
    };
  }));
  // A view as a part of an app's screen shows it (D-55): its screen, the tables it reads and its style, and none of the
  // rest GET /apps/:slug answers (bots' names, functions, copies); its cards in a chat (`look=1`) its look too, and the
  // home's currency, which its money shows in.
  router.register("GET", `${base}/:slug/part`, home, handle(async (request, ctx) => {
    const { app, definition, tables } = await apps.get(request.params.slug, { botNames: false, running: true }, ctx.options);
    if (app.kind !== "view" || !definition?.screens?.main) {
      throw new GateError(404, `No view "${request.params.slug}".`, { code: "apps_view_not_found", params: { view: request.params.slug } });
    }
    return {
      app: { id: app.id, slug: app.slug, name: app.name },
      screen: definition.screens.main,
      tables: screenTables(tables),
      style: scopeStyle(app.id, definition.style),
      ...(request.query?.look === "1"
        ? {
            theme: await apps.themeOf({ color: app.color, theme: app.themeOverride }, ctx.options),
            currency: await appsRuntime.homeZone.currencyOf(ctx.options)
          }
        : {})
    };
  }));
  router.register(
    "POST",
    `${base}/:slug/query`,
    home,
    readsAppFirst((request, ctx) => runtime.query(ctx, screenAsk(request)))
  );
  router.register(
    "POST",
    `${base}/:slug/action`,
    home,
    readsAppFirst((request, ctx) => runtime.action(ctx, screenAsk(request)))
  );
  // A card moved on a board, calendar or timeline: its record changes through the gate (D-140).
  router.register(
    "POST",
    `${base}/:slug/move`,
    home,
    readsAppFirst((request, ctx) => runtime.move(ctx, screenAsk(request)))
  );
  // The records a form's link field can be set to, through the gate (its first 100, or those whose title has `search`).
  router.register(
    "POST",
    `${base}/:slug/link-choices`,
    home,
    readsAppFirst((request, ctx) => runtime.linkChoices(ctx, screenAsk(request)))
  );
  // Reset: the draft preview's practice data starts again from the live records as they are now (D-71).
  router.register("POST", `${base}/:slug/practice/reset`, home, appRoute(async (request, ctx) => {
    const app = await apps.find(request.params.slug, ctx.options);
    if (!app.draftVersionId) throw new GateError(409, "There is no draft to practise with.", { code: "apps_draft_missing" });
    await practices.reset(app, String(app.draftVersionId), ctx.options);
    return { reset: true };
  }));
  // Publishing and restoring are people's actions: no bot tool calls these. On a public app, wider
  // visitor access needs an owner or admin (D-66).
  router.register(
    "POST",
    `${base}/:slug/publish`,
    testsFirst,
    appRoute((request, ctx) => appsRuntime.publishDraft(ctx, request.params.slug, { canManage: ctx.canManage }))
  );
  // A page of an app's versions, newest first; `before` (the last one shown) asks for the next.
  router.register(
    "GET",
    `${base}/:slug/versions`,
    home,
    appRoute((request, ctx) => apps.versions(request.params.slug, { before: request.query?.before || null }, ctx.options))
  );
  router.register("POST", `${base}/:slug/restore`, home, appRoute(async (request, ctx) => {
    const app = await apps.find(request.params.slug, ctx.options);
    return app.kind === "view"
      ? views.restore(ctx.actor, app.id, body(request).versionId, ctx.options)
      : apps.restore(ctx.actor, app.id, body(request).versionId, { canManage: ctx.canManage }, ctx.options);
  }));
  // Views (D-55): anyone in the home retires one and brings it back (D-62, D-66).
  router.register("POST", `${base}/:slug/retire`, home, appRoute((request, ctx) => views.retire(ctx, request.params.slug, ctx.options)));
  // Apps: the home's owners and admins remove one and bring it back (D-149); its records stay.
  router.register("POST", `${base}/:slug/remove`, home, handle((request, ctx) => appRemoval.remove(ctx, request.params.slug, ctx.options)));
  // Retired views aren't found by appRoute, so these look them up themselves.
  // The Removed list: retired views and removed apps, each brought back by its own rule.
  router.register("GET", `${base}/retired`, home, handle(async (_request, ctx) => ({
    views: await views.retired(ctx.options),
    apps: await appRemoval.removed(ctx.options),
    canManage: ctx.canManage
  })));
  router.register("POST", `${base}/retired/:slug/bring-back`, home, handle(async (request, ctx) => (
    (await appRemoval.removedApp(request.params.slug, ctx.options))
      ? appRemoval.bringBack(ctx, request.params.slug, ctx.options)
      : views.bringBack(ctx, request.params.slug, ctx.options)
  )));
  // An app's copy of a view takes the newer version, in the app's draft.
  router.register(
    "POST",
    `${base}/:slug/copies/:screen/update`,
    home,
    appRoute((request, ctx) => views.updateCopy(ctx.actor, request.params.slug, request.params.screen, ctx.options))
  );
  // Which of the home's tables changed, as server-sent events from any server, for open views (appsEvents).
  router.register("GET", "/api/w/:workspaceSlug/apps-events", home, appsEvents({ registry, gate, notices, streams, streamPlace }));

  // Tables of the home, with how many records they hold and which apps use them. `app` (an app's id)
  // keeps the tables that app uses and counts only those; `brief` answers the tables alone, without
  // counts or apps, for pickers and filters.
  const data = "/api/w/:workspaceSlug/app-data";
  router.register("GET", `${data}/tables`, home, handle(async (request, ctx) => {
    // Calculated fields' formulas as they were written, and roll-ups' settings, by names (D-78, D-140).
    const homeTables = await registry.loadTables(ctx.options);
    // Only the tables the person may read (D-138), each saying whether they may change it.
    const reachOf = async (table) => [await gate.canReach(ctx, table, "read"), await gate.canReach(ctx, table, "change")];
    const reach = await Promise.all(homeTables.map(reachOf));
    const tables = homeTables
      .map((table, index) => ({
        ...table,
        fields: table.fields.map((field) => fieldByNames(table, field, homeTables)),
        canChange: reach[index][1]
      }))
      .filter((_table, index) => reach[index][0]);
    // The home's people come with them, for person fields' pickers and names.
    if (request.query?.brief === "true") return { tables, people: await homePeople(ctx.options), canManage: ctx.canManage };
    // With `app`, the tables that app uses, each with every app that uses it too, so its details say what it shares.
    const app = request.query?.app ? String(request.query.app) : null;
    const used = await apps.tablesUsed({}, ctx.options);
    const listed = app ? tables.filter((table) => (used.get(table.id) || []).some((entry) => entry.id === app)) : tables;
    // Every live table's count in one statement, however many tables the home has.
    const counted = new Set(listed.filter((table) => !table.obsolete).map((table) => table.id));
    const counts = await gate.counts(ctx, homeTables.filter((table) => counted.has(table.id)));
    return {
      tables: listed.map((table) => ({ ...table, count: counts.get(table.id) ?? null, usedBy: used.get(table.id) || [] })),
      people: await homePeople(ctx.options)
    };
  }));
  // Who may read and change a table's records (D-138): its owners and admins choose, among the home's people.
  router.register("PUT", `${data}/tables/:key/access`, home, handle(async (request, ctx) => {
    if (!ctx.canManage) throw forbidden("Only the home's owners and admins can choose who sees a table.", "apps_table_access_forbidden");
    const input = body(request);
    // Only the people named are looked up, in the query: never every member of the home.
    const named = (Array.isArray(input.people) ? input.people : []).map(String);
    if (new Set(named).size > TABLE_ACCESS_PEOPLE_MOST) throw tooManyPeople();
    const members = await membersAmong(named, ctx.options);
    if (named.some((id) => !members.has(id))) {
      throw new GateError(400, "Everyone named must be in the home.", { code: "apps_table_access_people_unknown" });
    }
    return { table: await registry.chooseAccess(ctx.actor, request.params.key, input, ctx.options) };
  }));
  /** The Data tab's spreadsheet: records of one table, through the data gate (via "data"). */
  const dataCtx = (ctx) => ({ ...ctx, via: { kind: "data" } });
  const records = `${data}/tables/:key/records`;
  const TEXTUAL = new Set(["text", "email", "phone", "choice", "longtext", "url", "sequence", "address"]);
  router.register("GET", records, home, handle(async (request, ctx) => {
    const { table, tables } = await gate.tableFor(request.params.key, ctx.options);
    const q = String(request.query?.search || "").trim().toLowerCase();
    // A calculated field (D-78) isn't stored, so the database can't look in it.
    const searchable = table.fields.filter((field) => !field.obsolete && TEXTUAL.has(field.type) && !isCalculated(field));
    // A search box looks in every text field, case-insensitively.
    const where =
      q && searchable.length
        ? {
            plan: {
              kind: "or",
              items: searchable.map((field) => ({
                kind: "like",
                mode: "contains",
                field: { name: field.id, lower: true },
                value: "state.q"
              }))
            },
            variables: { state: { q: "string" }, params: {} },
            values: { state: { q }, params: {} }
          }
        : null;
    const sortField = table.fields.find((field) => field.key === request.query?.sort || field.id === request.query?.sort);
    // `after` (an export's pages): the live records after that one in id order, never counted (dataGate.js read).
    const [size, keyset] = [Number(request.query?.size) || 50, request.query?.after !== undefined];
    const result = await gate.read(ctx, table.id, keyset ? { page: { size, after: String(request.query.after) } } : {
      where,
      sort: sortField ? [{ field: sortField.id, desc: request.query?.desc === "true" }] : [],
      page: { size, number: Number(request.query?.page) || 1 },
      includeObsolete: request.query?.obsolete === "true"
    });
    return {
      table: {
        id: table.id,
        key: table.key,
        label: table.label,
        titleFieldId: table.titleFieldId,
        fields: table.fields.map((field) => fieldByNames(table, field, tables))
      },
      ...result,
      // The home's currency, which the Data tab shows its money in ("EUR"), or null to show it bare.
      currency: await appsRuntime.homeZone.currencyOf(ctx.options)
    };
  }));
  router.register("POST", records, home, handle((request, ctx) => gate.create(dataCtx(ctx), request.params.key, body(request).values)));
  router.register(
    "PATCH",
    `${records}/:id`,
    home,
    handle((request, ctx) => gate.update(dataCtx(ctx), request.params.key, request.params.id, body(request).values))
  );
  router.register(
    "POST",
    `${records}/:id/obsolete`,
    home,
    handle((request, ctx) => gate.markObsolete(dataCtx(ctx), request.params.key, request.params.id))
  );
  router.register(
    "POST",
    `${records}/:id/restore`,
    home,
    handle((request, ctx) => gate.restore(dataCtx(ctx), request.params.key, request.params.id))
  );
  // A spreadsheet import, the whole file in one request (up to 10,000 rows, written all or none; past the server's usual
  // 1 MB a body, IMPORT_LIMITS.bytes); `dryRun` only checks.
  router.register("POST", `${data}/tables/:key/import`, { ...home, bodyLimit: IMPORT_LIMITS.bytes }, handle((request, ctx) => {
    const { rows, dryRun, firstRow, file } = body(request);
    return gate.importRecords({ ...ctx, via: { kind: "import", file: String(file || "").slice(0, 200) } }, request.params.key, rows, {
      dryRun: dryRun === true,
      firstRow: Number(firstRow) || 2
    });
  }));
  router.register(
    "GET",
    `${records}/:id/history`,
    home,
    // A page of a record's changes, newest first; `before` (the last one shown) asks for the older ones, and `more` says
    // there are.
    handle((request, ctx) => gate.history(ctx, request.params.key, request.params.id, { before: request.query?.before || null }))
  );
  // The records that link to one (D-130), by table and link field, the first page of each.
  router.register(
    "GET",
    `${records}/:id/related`,
    home,
    handle(async (request, ctx) => ({ groups: await gate.related(dataCtx(ctx), request.params.key, request.params.id) }))
  );
  /**
   * A record's file or picture, uploaded (D-130) by someone who may change its table: read with the files' own size limit
   * and picture and video check (D-90) into a scratch folder, then written to the home's Database files and set on the
   * record in one change by the gate.
   */
  router.register("POST", `${records}/:id/files/:field`, home, handle(async (request, ctx) => {
    // Whether they may change the table comes first: a member who can't is refused before any of the upload is read.
    await gate.tableAs(dataCtx(ctx), request.params.key, { forWrite: true });
    const reader = recordUploads();
    if (!reader) throw filesUnavailable();
    const part = await uploads.readSingleMultipartFile(request, { fieldName: "file", label: "File", maxBytes: reader.limit, required: true });
    const scratch = await fs.promises.mkdtemp(path.join(os.tmpdir(), "mercbot-record-file-"));
    try {
      const source = path.join(scratch, "upload");
      await reader.receive(part.stream, {
        origin: "upload",
        workspaceId: ctx.workspaceId,
        userId: ctx.userId,
        botId: null,
        conversationId: null,
        place: null,
        path: null,
        ip: request.ip ?? null
      }, source);
      if (part.stream.truncated) {
        const limitMb = Math.floor(reader.limit / (1024 * 1024));
        throw new GateError(413, `That file is too big to add; the limit is ${limitMb} MB.`, { code: "apps_file_too_big", params: { limitMb } });
      }
      // A request cut short (Cancel, a lost connection) ends its file without an error: what arrived is never set.
      if (request.raw?.readableAborted || request.raw?.aborted) {
        throw new GateError(400, "That file didn't arrive whole: the upload stopped. Try again.", { code: "apps_file_incomplete" });
      }
      const record = await gate.attachFile(dataCtx(ctx), request.params.key, request.params.id, request.params.field, {
        source,
        name: part.fileName,
        type: part.mimeType
      });
      return { record };
    } finally {
      await fs.promises.rm(scratch, { recursive: true, force: true });
    }
  }));

  // Removing a field asks first (impact), then applies everywhere in one save, as the person. On a private table (D-138)
  // its impact is for whom may read the table and its removal for whom may change it; a field no table has is apps' 404.
  const fieldTableReached = async (ctx, fieldId, mode) => {
    const table = (await registry.loadTables(ctx.options)).find((entry) => entry.fields.some((field) => field.id === fieldId));
    if (table && !(await gate.canReach(ctx, table, mode))) {
      throw new GateError(403, `${table.label} is private: you can't ${mode === "change" ? "change" : "see"} it.`, {
        code: "apps_table_private",
        params: { table: table.label }
      });
    }
  };
  router.register("GET", `${data}/fields/:id/impact`, home, handle(async (request, ctx) => {
    await fieldTableReached(ctx, request.params.id, "read");
    return apps.fieldImpact(request.params.id, ctx.options);
  }));
  router.register(
    "POST",
    `${data}/fields/:id/remove`,
    home,
    handle(async (request, ctx) => {
      await fieldTableReached(ctx, request.params.id, "change");
      return apps.removeField(ctx.actor, request.params.id, ctx.options);
    })
  );

  router.register(
    "GET",
    "/api/w/:workspaceSlug/app-activity",
    home,
    // A page of the home's changes, newest first, read one past the page so `more` says whether older ones follow.
    handle(async (request, ctx) => {
      const events = await gate.activity(ctx, {
        table: request.query?.table,
        app: request.query?.app,
        actor: request.query?.actor,
        from: request.query?.from,
        to: request.query?.to,
        before: request.query?.before,
        limit: ACTIVITY_PAGE + 1
      });
      return {
        events: events.slice(0, ACTIVITY_PAGE),
        more: events.length > ACTIVITY_PAGE,
        // Everyone who changed something, for the Activity filter: only when the page asks (its first full read), a step
        // per actor (auditReads.js actors), never on each page or each filter change; `actorsMore` past the first 1,000.
        ...(request.query?.actors === "1" ? await actorsOf(gate, ctx) : {}),
        // The home's currency, which the changes' money shows in, or null to show it bare.
        currency: await appsRuntime.homeZone.currencyOf(ctx.options)
      };
    })
  );

  // Ready-made apps: owners and admins install one as a draft (optionally with sample records).
  router.register(
    "GET",
    "/api/w/:workspaceSlug/apps-templates",
    home,
    handle(async (_request, ctx) => {
      // The shared tables (D-130), each with what it links to and whether this home has it yet.
      const have = new Set((await registry.loadTables(ctx.options)).filter((table) => !table.obsolete).map((table) => table.key));
      const sharedTables = [...CATALOG.values()].map((entry) => ({
        key: entry.key,
        label: entry.label,
        description: entry.description,
        linksTo: needsOf(entry).map((key) => CATALOG.get(key).label),
        ...(entry.extends ? { extends: CATALOG.get(entry.extends).label } : {}),
        inHome: have.has(entry.key)
      }));
      // The gallery reads the BotApps repository's list too (D-216): an app new there shows once read.
      void catalogue.freshenGallery();
      // Each template's app in this home, if it has one: a template makes one app in a home.
      const made = await apps.templateApps(ctx.options);
      const templates = appsRuntime.templateSummaries().map((each) => ({ ...each, inHome: made.get(each.key)?.[0].slug ?? null }));
      return { templates, sharedTables, canManage: ctx.canManage };
    })
  );
  router.register("POST", "/api/w/:workspaceSlug/apps-templates/:key/install", home, handle(async (request, ctx) => {
    if (!ctx.canManage) {
      throw forbidden("Only the home's owners and admins can install a template; or ask the Builder.", "apps_template_install_forbidden");
    }
    // The runtime's install, as the Builder's and the starter apps' are: it makes the shared tables a template uses (D-130).
    // An owner or admin installing it switches on the AI it needs (D-136) and its jobs' notices to the home (D-309).
    const { sample, again, fresh } = body(request);
    const settings = { sample: sample === true, again: again === true, fresh: fresh === true, allowAi: true, allowNotices: true };
    const installed = await appsRuntime.installTemplate(ctx, request.params.key, settings);
    // Installed here, it's published at once, ready to use, as the starter apps are (D-293); one whose draft needs the
    // Builder, or whose publishing is refused (its tests failing, D-175), stays a draft: the install stands, with why.
    if (installed.errors.length) return { ...installed, published: false };
    try {
      await appsRuntime.publishDraft(ctx, installed.app.slug, { canManage: ctx.canManage });
      return { ...installed, published: true };
    } catch (error) {
      if (isRefusal(error)) return { ...installed, published: false, publishError: error.message };
      console.warn(`${installed.app.slug} was installed but couldn't be published; it stays a draft.`, error);
      return { ...installed, published: false, publishError: "It couldn't be published just now: open its draft and publish it." };
    }
  }));

  // The home's look for its apps, and an app's own colour and density; its time zone, and whether anyone chose it
  // (`timeZoneChosen`: until then an owner's or admin's page sets it from their browser's, D-140); its currency.
  router.register(
    "GET",
    "/api/w/:workspaceSlug/apps-theme",
    home,
    handle(async (_request, ctx) => ({
      theme: await apps.homeTheme(ctx.options),
      timeZone: await appsRuntime.homeZone.zoneOf(ctx.options),
      timeZoneChosen: await appsRuntime.homeZone.zoneChosen(ctx.options),
      currency: await appsRuntime.homeZone.currencyOf(ctx.options),
      canManage: ctx.canManage
    }))
  );
  // The home's time zone for its apps (D-140): owners and admins choose, checked before anything else; `unlessChosen`
  // (a page filling it from its browser's) leaves one already chosen.
  router.register("PUT", "/api/w/:workspaceSlug/apps-time-zone", home, handle(async (request, ctx) => {
    if (!ctx.canManage) throw forbidden("Only the home's owners and admins can choose the apps' time zone.", "apps_time_zone_forbidden");
    const { timeZone, unlessChosen } = body(request);
    return { timeZone: await appsRuntime.homeZone.chooseZone(ctx.actor, timeZone, ctx.options, { unlessChosen: unlessChosen === true }) };
  }));
  // The home's currency for its apps' money: owners and admins choose, checked before anything else.
  router.register("PUT", "/api/w/:workspaceSlug/apps-currency", home, handle(async (request, ctx) => {
    if (!ctx.canManage) throw forbidden("Only the home's owners and admins can choose the apps' currency.", "apps_currency_forbidden");
    return { currency: await appsRuntime.homeZone.chooseCurrency(ctx.actor, body(request).currency, ctx.options) };
  }));
  router.register("PUT", "/api/w/:workspaceSlug/apps-theme", home, handle(async (request, ctx) => {
    if (!ctx.canManage) throw forbidden("Only the home's owners and admins can change how apps look.", "apps_style_manage_forbidden");
    return { theme: await apps.setHomeTheme(ctx.actor, body(request).theme, ctx.options) };
  }));
  // An app's name (the owner, 1 Dec): owners and admins, checked before anything else; its address stays.
  router.register("PUT", `${base}/:slug/name`, home, appRoute((request, ctx) => {
    if (!ctx.canManage) throw forbidden("Only the home's owners and admins can rename an app.", "apps_rename_forbidden");
    return icons.rename(ctx.actor, request.params.slug, body(request).name, ctx.options);
  }));
  // An app's picture and colour (D-141): anyone in the home, as its screens are.
  router.register("PUT", `${base}/:slug/icon`, home, appRoute((request, ctx) => icons.set(ctx.actor, request.params.slug, body(request), ctx.options)));
  router.register("PUT", `${base}/:slug/theme`, home, appRoute(async (request, ctx) => {
    if (!ctx.canManage) throw forbidden("Only the home's owners and admins can change how apps look.", "apps_style_manage_forbidden");
    return { theme: await apps.setAppTheme(ctx.actor, request.params.slug, body(request).theme, ctx.options) };
  }));

  // Scripts: an app's (the Logic tab) and the home's with the web addresses they may call.
  registerScripts(router, { home, base, appRoute, body }, { apps, scripts, appsRuntime });

  // Watches of the home's bots, for their Details panel: pause, resume or remove.
  router.register(
    "GET",
    `${base}/watches`,
    home,
    handle(async (request, ctx) => ({ watches: await watches.list({ botId: request.query?.bot || null }, ctx.options) }))
  );
  router.register(
    "PATCH",
    `${base}/watches/:id`,
    home,
    handle((request, ctx) => watches.setEnabled({ id: String(request.params.id) }, body(request).enabled === true, ctx.options))
  );
  router.register(
    "DELETE",
    `${base}/watches/:id`,
    home,
    handle((request, ctx) => watches.remove({ id: String(request.params.id) }, ctx.options))
  );
}

/**
 * A webhook call whose body isn't JSON (bodyTypeRefusal) is answered 415 with its words, as the route answers its
 * refusals, before its body is read: Fastify's own answer would only say "Unsupported Media Type".
 * @param {import("@jskit-ai/kernel/server/types").RuntimeFastify} fastify
 */
export function refuseBodyType(fastify) {
  fastify.addHook("onRequest", async (request, reply) => {
    if (request.method !== "POST" || request.routeOptions?.url !== WEBHOOK_PATH) return;
    // Microsoft's address check comes as text/plain with nothing in it (D-246); the route answers it, and no other.
    if (request.query?.validationToken !== undefined) return;
    const refusal = bodyTypeRefusal(request.headers["content-type"]);
    if (refusal) return reply.code(refusal.statusCode).send({ error: refusal.message, code: refusal.code });
  });
}
