import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { resolveLocalAuthConfig } from "@jskit-ai/auth-provider-local-core/server/lib/index";
import { passedOn } from "@jskit-ai/resource-runtime/server";
import { publishGate } from "@local/account/publish-check";
import { accessOf, isPersonal } from "../shared/tableAccess.js";
import { refused } from "./hostRefusal.js";

// Webhooks for apps (D-213, the owner, 2 Dec 2026: "a generic way to listen to webhook urls, an app can define its own
// … a script should be able to reply to webhooks, not a bot, or flooding would lead to loss of credit"). A script opens
// an address with webhooks.address(name, { table }) and hands it to another service; each call to it becomes one record
// in that table of the home, which the app's watching job (D-35) takes in a batch. No call ever starts a bot or the
// AI by itself, and calls past an address's limits, too large, repeated or to a closed address are answered without a
// record. A copy built on Mercbot may refuse every call to a home (`mercbot.publish-check`, D-267), as its host does for
// a home it took down: 403 in Mercbot's own words, asked before anything of the call is read or kept.

/** The most a call's body may hold. */
export const WEBHOOK_BODY_LIMIT = 256 * 1024;
/** The calls one address takes in a minute and in a day; past either it answers 429 and records nothing. */
export const WEBHOOK_LIMITS = Object.freeze({ minute: 60, day: 2000 });
/** How long a call is kept for its repeats and limits. */
const CALLS_KEPT_DAYS = 30;
// What of a call's headers its record keeps: what services name their calls with, never a cookie, an authorization or
// a sender's credential (a key, a secret, a password, a token, or a signature made with one), as everyone in the home
// reads the record.
const KEPT_HEADER = /^(?:content-type|user-agent|x-[a-z0-9-]+)$/u;
const SECRET_HEADER = /cookie|auth|token|key|secret|passw|signature|hmac/u;
const NAME = /^[a-z][a-z0-9_]{0,39}$/u;
// What a call reads of its address, the home it is in included.
const WEBHOOK_FIELDS = Object.freeze(["id", "workspaceId", "appId", "name", "tableId", "generation", "closedAt"]);

/**
 * The addresses whose service checks them first by sending a code to send back (Microsoft Graph's validationToken): the
 * calendar layer's for Outlook (D-246, scriptCalendars.js). Only those answer it.
 */
const ECHOES_CHECK = /^calendar_outlook$/u;
/** The longest code such a check is answered with. */
const CHECK_MOST = 1024;

/** Where another service calls an app's webhook. */
export const WEBHOOK_PATH = "/api/hooks/:token";
// What a call's body may be (the owner, 2 Dec 2026): JSON, or none, as Google's notices are.
const JSON_TYPE = /^application\/(?:[\w.+-]+\+)?json$/u;

/** An error a call is answered with: its status and words. */
export class WebhookError extends Error {
  constructor(statusCode, message, code) {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
  }
}

/**
 * Why a call's body is refused before anything reads it (D-213): a webhook takes JSON or no body, so a form, as some
 * services send by default, or any other kind is answered 415 with words its sender can act on. Null when it's taken.
 * @param {unknown} contentType the call's Content-Type header, if any
 */
export function bodyTypeRefusal(contentType) {
  const type = String(contentType || "").split(";")[0].trim().toLowerCase();
  if (!type || JSON_TYPE.test(type)) return null;
  return new WebhookError(415, `A webhook takes a JSON body (application/json), or none: this call's is ${type.slice(0, 100)}.`, "apps_webhook_json_only");
}

/** The longest name a call's service gives it that its key keeps as given (its column holds 200): a longer one is kept by its hash. */
const KEY_GIVEN_MOST = 190;
const sha256 = (text) => createHash("sha256").update(text).digest("hex");
/** A call's key of `kind` from a name its sender gave: as given when short, else its hash, so a longer one fits its column. */
const keyed = (kind, given) => (given.length <= KEY_GIVEN_MOST ? `${kind}:${given}` : `${kind}-sha256:${sha256(given)}`);

