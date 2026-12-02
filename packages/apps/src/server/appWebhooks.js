import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { resolveLocalAuthConfig } from "@jskit-ai/auth-provider-local-core/server/lib/index";
import { passedOn } from "@jskit-ai/resource-runtime/server";

// Webhooks for apps (D-213, the owner, 2 Dec 2026: "a generic way to listen to webhook urls, an app can define its own
// … a script should be able to reply to webhooks, not a bot, or flooding would lead to loss of credit"). A script opens
// an address with webhooks.address(name, { table }) and hands it to another service; each call to it becomes one record
// in that table of the home, which the app's watching job (D-131) takes in a batch. No call ever starts a bot or the
// AI by itself, and calls past an address's limits, too large, repeated or to a closed address are answered without a
// record.

/** The most a call's body may hold. */
export const WEBHOOK_BODY_LIMIT = 256 * 1024;
/** The calls one address takes in a minute and in a day; past either it answers 429 and records nothing. */
export const WEBHOOK_LIMITS = Object.freeze({ minute: 60, day: 2000 });
/** How long a call is kept for its repeats and limits. */
const CALLS_KEPT_DAYS = 30;
// What of a call's headers its record keeps: what services name their calls and sign them with, never a cookie or an
// authorization.
const KEPT_HEADER = /^(?:content-type|user-agent|x-[a-z0-9-]+)$/u;
const SECRET_HEADER = /cookie|authorization|token$/u;
const NAME = /^[a-z][a-z0-9_]{0,39}$/u;
// What a call reads of its address, the home it is in included.
const WEBHOOK_FIELDS = Object.freeze(["id", "workspaceId", "appId", "name", "tableId", "generation", "closedAt"]);

/** An error a call is answered with: its status and words. */
export class WebhookError extends Error {
  constructor(statusCode, message, code) {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
  }
}

/**
 * The key a call is recorded once by: the one its service gives it (Google's channel and message number, a request
 * or delivery id), else its body's hash.
 * @param {Record<string, string>} headers lowercase names
 * @param {string} body
 */
export function callKey(headers, body) {
  if (headers["x-goog-channel-id"] && headers["x-goog-message-number"]) return `goog:${headers["x-goog-channel-id"]}:${headers["x-goog-message-number"]}`;
  const given = headers["x-request-id"] || headers["x-github-delivery"] || headers["x-delivery-id"];
  if (given) return `id:${String(given).slice(0, 190)}`;
  return `sha256:${createHash("sha256").update(body).digest("hex")}`;
}