/**
 * The key a call is recorded once by: the one its service gives it (Google's channel and message number, a request
 * or delivery id), else its body's hash.
 * @param {Record<string, string>} headers lowercase names
 * @param {string} body
 */
function callKey(headers, body) {
  if (headers["x-goog-channel-id"] && headers["x-goog-message-number"]) return keyed("goog", `${headers["x-goog-channel-id"]}:${headers["x-goog-message-number"]}`);
  const given = headers["x-request-id"] || headers["x-github-delivery"] || headers["x-delivery-id"];
  if (given) return keyed("id", String(given));
  return `sha256:${sha256(body)}`;
}

/** The headers a call's record keeps, as one JSON text. */
function keptHeaders(headers) {
  const kept = Object.entries(headers || {})
    .filter(([name]) => KEPT_HEADER.test(name) && !SECRET_HEADER.test(name))
    .map(([name, value]) => [name, String(value).slice(0, 500)]);
  return JSON.stringify(Object.fromEntries(kept));
}

/**
 * @param {object} dependencies
 * @param {Record<string, import("@jskit-ai/resource-runtime/server/types").ResourceHandle>} dependencies.resources
 *   appWebhooks and appWebhookCalls
 * @param {(why: string) => any} dependencies.systemContext
 * @param {import("./types.js").DataGate} dependencies.gate
 * @param {Record<string, any>} dependencies.env
 * @param {import("@local/account/publish-check").PublishCheck | null} [dependencies.publishCheck] a copy's check of what
 *   a home publishes beyond itself (D-267); none allows every call
 * @param {() => Date} [dependencies.now] the server's time, which a closed address keeps; a call's is the database's
 */
export function createAppWebhooks({ resources, systemContext, gate, env, publishCheck = null, now = () => new Date() }) {
  const { appWebhooks, appWebhookCalls } = resources;
  const mayPublish = publishGate(publishCheck);
  let secret = null;
  // The key addresses are sealed with: the copy's AUTH_LOCAL_SESSION_SECRET, or on a development or test server the one
  // JSKIT's sign-in keeps, as pages' frames are (D-74).
  function key() {
    secret ??= String(env.AUTH_LOCAL_SESSION_SECRET || "").trim() || resolveLocalAuthConfig({ appRoot: process.cwd(), env }).sessionSecret;
    if (!secret) throw new WebhookError(503, "Webhooks can't be reached on this server right now.", "apps_webhooks_unavailable");
    return createHmac("sha256", secret).update("mercbot app webhooks").digest();
  }
  const sealOf = (row) => createHmac("sha256", key()).update(`${row.id}:${row.generation}`).digest("base64url");
  /**
   * A token another service echoes with each call, sealed by the server from what it names (a home's calendar, D-246),
   * so it is never kept where a person or a script reads it, and checked by sealing again.
   * @param {string} text
   */
  const seal = (text) => createHmac("sha256", key()).update(`token ${text}`).digest("base64url");
  const base = () => String(env.APP_PUBLIC_URL || `http://localhost:${env.PORT}`).replace(/\/+$/u, "");
  const addressOf = (row) => `${base()}/api/hooks/${row.id}.${sealOf(row)}`;

  /**
   * A run's webhooks host functions (scripts.js realHost): `address(name, { table })` opens the app's address of that
   * name (or answers the open one) whose calls become records of `table`; `renew(name)` gives it a new address, the
   * old one answering no more; `close(name)` stops it. `tableFor(key)` is the run's.
   * @param {object} ctx the run's
   * @param {{ appId: string, workspaceId: string }} row the script's
   * @param {(key: string) => Promise<any>} tableFor
   */
  function forRun(ctx, row, tableFor) {
    const options = passedOn(ctx.options);
    const named = async (name) => {
      if (!NAME.test(String(name || ""))) throw refused('a webhook\'s name is a–z, 0–9 and _, starting with a letter, such as "google"');
      return (await appWebhooks.queryAll({ filters: { appId: row.appId, name: String(name) } }, options))[0] ?? null;
    };
    return async (operation, args) => {
      // A secret a script hands another service with an address, such as Google's channel token, from the server's
      // random source: a script's own Math.random() follows the clock (D-217).
      if (operation === "token") return randomBytes(24).toString("base64url");
      if (ctx.practice) throw refused("webhooks open only in the live app, never on practice data");
      const [name, settings = {}] = args;
      const open = await named(name);
      if (operation === "address") {
        const table = await tableFor(String(settings.table || ""));
        if (!table.fields.some((field) => !field.obsolete && field.key === "body" && ["text", "longtext"].includes(field.type))) {
          throw refused(`${table.label} needs a "body" field (long text) for a webhook's calls`);
        }
        // A call is written by nobody of the home, so a table only some may change, or each person's own, would refuse
        // every one of them.
        const closedTo = isPersonal(table) ? "each person's own" : accessOf(table).change !== "everyone" ? "private" : null;
        if (closedTo) throw refused(`${table.label} is ${closedTo}: a webhook's calls come from no one in the home, so only a table everyone may change takes them`);
        if (open && !open.closedAt && open.tableId === table.id) return addressOf(open);
        const values = { tableId: table.id, closedAt: null, generation: open ? open.generation + 1 : 1 };
        const saved = open
          ? await appWebhooks.patch(open.id, values, options)
          : await appWebhooks.create({ appId: row.appId, name: String(name), ...values }, options);
        return addressOf(saved);
      }
      if (!open) throw refused(`this app has no webhook "${name}"`);
      if (operation === "renew") return addressOf(await appWebhooks.patch(open.id, { generation: open.generation + 1, closedAt: null }, options));
      if (operation === "close") {
        await appWebhooks.patch(open.id, { closedAt: now().toISOString() }, { ...options, returning: "none" });
        return true;
      }
      throw refused(`webhooks.${operation} isn't available here`);
    };
  }

  /** The open address of an app still in the home (not removed) a token names, checked against its seal; null for any other. */
  async function addressed(token, options) {
    const [id, seal, extra] = String(token || "").split(".");
    if (!/^\d{1,18}$/u.test(id || "") || !seal || extra !== undefined) return null;
    const [row] = await appWebhooks.queryAll({ filters: { id, appLive: true }, fields: WEBHOOK_FIELDS }, options);
    if (!row || row.closedAt) return null;
    const expected = Buffer.from(sealOf(row));
    const given = Buffer.from(seal);
    return expected.length === given.length && timingSafeEqual(expected, given) ? row : null;
  }

  /**
   * Refuses a call to an app of a home the copy's publish check refuses (D-267), in Mercbot's own words: its sender is
   * another service, never told why.
   * @param {{ workspaceId: string, appId: string }} row the address's
   */
  async function refuseUnpublished(row) {
    const answer = await mayPublish({ kind: "webhook", workspaceId: row.workspaceId, subjectId: row.appId });
    if (!answer.ok) throw new WebhookError(403, "This webhook isn't taking calls.", "apps_webhook_refused");
  }

  /**
   * Whether an address took as many calls as its limits allow, in the last minute or day, on the database's clock (D-15):
   * a server whose own clock is off counts as every other does. Asked in the transaction that keeps the call, under the
   * address's row lock, so calls at once, on any server, are counted one after another.
   */
  async function overLimit(row, options) {
    for (const [seconds, limit] of [[60, WEBHOOK_LIMITS.minute], [86_400, WEBHOOK_LIMITS.day]]) {
      const filters = { webhookId: row.id, receivedWithinSeconds: seconds };
      const [{ calls = 0 } = {}] = await appWebhookCalls.aggregate({ filters, measures: { calls: { count: "*" } } }, options);
      if (Number(calls) >= limit) return true;
    }
    return false;
  }

  /**
   * A service's check of an address before it sends anything (Microsoft Graph's `validationToken`, D-246): the code sent
   * back as it came, as plain text, only by an open address of a kind that is checked so; nothing is recorded.
   * @param {string} token the address's own, from its path
   * @param {unknown} code the code the service sent
   * @returns {Promise<string>}
   */
  async function echoCheck(token, code) {
    const row = await addressed(token, { context: systemContext("a service checks an app's webhook address") });
    if (!row || !ECHOES_CHECK.test(row.name)) throw new WebhookError(404, "There is no webhook at this address.", "apps_webhook_missing");
    await refuseUnpublished(row);
    const text = String(code ?? "");
    if (!text || text.length > CHECK_MOST) throw new WebhookError(400, "That check's code isn't one a webhook answers.", "apps_webhook_check");
    return text;
  }

  /**
   * One call to an address (POST /api/hooks/:token): its record made in the address's table, or why not.
   * @param {{ token: string, headers: Record<string, any>, body: unknown }} call
   * @returns {Promise<{ statusCode: number, answer: object }>}
   */
  async function receive({ token, headers, body }) {
    const system = { context: systemContext("an app's webhook is called") };
    const row = await addressed(token, system);
    if (!row) throw new WebhookError(404, "There is no webhook at this address.", "apps_webhook_missing");
    await refuseUnpublished(row);
    const home = { context: systemContext("an app's webhook is called").forWorkspace(row.workspaceId) };
    const text = body === undefined || body === null ? "" : typeof body === "string" ? body : JSON.stringify(body);
    if (Buffer.byteLength(text) > WEBHOOK_BODY_LIMIT) throw new WebhookError(413, "This call is too large for a webhook.", "apps_webhook_too_large");
    const lower = Object.fromEntries(Object.entries(headers || {}).map(([name, value]) => [name.toLowerCase(), value]));
    const dedupeKey = callKey(lower, text);
    const ctx = {
      options: home,
      actor: { type: "system", id: null, name: `Webhook ${row.name}` },
      via: { kind: "webhook", appId: row.appId, webhook: row.name },
      everyone: true
    };
    const table = (await gate.tableFor(row.tableId, home)).table;
    const has = (fieldKey) => table.fields.some((field) => !field.obsolete && field.key === fieldKey);
    // The call is kept, by its key and the database's time (the limits' and the 30 days' clock, D-15), and made a record
    // in one transaction: one its table refuses is kept nowhere, so its service's retry is no repeat. The address's row is
    // locked first, so its limits hold for calls at once (overLimit).
    const fresh = await appWebhookCalls.withTransaction(home, async (txOptions) => {
      await appWebhooks.lock(row.id, { ...txOptions, fields: ["id"], lockMode: "noKeyUpdate" });
      if (await overLimit(row, txOptions)) throw new WebhookError(429, `This webhook takes at most ${WEBHOOK_LIMITS.minute} calls a minute and ${WEBHOOK_LIMITS.day.toLocaleString("en")} a day: send this call again later.`, "apps_webhook_busy");
      const [taken] = await appWebhookCalls.queryAll({ filters: { webhookId: row.id, dedupeKey }, take: 1 }, txOptions);
      if (taken) return false;
      // Its time is the database's own (received_at's default), read back only for a table whose `received` says it.
      const received = has("received");
      const kept = await appWebhookCalls.create({ webhookId: row.id, dedupeKey }, received ? txOptions : { ...txOptions, returning: "none" });
      const values = { body: text, ...(has("headers") ? { headers: keptHeaders(lower) } : {}), ...(received ? { received: kept.receivedAt } : {}) };
      await gate.create(ctx, table.id, values, { txOptions });
      return true;
    }).catch((error) => {
      // The same call at once on two servers: the unique key lets one in.
      if (error?.code === "23505" || error?.cause?.code === "23505") return false;
      throw error;
    });
    if (!fresh) return { statusCode: 200, answer: { received: true, repeat: true } };
    return { statusCode: 202, answer: { received: true } };
  }

  /** Removes the calls past their 30 days on the database's clock, in every home. */
  async function prune(options) {
    await appWebhookCalls.deleteWhere({ receivedDaysAgo: CALLS_KEPT_DAYS }, options);
  }

  return Object.freeze({
    forRun,
    seal,
    // The copy's public address, which the layers' notices addresses start with (layerSchedule.js, D-254).
    base,
    echoCheck,
    receive,
    prune
  });
}