/** The headers a call's record keeps, as one JSON text. */
export function keptHeaders(headers) {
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
 * @param {() => Date} [dependencies.now]
 */
export function createAppWebhooks({ resources, systemContext, gate, env, now = () => new Date() }) {
  const { appWebhooks, appWebhookCalls } = resources;
  let secret = null;
  // The key addresses are sealed with: the copy's AUTH_LOCAL_SESSION_SECRET, or on a development or test server the one
  // JSKIT's sign-in keeps, as pages' frames are (D-74).
  function key() {
    secret ??= String(env.AUTH_LOCAL_SESSION_SECRET || "").trim() || resolveLocalAuthConfig({ appRoot: process.cwd(), env }).sessionSecret;
    if (!secret) throw new WebhookError(503, "Webhooks can't be reached on this server right now.", "apps_webhooks_unavailable");
    return createHmac("sha256", secret).update("mercbot app webhooks").digest();
  }
  const sealOf = (row) => createHmac("sha256", key()).update(`${row.id}:${row.generation}`).digest("base64url");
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
      if (!NAME.test(String(name || ""))) throw new Error('a webhook\'s name is a–z, 0–9 and _, starting with a letter, such as "google"');
      return (await appWebhooks.queryAll({ filters: { appId: row.appId, name: String(name) } }, options))[0] ?? null;
    };
    return async (operation, args) => {
      if (ctx.practice) throw new Error("webhooks open only in the live app, never on practice data");
      const [name, settings = {}] = args;
      const open = await named(name);
      if (operation === "address") {
        const table = await tableFor(String(settings.table || ""));
        if (!table.fields.some((field) => !field.obsolete && field.key === "body" && ["text", "longtext"].includes(field.type))) {
          throw new Error(`${table.label} needs a "body" field (long text) for a webhook's calls`);
        }
        if (open && !open.closedAt && open.tableId === table.id) return addressOf(open);
        const values = { tableId: table.id, closedAt: null, generation: open ? open.generation + 1 : 1 };
        const saved = open
          ? await appWebhooks.patch(open.id, values, options)
          : await appWebhooks.create({ appId: row.appId, name: String(name), ...values }, options);
        return addressOf(saved);
      }
      if (!open) throw new Error(`this app has no webhook "${name}"`);
      if (operation === "renew") return addressOf(await appWebhooks.patch(open.id, { generation: open.generation + 1, closedAt: null }, options));
      if (operation === "close") {
        await appWebhooks.patch(open.id, { closedAt: now().toISOString() }, { ...options, returning: "none" });
        return true;
      }
      throw new Error(`webhooks.${operation} isn't available here`);
    };
  }

  /** The open address a token names, checked against its seal; null for any other. */
  async function addressed(token, options) {
    const [id, seal, extra] = String(token || "").split(".");
    if (!/^\d{1,18}$/u.test(id || "") || !seal || extra !== undefined) return null;
    const [row] = await appWebhooks.queryAll({ filters: { id }, fields: WEBHOOK_FIELDS }, options);
    if (!row || row.closedAt) return null;
    const expected = Buffer.from(sealOf(row));
    const given = Buffer.from(seal);
    return expected.length === given.length && timingSafeEqual(expected, given) ? row : null;
  }

  /** Whether an address took as many calls as its limits allow, in the last minute or day. */
  async function overLimit(row, options) {
    const at = now().getTime();
    for (const [span, limit] of [[60_000, WEBHOOK_LIMITS.minute], [86_400_000, WEBHOOK_LIMITS.day]]) {
      const filters = { webhookId: row.id, receivedFrom: new Date(at - span).toISOString() };
      const [{ calls = 0 } = {}] = await appWebhookCalls.aggregate({ filters, measures: { calls: { count: "*" } } }, options);
      if (Number(calls) >= limit) return true;
    }
    return false;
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
    const home = { context: systemContext("an app's webhook is called").forWorkspace(row.workspaceId) };
    const text = body === undefined || body === null ? "" : typeof body === "string" ? body : JSON.stringify(body);
    if (Buffer.byteLength(text) > WEBHOOK_BODY_LIMIT) throw new WebhookError(413, "This call is too large for a webhook.", "apps_webhook_too_large");
    if (await overLimit(row, home)) throw new WebhookError(429, "This webhook has taken as many calls as it can for now.", "apps_webhook_busy");
    const lower = Object.fromEntries(Object.entries(headers || {}).map(([name, value]) => [name.toLowerCase(), value]));
    const dedupeKey = callKey(lower, text);
    const fresh = await appWebhookCalls.withTransaction(home, async (txOptions) => {
      const [taken] = await appWebhookCalls.queryAll({ filters: { webhookId: row.id, dedupeKey }, take: 1 }, txOptions);
      if (taken) return false;
      await appWebhookCalls.create({ webhookId: row.id, dedupeKey }, { ...txOptions, returning: "none" });
      return true;
    }).catch((error) => {
      // The same call at once on two servers: the unique key lets one in.
      if (error?.code === "23505" || error?.cause?.code === "23505") return false;
      throw error;
    });
    if (!fresh) return { statusCode: 200, answer: { received: true, repeat: true } };
    const ctx = {
      options: home,
      actor: { type: "system", id: null, name: `Webhook ${row.name}` },
      via: { kind: "webhook", appId: row.appId, webhook: row.name },
      everyone: true
    };
    const table = (await gate.tableFor(row.tableId, home)).table;
    const has = (fieldKey) => table.fields.some((field) => !field.obsolete && field.key === fieldKey);
    try {
      await gate.create(ctx, table.id, {
        body: text,
        ...(has("headers") ? { headers: keptHeaders(lower) } : {}),
        ...(has("received") ? { received: now().toISOString() } : {})
      });
    } catch (error) {
      // No record, so the call isn't kept either: the service's retry is taken as new, never refused as a repeat.
      await appWebhookCalls.deleteWhere({ webhookId: row.id, dedupeKey }, { ...home, returning: "none" });
      throw error;
    }
    return { statusCode: 202, answer: { received: true } };
  }

  /** Removes the calls past their 30 days, in every home. */
  async function prune(options) {
    const before = new Date(now().getTime() - CALLS_KEPT_DAYS * 86_400_000).toISOString();
    await appWebhookCalls.deleteWhere({ receivedBefore: before }, options);
  }

  return Object.freeze({
    forRun,
    receive,
    prune
  });
}
