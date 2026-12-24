import { createHash } from "node:crypto";
import { passedOn } from "@jskit-ai/resource-runtime/server";
import { publicFetch } from "@local/account/public-address";
import { SEALED_COLUMN_SEARCH } from "@local/account/vault-crypto";
import { SEALED_AT } from "./sealedAt.js";
import { AppBusyError, busyFor } from "./appRequests.js";
import { ConnectionError, callbackUrl, credentials } from "./oauth.js";
import { storedRegistrations } from "./connectorAppsRepository.js";

// The general connector (D-34): one way to connect every app that hosts its own connection point for
// AI assistants, a remote MCP server. A plugin says where it is (plugin.json "mcp": { "url" }) and
// everything else comes from the app itself, the way the MCP authorization flow describes:
// - the app answers an unsigned call with 401 and where its sign-in is described (protected resource
//   metadata, RFC 9728), which names its sign-in server (RFC 8414 metadata);
// - this copy registers itself there once (dynamic client registration, RFC 7591) and keeps that
//   registration in connector_apps, as the apps ask: registering again would orphan people's sign-ins.
//   An app without self-registration uses this copy's own registered app from Env (plugin.json "mcp": { "env" });
// - people sign in with PKCE through the same callback, consent screen and account rows as Google's
//   (connections.js), naming the app's address as the resource (RFC 8707);
// - its actions are its MCP tools, listed and called over the Streamable HTTP transport.
// An app each person reaches at their own address (plugin.json "mcp": { "address" }, D-265: a Vibe64 workspace) is
// signed in to at the account's address, each address being a sign-in server of its own with its own registration; it
// may ask the person things on its own pages while an action runs (URL elicitation, "elicitation": "url"), and may tell
// of events on a stream this copy holds open ("stream"). An app that signs in with a key instead (D-288,
// mcpKeyCredentials.js) is sent the key alone, and, for a key that acts for whoever the caller names (a home's key,
// D-290), the person it acts as (Act-As-User), each request, as docs/mcp-keys.md says.

const PROTOCOL_VERSION = "2025-06-18";
// The protocol's version that has URL elicitation, for an app that asks people things on its own pages (D-265).
const ELICITING_VERSION = "2025-11-25";
const DISCOVERY_MS = 15000;
const CALL_MS = 60000;
const TOOL_PAGES = 10;
// How many redirects a description's address may take, each checked like the address itself.
const REDIRECTS = 3;
// The most one message of an app's stream may hold: an app at an address a person gives could otherwise send one that
// never ends, which a held stream would keep growing until the server ran out of memory.
const MESSAGE_CHARS = 8 * 1024 * 1024;
// The most one answer read whole may hold (a description, a registration, a sign-in's keys, an action's result), for
// the same reason.
const ANSWER_BYTES = 8 * 1024 * 1024;
// The links one action may put in front of the person (D-265): an app asks for one a request (a secret, a save to
// confirm), so a few are plenty; each is a line in their chat, and each shown starts the action's wait again.
const LINKS_MOST = 3;
// The messages a held stream may send in a minute (D-265): each event is a line in the person's chat and a notification
// on their devices, so an app that sends more is stopped and listened to again after its pause (connectorStreams.js).
const STREAM_MOST = 60;
const STREAM_WINDOW_MS = 60000;
// Who this copy is, as each conversation with an app starts.
const INITIALIZE = Object.freeze({ protocolVersion: PROTOCOL_VERSION, capabilities: {}, clientInfo: { name: "Mercbot", version: "1" } });
// The same for an app that asks people things on its own pages: Mercbot shows its links, never a form of the app's
// (a value the person types never passes through Mercbot or a model).
const ELICITING = Object.freeze({ ...INITIALIZE, protocolVersion: ELICITING_VERSION, capabilities: { elicitation: { url: {} } } });
const initializeFor = (plugin) => (plugin.mcp.elicitation === "url" ? ELICITING : INITIALIZE);
// MCP's "this needs the person on the app's own page first" error (URLElicitationRequiredError).
const ELICITATION_REQUIRED = -32042;

/** The app refused the key it was sent (401 or 403): connectorAccounts.js renews it once, or signs the account out. */
export class ConnectorAuthError extends Error {}

/**
 * The app took the key but not the person it was asked to act as (`Act-As-User`, D-290): 403 to a request that named
 * someone. The key stays good; the person it named has no user there, or the key may not act as them (docs/mcp-keys.md).
 */
export class ActAsRefusedError extends Error {}

const plain = (url) => String(url || "").replace(/\/+$/u, "");

const TOO_BIG = "integrations_connector_too_big";

/** The refusal of a message or an answer past its limit, `what` naming which. */
const tooBig = (name, what, bytes) =>
  new ConnectionError(502, `${name} sent more than ${bytes / 1048576} MB in one ${what}.`, { code: TOO_BIG, params: { app: name } });

/** What a failed read answers instead (`fallback`), but for an answer past its limit, which is the call's refusal. */
const readOr = (fallback) => (error) => {
  if (error?.code === TOO_BIG) throw error;
  return fallback;
};

/**
 * `fetch` whose answers, but an event stream (read a message at a time, eachEvent), fail once past ANSWER_BYTES as they
 * are read: an app at an address a person gives could otherwise answer without end, and be held whole.
 * @param {typeof fetch} fetch
 * @param {string} name the app's, for the refusal
 * @returns {typeof fetch}
 */
function capped(fetch, name) {
  return async (url, init) => {
    const response = await fetch(url, init);
    if (!response.body || (response.headers.get("content-type") || "").includes("text/event-stream")) return response;
    let read = 0;
    const body = response.body.pipeThrough(new TransformStream({
      transform(chunk, controller) {
        read += chunk.byteLength;
        if (read > ANSWER_BYTES) controller.error(tooBig(name, "answer", ANSWER_BYTES));
        else controller.enqueue(chunk);
      }
    }));
    return new Response(body, { status: response.status, statusText: response.statusText, headers: response.headers });
  };
}

/**
 * Why the app's sign-in couldn't be found or used, `why` in a few words. An address inside Mercbot's own network says so
 * (trying again won't change it); an app each person reaches at their own address (D-265) names the address tried, which
 * may be mistyped, and how to give another: remove the account and add it again.
 * @param {{ name: string, mcp: { url: string, address?: object } }} plugin the app at its address
 * @param {string} why
 */
function unavailable(plugin, why) {
  const inside = /^(.+) is a private network address$/u.exec(why)?.[1];
  const own = plugin.mcp.address ? new URL(plugin.mcp.url).host : "";
  const reason = inside ? `: ${inside} isn't an address on the internet, so Mercbot doesn't connect to it.` : ` (${why}).`;
  const retry = inside ? "" : own ? "; if it is, try again in a few minutes." : " Try again in a few minutes.";
  const another = own ? ` If that isn't your ${plugin.name} address, remove this account and add it again with the right one${retry || "."}` : retry;
  return new ConnectionError(502, `Couldn't reach ${plugin.name}'s sign-in${own ? ` at ${own}` : ""}${reason}${another}`, {
    code: "integrations_connector_discovery_failed",
    params: { app: plugin.name, reason: why, ...(own ? { address: own } : {}) }
  });
}

/**
 * The key an app's registration is kept under in connector_apps: its id, or for an app each person reaches at their own
 * address (D-265), its id and a hash of that address, as each address is a sign-in server of its own.
 * @param {{ id: string, mcp: { url: string, address?: object } }} plugin
 */
export function registrationKey(plugin) {
  if (!plugin.mcp.address) return plugin.id;
  return `${plugin.id}@${createHash("sha256").update(plain(plugin.mcp.url)).digest("hex").slice(0, 24)}`;
}

/**
 * The search entries connector_apps' owns entry adds: `pluginIds`, the registrations kept under any of these keys, and
 * `idAfter`, which the re-seal upkeep walks forward by (sealedAt.js).
 */
export const CONNECTOR_APP_FILTERS = Object.freeze({
  ...SEALED_COLUMN_SEARCH,
  pluginIds: { type: "array", actualField: "pluginId", filterOperator: "in", items: { type: "string" } }
});

/** The app a registration key is of. */
const appOfKey = (key) => String(key).split("@")[0];

/**
 * The app as one account reaches it (D-265): for an app each person reaches at their own address, the catalogue's entry
 * with the account's address as its connection point; any other app as the catalogue has it.
 * @param {{ name: string, mcp?: { url?: string, address?: object } }} plugin
 * @param {string | null | undefined} address the account's
 */
export function atAddress(plugin, address) {
  if (!plugin?.mcp?.address) return plugin;
  if (!address) {
    throw new ConnectionError(409, `This ${plugin.name} account has no address: remove it, then add it again with your ${plugin.name} address.`, {
      code: "integrations_connector_address_missing",
      params: { app: plugin.name }
    });
  }
  return { ...plugin, mcp: { ...plugin.mcp, url: address } };
}

/**
 * The connection point a person gives for an app each person reaches at their own address (D-265), as it is kept: https
 * (http only with `local`, a test copy's stand-ins on this machine), a host with a dot in it (a name alone is no
 * address), no name or password in it, nothing after its path,
 * and the app's own path (plugin.json "address": { "path" }) when they gave none. A bare name (`acme`) becomes the
 * address this copy's configuration makes of it (`fromName`, "https://{name}.example.com/mcp"), where it says one.
 * Whether it's public is checked when it's reached (publicFetch).
 * @param {{ name: string, mcp: { address: { path?: string, fromName?: string, example?: string } } }} plugin
 * @param {unknown} typed what the person gave
 * @param {{ local?: boolean }} [options]
 */
export function connectionPoint(plugin, typed, { local = false } = {}) {
  const { path = "", fromName = "", example = "" } = plugin.mcp.address || {};
  const given = String(typed ?? "").trim();
  const named = fromName && /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/iu.test(given) ? fromName.replace("{name}", given.toLowerCase()) : given;
  const text = /^[a-z][a-z0-9+.-]*:\/\//iu.test(named) ? named : `https://${named}`;
  const url = given && URL.canParse(text) ? new URL(text) : null;
  const usable = url && (url.protocol === "https:" || (local && url.protocol === "http:")) && url.hostname.includes(".") && !url.username && !url.password;
  if (!usable) {
    throw new ConnectionError(400, `That isn't a ${plugin.name} address. Give your ${plugin.name} workspace's address${example ? `, such as ${example}` : ""}.`, {
      code: "integrations_connector_address_invalid",
      params: { app: plugin.name }
    });
  }
  url.search = "";
  url.hash = "";
  // An app with no path of its own (CompAS: a workspace's MCP address) is reached only at the address given in full: its
  // server's bare address names no workspace.
  if (url.pathname === "/" && !path) {
    throw new ConnectionError(400, `That's ${plugin.name}'s own address, not a workspace's. Give your ${plugin.name} workspace's MCP address${example ? `, such as ${example}` : ""}.`, {
      code: "integrations_connector_address_invalid",
      params: { app: plugin.name }
    });
  }
  if (url.pathname === "/") url.pathname = path;
  if (url.href.length > 300) {
    throw new ConnectionError(400, `That ${plugin.name} address is too long.`, { code: "integrations_connector_address_invalid", params: { app: plugin.name } });
  }
  return url.href;
}

/**
 * A link an app asks Mercbot to show the person (URL elicitation, D-265), as Mercbot shows it: on the app's own address
 * only (https, or http for an app on this machine in tests), so an app can't send people to someone else's page in its
 * name. Null for anything else: a form of the app's own, which Mercbot never shows (its values would pass through it),
 * or a link elsewhere.
 * @param {{ mcp: { url: string } }} plugin the app at its address
 * @param {Record<string, unknown> | null | undefined} params the elicitation's
 * @returns {{ url: string, message: string, elicitationId: string } | null}
 */
export function shownLink(plugin, params) {
  if (params?.mode !== "url" || !URL.canParse(String(params.url || ""))) return null;
  const link = new URL(String(params.url));
  const app = new URL(plugin.mcp.url);
  if (link.origin !== app.origin || !["https:", "http:"].includes(link.protocol)) return null;
  return {
    url: link.href,
    message: String(params.message || "").replace(/\s+/gu, " ").trim().slice(0, 300),
    elicitationId: String(params.elicitationId || "")
  };
}

/** An address's path without its trailing slash, "" for the root. */
const pathOf = (url) => (url.pathname === "/" ? "" : url.pathname.replace(/\/+$/u, ""));

/**
 * Whether an address the app's sign-in names is as safe as the app's own: https for an https app, so nothing between
 * Mercbot and the app can swap its sign-in or read a code or key on the way (a plain http app is a stand-in on this
 * machine, in tests).
 * @param {string} url
 * @param {URL} resource the app's connection point
 */
function safe(url, resource) {
  if (!URL.canParse(String(url || ""))) return false;
  const { protocol } = new URL(url);
  return protocol === "https:" || (protocol === "http:" && resource.protocol === "http:");
}

/** The well-known addresses a sign-in server's description may be at, for an issuer with or without a path. */
function metadataUrls(issuer) {
  const url = new URL(issuer);
  const path = pathOf(url);
  if (!path) return [`${url.origin}/.well-known/oauth-authorization-server`, `${url.origin}/.well-known/openid-configuration`];
  return [
    `${url.origin}/.well-known/oauth-authorization-server${path}`,
    `${url.origin}/.well-known/openid-configuration${path}`,
    `${url.origin}${path}/.well-known/openid-configuration`
  ];
}

/** One parameter of a WWW-Authenticate challenge, e.g. resource_metadata="https://…". */
function challengeParam(header, name) {
  return new RegExp(`${name}="([^"]*)"`, "u").exec(String(header || ""))?.[1] || "";
}

/** Where nothing can show a link the app asks to show (an app's script, a sign-in): it is declined. */
const declineLinks = async () => false;

/** The first email address in a text, or null. */
const firstEmail = (text) => /[^\s"'<>(),;:]+@[^\s"'<>(),;:]+\.[A-Za-z]{2,}/u.exec(String(text || ""))?.[0] || null;

/**
 * What a tool answered, as text for a bot: its text parts, the text of any resources it returned,
 * links by address, and its structured answer when it gave nothing else.
 * @param {{ content?: object[], structuredContent?: unknown }} result
 */
export function resultText(result) {
  const parts = (result?.content || []).map((part) => {
    if (part?.type === "text") return part.text;
    if (part?.type === "resource") return part.resource?.text ?? `(a file: ${part.resource?.uri || "no address"})`;
    if (part?.type === "resource_link") return `${part.name || "A link"}: ${part.uri}`;
    if (part?.type === "image" || part?.type === "audio") return `(${part.type === "image" ? "a picture" : "a sound"} the app sent)`;
    return "";
  }).filter(Boolean);
  if (!parts.length && result?.structuredContent !== undefined) parts.push(JSON.stringify(result.structuredContent));
  return parts.join("\n\n");
}

/**
 * Each message of a stream of server-sent events, in order, to `visit` with its event's id, until `visit` answers true
 * (true) or the stream ends (false). An event that isn't JSON is skipped; one past MESSAGE_CHARS is an error.
 * @param {{ name: string }} plugin
 */
async function eachEvent(plugin, body, visit) {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) return false;
      buffer += decoder.decode(value, { stream: true }).replace(/\r\n/gu, "\n");
      let end;
      while ((end = buffer.indexOf("\n\n")) >= 0) {
        const lines = buffer.slice(0, end).split("\n");
        buffer = buffer.slice(end + 2);
        const data = lines.filter((line) => line.startsWith("data:")).map((line) => line.slice(5).replace(/^ /u, "")).join("\n");
        const eventId = lines.find((line) => line.startsWith("id:"))?.slice(3).trim() || "";
        let message = null;
        try {
          message = data ? JSON.parse(data) : null;
        } catch {
          message = null;
        }
        if (message && (await visit(message, eventId))) return true;
      }
      if (buffer.length > MESSAGE_CHARS) throw tooBig(plugin.name, "message", MESSAGE_CHARS);
    }
  } finally {
    reader.cancel().catch(() => {});
  }
}

/** The connector_apps row of an app that signs in with a key (D-288): no registration, only its actions, once listed. */
const keyedRow = async (plugin, key, sealed) => ({
  pluginId: key,
  redirectUri: "none: signs in with a key",
  server: { url: plugin.mcp.url, signsIn: "key" },
  client: await sealed({}, SEALED_AT.connectorClient, key),
  updatedAt: new Date().toISOString()
});

/**
 * The general connector, on connector_apps.
 * @param {object} dependencies
 * @param {object} dependencies.connectorApps the connector_apps handle
 * @param {import("@jskit-ai/kernel/server/types").RuntimeEnv} dependencies.env
 * @param {(value: unknown, place: string, row: string) => Promise<object>} dependencies.sealed seals a value for its row:
 *   a registration's client for its registration key (sealedAt.js)
 * @param {(value: object, place: string, row: string) => Promise<any>} dependencies.opened opens a value on its row
 * @param {typeof fetch} [dependencies.fetch] how apps are reached: publicFetch() (tests: a stand-in, or publicFetch(true))
 * @param {ReadonlyArray<object>} dependencies.catalogue the apps, whose stored actions storedTools reads
 */
export function createConnector({ connectorApps, env, sealed, opened, fetch: fetchImpl = publicFetch(), catalogue }) {
  /** A request that failed, as no answer (null); a private address the app's sign-in leads to is the reason it can't. */
  const unanswered = (plugin) => (error) => {
    if (/ is a private network address$/u.test(String(error?.message))) throw unavailable(plugin, error.message);
    return null;
  };

  /** How the connector reaches an app's addresses: every answer read whole capped (capped). */
  const reach = (plugin) => capped(fetchImpl, plugin.name);

  /** The JSON at an address the app's description names, or null; a redirect is followed only to a safe address. */
  async function getJson(plugin, url, resource) {
    let next = url;
    for (let hop = 0; hop <= REDIRECTS && safe(next, resource); hop += 1) {
      const response = await reach(plugin)(next, {
        headers: { accept: "application/json", "user-agent": "Mercbot" },
        redirect: "manual",
        signal: AbortSignal.timeout(DISCOVERY_MS)
      }).catch(unanswered(plugin));
      const location = response && response.status >= 300 && response.status < 400 ? response.headers.get("location") : null;
      if (!location) return response?.ok ? response.json().catch(readOr(null)) : null;
      await response.body?.cancel().catch(() => {});
      next = URL.canParse(location, next) ? new URL(location, next).href : "";
    }
    return null;
  }

  /**
   * How the app is signed in to, from what it says about itself: its connection point asked without a
   * key answers 401 and where its description is; failing that, the well-known addresses; an app with
   * no description at all is its own sign-in server (the 2025-03-26 rules).
   */
  async function discover(plugin) {
    const resource = new URL(plugin.mcp.url);
    const probe = await fetchImpl(resource.href, {
      method: "POST",
      headers: { accept: "application/json, text/event-stream", "content-type": "application/json", "user-agent": "Mercbot" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 0, method: "initialize", params: initializeFor(plugin) }),
      redirect: "manual",
      signal: AbortSignal.timeout(DISCOVERY_MS)
    }).catch(unanswered(plugin));
    if (!probe) throw unavailable(plugin, "no answer");
    const challenge = probe.headers.get("www-authenticate") || "";
    await probe.body?.cancel().catch(() => {});
    const path = pathOf(resource);
    const candidates = [
      challengeParam(challenge, "resource_metadata"),
      `${resource.origin}/.well-known/oauth-protected-resource${path}`,
      `${resource.origin}/.well-known/oauth-protected-resource`
    ].filter(Boolean);
    let described = null;
    for (const url of new Set(candidates)) {
      described = await getJson(plugin, url, resource);
      if (described?.resource) break;
      described = null;
    }
    // The description must be of this very address, or another app could be passing itself off as it.
    if (described && plain(described.resource) !== plain(resource.href)) throw unavailable(plugin, "it described another address");
    const issuer = described?.authorization_servers?.[0] || resource.origin;
    if (!safe(issuer, resource)) throw unavailable(plugin, "its sign-in server isn't on https");
    let server = null;
    for (const url of metadataUrls(issuer)) {
      server = await getJson(plugin, url, resource);
      if (server?.issuer) break;
      server = null;
    }
    if (!server || plain(server.issuer) !== plain(issuer)) throw unavailable(plugin, "its sign-in server didn't describe itself");
    if (!server.authorization_endpoint || !server.token_endpoint) throw unavailable(plugin, "its sign-in server has no sign-in address");
    // Codes, keys and the person's sign-in go only to https addresses the sign-in server itself names.
    const endpoints = ["authorization_endpoint", "token_endpoint", "registration_endpoint", "revocation_endpoint"].filter((name) => server[name]);
    if (endpoints.some((name) => !safe(server[name], resource))) throw unavailable(plugin, "its sign-in isn't on https");
    // People's sign-ins are protected with PKCE (S256), which the MCP rules require the server to offer.
    if (!server.code_challenge_methods_supported?.includes("S256")) throw unavailable(plugin, "its sign-in doesn't offer PKCE");
    const asked = challengeParam(challenge, "scope");
    const scopes = plugin.mcp.scopes || (asked ? asked.split(" ") : described?.scopes_supported || []);
    return {
      // The connection point this was found from: a new one in the catalogue (the app moved) is found again.
      url: plugin.mcp.url,
      issuer: server.issuer,
      authorization_endpoint: server.authorization_endpoint,
      token_endpoint: server.token_endpoint,
      ...(server.registration_endpoint ? { registration_endpoint: server.registration_endpoint } : {}),
      ...(server.revocation_endpoint ? { revocation_endpoint: server.revocation_endpoint } : {}),
      ...(server.authorization_response_iss_parameter_supported ? { authorization_response_iss_parameter_supported: true } : {}),
      code_challenge_methods_supported: server.code_challenge_methods_supported,
      resource: described?.resource || null,
      scopes
    };
  }

  // Registers with the app (RFC 7591) as a public client using PKCE; or, at the catalogue's own address only, this
  // copy's app from Env: at a person's own address (D-265) the sign-in server is theirs, and would get its secret.
  async function register(plugin, server) {
    if (!server.registration_endpoint) {
      const app = plugin.mcp.env && !plugin.mcp.address ? credentials({ env: plugin.mcp.env }, env) : null;
      if (app) return { id: app.id, secret: app.secret, method: "client_secret_post" };
      throw new ConnectionError(409, `${plugin.name} doesn't let Mercbot register itself, and no ${plugin.name} app is set up on this copy.`, {
        code: "integrations_connector_unregistered",
        params: { app: plugin.name }
      });
    }
    const response = await reach(plugin)(server.registration_endpoint, {
      method: "POST",
      headers: { accept: "application/json", "content-type": "application/json", "user-agent": "Mercbot" },
      body: JSON.stringify({
        client_name: "Mercbot",
        redirect_uris: [callbackUrl(env)],
        grant_types: ["authorization_code", "refresh_token"],
        response_types: ["code"],
        token_endpoint_auth_method: "none"
      }),
      redirect: "manual",
      signal: AbortSignal.timeout(DISCOVERY_MS)
    }).catch(unanswered(plugin));
    const body = response ? await response.json().catch(readOr({})) : {};
    if (!response?.ok || !body.client_id) {
      // Why, in the app's words: its description, or each field it refused, as Calendly answers
      // (`errors: { redirect_uri: ["must start with https in Production."] }`).
      const refused = body.errors && typeof body.errors === "object" ? Object.entries(body.errors) : [];
      const fields = refused.map(([field, reasons]) => `${field} ${[].concat(reasons).join(", ")}`).join("; ");
      const said = [body.error, body.error_description || fields].filter(Boolean).join(": ").slice(0, 200).replace(/[.\s]+$/u, "")
        || `status ${response?.status ?? "none"}`;
      console.error(`Registering with ${plugin.name} failed: ${said}`);
      throw new ConnectionError(502, `${plugin.name} didn't let Mercbot register for sign-in (${said}).`, {
        code: "integrations_connector_registration_refused",
        params: { app: plugin.name, reason: said }
      });
    }
    const method = body.token_endpoint_auth_method || (body.client_secret ? "client_secret_basic" : "none");
    return { id: body.client_id, secret: body.client_secret || null, method };
  }

  async function storedRow(key, options) {
    const [row] = await connectorApps.queryAll({ filters: { pluginId: key }, fields: ["redirectUri", "server", "client", "tools"] }, passedOn(options));
    return row || null;
  }

  /**
   * The app's sign-in, as a provider for createOAuth (its sign-in server, the client this copy registered and the
   * resource): from connector_apps, or found and registered now (any server may start a sign-in another
   * finishes, and one may register again while another still runs, so each reads the table: D-15). A registration for
   * another return address (this copy moved) or found at another connection point (the app moved) is replaced; of two
   * servers registering at once, the first one stored wins.
   * @param {{ id: string, name: string, mcp: { url: string, env?: string, scopes?: string[] } }} plugin the app at its
   *   address (atAddress)
   * @param {object} options
   */
  async function provider(plugin, options) {
    const redirectUri = callbackUrl(env);
    const key = registrationKey(plugin);
    let row = await storedRow(key, options);
    if (!row || row.redirectUri !== redirectUri || row.server?.url !== plugin.mcp.url) {
      const server = await discover(plugin);
      const client = await sealed(await register(plugin, server), SEALED_AT.connectorClient, key);
      const fields = { redirectUri, server, client, updatedAt: new Date().toISOString() };
      if (row) {
        await connectorApps.patch(String(row.id), fields, { ...passedOn(options), returning: "none", missing: "skip" });
      } else {
        await connectorApps.createMany([{ pluginId: key, ...fields }], { ...passedOn(options), onConflict: { keys: ["pluginId"], action: "ignore" } });
      }
      row = await storedRow(key, options);
    }
    return {
      name: plugin.name,
      server: row.server,
      client: await opened(row.client, SEALED_AT.connectorClient, key),
      resource: row.server.resource,
      scopes: plugin.mcp.scopes || row.server.scopes || [],
      params: {},
      // The code exchange, renewals and withdrawals reach its sign-in server as discovery did: public addresses only, each
      // answer capped, each given up after oauth.js's ANSWER_MS.
      fetch: reach(plugin)
    };
  }

  /** Forgets the app's registration, which it no longer knows (invalid_client): the next sign-in registers again. */
  async function forget(plugin, options) {
    await connectorApps.deleteWhere({ pluginId: registrationKey(plugin) }, passedOn(options));
  }

  /**
   * What this copy answers a request the app sends it: a ping; a link to show the person (URL elicitation, D-265),
   * accepted once `show` has put it in front of them, declined when it isn't one Mercbot shows (shownLink) or nothing
   * shows it; anything else (a form, a model of Mercbot's, its folders) refused.
   */
  async function answerFor(plugin, message, show) {
    if (message.method === "ping") return { result: {} };
    if (message.method === "elicitation/create") {
      const link = shownLink(plugin, message.params);
      const shown = link
        ? await show(link).catch((error) => {
          console.warn(`Showing ${plugin.name}'s link to the person failed, so it was declined: ${error?.message || error}`);
          return false;
        })
        : false;
      return { result: { action: shown ? "accept" : "decline" } };
    }
    return { error: { code: -32601, message: "Mercbot doesn't offer that." } };
  }

  /**
   * One conversation with the app's connection point over Streamable HTTP: it starts (initialize),
   * runs `work` with its `request` (and `listen`, the app's own stream), then ends. Every conversation is short and
   * starts afresh, so any server may hold the next one (D-15), but for a held stream (D-265). `access` is the account's
   * key and its own way to the app, which waits each request's turn in the account's Request pace (D-96): the work's
   * requests go that way, each one the app does something for, while opening and ending the session, answering the
   * app's own requests and listening are the protocol's own messages, sent directly. Right after a sign-in, before an
   * account uses it, the key alone: every request is sent directly, as every sign-in step is. An app that answers busy
   * (429, or 503 with a Retry-After) is an AppBusyError either way. A request waits `timeout` for its answer, from its
   * start or from the last link the app asked to show the person (`onLink`), who answers on the app's page meanwhile.
   * `access.actAs` names the person a key acts as (D-288), and `state.actingAs` keeps who the app says it acted as.
   * @param {object} plugin
   * @param {{ token: string, fetch?: typeof fetch, actAs?: string }} access
   */
  async function conversation(plugin, { token, fetch: given = fetchImpl, actAs = "" }, work, { timeout = CALL_MS, onLink = declineLinks } = {}) {
    // Each answer read whole is capped, sent in the account's pace or directly.
    const [paced, direct] = [capped(given, plugin.name), reach(plugin)];
    const state = { session: "", version: "", lastEvent: "", actingAs: "" };
    let nextId = 0;

    const headers = (extra) => ({
      authorization: `Bearer ${token}`,
      ...(actAs ? { "act-as-user": actAs } : {}),
      "user-agent": "Mercbot",
      ...(state.session ? { "mcp-session-id": state.session } : {}),
      ...(state.version ? { "mcp-protocol-version": state.version } : {}),
      ...extra
    });

    /** A request that failed on the way: the app busy for now (D-96), too slow, or out of reach. */
    const lost = (error) => {
      // The app busy for now (D-96): nothing was sent, or it did nothing; the caller says when to try again.
      if (error instanceof AppBusyError || error instanceof ConnectionError) return error;
      const late = error?.name === "TimeoutError";
      return new ConnectionError(502, late ? `${plugin.name} took too long to answer.` : `Couldn't reach ${plugin.name}. Try again in a few minutes.`, {
        code: late ? "integrations_connector_slow" : "integrations_connector_unreachable",
        params: { app: plugin.name }
      });
    };

    /** Answers a request the app sent (answerFor), directly: the app answers it 202 with no body. */
    async function respond(message, shownAgain) {
      const reply = await answerFor(plugin, message, async (link) => {
        const shown = Boolean(await onLink(link));
        if (shown) shownAgain();
        return shown;
      });
      const response = await fetchImpl(plugin.mcp.url, {
        method: "POST",
        headers: headers({ accept: "application/json, text/event-stream", "content-type": "application/json" }),
        body: JSON.stringify({ jsonrpc: "2.0", id: message.id, ...reply }),
        redirect: "manual",
        signal: AbortSignal.timeout(DISCOVERY_MS)
      }).catch(() => null);
      await response?.body?.cancel().catch(() => {});
    }

    async function post(message, send = paced) {
      // The request's time, started again by a link shown to the person.
      const stop = new AbortController();
      let timer = null;
      const arm = () => {
        clearTimeout(timer);
        timer = setTimeout(() => stop.abort(new DOMException(`${plugin.name} took too long to answer.`, "TimeoutError")), timeout);
        timer.unref();
      };
      arm();
      try {
        // The key goes only to the connection point itself: an answer sending it elsewhere is an error.
        const response = await send(plugin.mcp.url, {
          method: "POST",
          headers: headers({ accept: "application/json, text/event-stream", "content-type": "application/json" }),
          body: JSON.stringify({ jsonrpc: "2.0", ...message }),
          redirect: "manual",
          signal: stop.signal
        }).catch((error) => {
          // Whatever shape the abort takes on the way, this request's own time running out is the reason.
          throw lost(stop.signal.aborted ? stop.signal.reason : error);
        });
        if (response.status === 401 || response.status === 403) {
          await response.body?.cancel().catch(() => {});
          if (response.status === 403 && actAs) throw new ActAsRefusedError(`${plugin.name} won't act as ${actAs} with the key.`);
          throw new ConnectorAuthError(`${plugin.name} refused the key (${response.status}).`);
        }
        const busy = response.ok ? null : await busyFor(response);
        if (busy !== null) {
          await response.body?.cancel().catch(() => {});
          throw new AppBusyError(plugin.name, busy);
        }
        if (!response.ok) {
          // The app's own words, short; a web page (a proxy's error page) is no words for a bot, so only its status is.
          const page = /html/iu.test(response.headers.get("content-type") || "");
          const text = page ? "" : (await response.text().catch(() => "")).replace(/\s+/gu, " ").trim();
          const said = text.startsWith("<") ? "" : text.slice(0, 200);
          if (page) await response.body?.cancel().catch(() => {});
          throw new ConnectionError(502, `${plugin.name} answered with an error (status ${response.status}${said ? `: ${said}` : ""}).`, {
            code: "integrations_connector_failed",
            params: { app: plugin.name, status: response.status }
          });
        }
        state.session = response.headers.get("mcp-session-id") || state.session;
        state.actingAs = String(response.headers.get("acting-as-user") || "").slice(0, 200) || state.actingAs;
        if (message.id === undefined) {
          await response.body?.cancel().catch(() => {});
          return null;
        }
        const type = response.headers.get("content-type") || "";
        let answer = null;
        try {
          if (type.includes("text/event-stream")) {
            await eachEvent(plugin, response.body, async (event) => {
              if (event.id === message.id && ("result" in event || "error" in event)) {
                answer = event;
                return true;
              }
              // The app asks something of this copy while it works on the request (a link to show the person).
              if (event.method && event.id !== undefined) await respond(event, arm);
              return false;
            });
          } else {
            answer = [].concat(await response.json().catch(readOr(null))).find((entry) => entry?.id === message.id);
          }
        } catch (error) {
          throw lost(stop.signal.aborted ? stop.signal.reason : error);
        }
        if (!answer) {
          throw new ConnectionError(502, `${plugin.name} didn't answer.`, { code: "integrations_connector_silent", params: { app: plugin.name } });
        }
        if (answer.error) {
          // The app needs the person on its own page first (D-265): the links it names, for the caller to show.
          if (answer.error.code === ELICITATION_REQUIRED && Array.isArray(answer.error.data?.elicitations)) {
            return { elicitationsRequired: answer.error.data.elicitations };
          }
          const said = String(answer.error.message || "an error").slice(0, 300);
          throw new ConnectionError(502, `${plugin.name} refused that: ${said}`, {
            code: "integrations_connector_refused",
            params: { app: plugin.name, reason: said }
          });
        }
        return answer.result;
      } finally {
        clearTimeout(timer);
      }
    }

    /**
     * The app's own stream (GET, D-265) until it ends or `signal` aborts: once it's open, `onOpen` (not waited for, as
     * the stream is read meanwhile), then each notification to `onNotification`, each request the app sends answered
     * (respond). Answers "ended" when the app closed it, "gone" when the session is no more (404), "none" when the app
     * offers no stream (405), "stopped" when `signal` aborted; more than STREAM_MOST messages in a minute end it
     * (integrations_connector_flooding).
     */
    async function listen(signal, onNotification, onOpen) {
      const response = await fetchImpl(plugin.mcp.url, {
        method: "GET",
        headers: headers({ accept: "text/event-stream", ...(state.lastEvent ? { "last-event-id": state.lastEvent } : {}) }),
        redirect: "manual",
        signal
      }).catch((error) => {
        if (signal.aborted) return null;
        throw lost(error);
      });
      if (!response) return "stopped";
      if (response.status === 401 || response.status === 403) {
        await response.body?.cancel().catch(() => {});
        throw new ConnectorAuthError(`${plugin.name} refused the key (${response.status}).`);
      }
      if (response.status === 404 || response.status === 405) {
        await response.body?.cancel().catch(() => {});
        return response.status === 404 ? "gone" : "none";
      }
      if (!response.ok || !(response.headers.get("content-type") || "").includes("text/event-stream")) {
        await response.body?.cancel().catch(() => {});
        throw new ConnectionError(502, `${plugin.name} answered with an error (status ${response.status}).`, {
          code: "integrations_connector_failed",
          params: { app: plugin.name, status: response.status }
        });
      }
      // What the app is asked once its stream can carry the answers (the app's notifications go only to an open stream).
      onOpen().catch((error) => console.warn(`Asking ${plugin.name} for what its stream tells failed: ${error?.message || error}`));
      // When each of the last minute's messages came: past STREAM_MOST of them, the stream is stopped.
      const heard = [];
      try {
        await eachEvent(plugin, response.body, async (event, eventId) => {
          const now = Date.now();
          while (heard.length && heard[0] <= now - STREAM_WINDOW_MS) heard.shift();
          if (heard.length >= STREAM_MOST) {
            throw new ConnectionError(502, `${plugin.name} sent more than ${STREAM_MOST} messages in a minute, so Mercbot stopped listening to it for now.`, {
              code: "integrations_connector_flooding",
              params: { app: plugin.name }
            });
          }
          heard.push(now);
          if (eventId) state.lastEvent = eventId;
          if (event.method && event.id !== undefined) await respond(event, () => {});
          else if (event.method) await onNotification(event);
          return false;
        });
      } catch (error) {
        if (signal.aborted) return "stopped";
        throw lost(error);
      }
      return signal.aborted ? "stopped" : "ended";
    }

    const request = (method, params) => post({ id: ++nextId, method, params });
    const started = await post({ id: ++nextId, method: "initialize", params: initializeFor(plugin) }, direct);
    state.version = started?.protocolVersion || PROTOCOL_VERSION;
    await post({ method: "notifications/initialized" }, direct);
    try {
      return await work(request, { listen, state });
    } finally {
      if (state.session) {
        // Ending the session is a courtesy the app may not offer; nothing waits on it.
        fetchImpl(plugin.mcp.url, {
          method: "DELETE",
          headers: { ...headers({}), "mcp-session-id": state.session, "mcp-protocol-version": state.version },
          redirect: "manual",
          signal: AbortSignal.timeout(5000)
        }).then((response) => response.body?.cancel(), () => {});
      }
    }
  }

  /** Every tool the app lists, as `{ name, title, description, inputSchema, annotations }`. */
  async function listTools(request) {
    const tools = [];
    let cursor;
    for (let page = 0; page < TOOL_PAGES; page += 1) {
      const result = await request("tools/list", cursor ? { cursor } : {});
      for (const tool of result?.tools || []) {
        if (!tool?.name) continue;
        tools.push({
          name: String(tool.name),
          title: tool.title || tool.annotations?.title || "",
          description: String(tool.description || ""),
          inputSchema: tool.inputSchema || { type: "object" },
          annotations: tool.annotations || {}
        });
      }
      cursor = result?.nextCursor;
      if (!cursor) break;
    }
    return tools;
  }

  /** The app's actions, for an account's key and its own way to the app. */
  function tools(plugin, access) {
    return conversation(plugin, access, listTools);
  }

  /**
   * One action, with its input: what the app answered (`content`, `isError`). An app may ask the person something on its
   * own page while it works (URL elicitation, D-265): each link it asks to show goes to `onLink`, which answers whether
   * the person now has it in front of them, and the call waits CALL_MS from the last link shown. An app that answers it
   * needs the person first (ELICITATION_REQUIRED), or no answer in that time, makes the call `waiting`, with the `links`
   * shown, the person answering on the app's page. A value they type there never passes through Mercbot. At most
   * LINKS_MOST links are shown; the app is told no to any after them.
   * @param {(link: { url: string, message: string, elicitationId: string }) => Promise<boolean>} [onLink]
   */
  async function call(plugin, access, name, input, { onLink = declineLinks } = {}) {
    const links = [];
    // Past LINKS_MOST, a link is declined unshown, so it starts the wait no more.
    const show = async (link) => {
      if (links.length >= LINKS_MOST) return false;
      const shown = Boolean(await onLink(link));
      if (shown) links.push(link);
      return shown;
    };
    const waiting = () => ({ content: [], isError: false, waiting: true, links });
    try {
      const result = await conversation(plugin, access, (request) => request("tools/call", { name, arguments: input || {} }), { onLink: show });
      if (!result?.elicitationsRequired) return links.length ? { ...result, links } : result;
      for (const params of result.elicitationsRequired) {
        const link = shownLink(plugin, params);
        if (link) await show(link);
      }
      if (links.length) return waiting();
      throw new ConnectionError(502, `${plugin.name} needs the person on its own page first, and sent no link Mercbot can show.`, {
        code: "integrations_connector_link_unshown",
        params: { app: plugin.name }
      });
    } catch (error) {
      // The app is still waiting for the person on its page: what it asked is in front of them.
      if (links.length && error?.code === "integrations_connector_slow") return waiting();
      throw error;
    }
  }

  /**
   * One account's events (D-265), until `signal` aborts or the app ends them: a conversation that listens on the app's
   * stream and, once it's open, hands `onOpen` its way of asking the app things on this very connection (`request`):
   * what to watch, as the app's watches live on the connection that made them. Each notification goes to
   * `onNotification`, each link the app asks to show to `onLink`. Answers why it ended (listen's "ended", "gone", "none"
   * or "stopped"); the key refused is a ConnectorAuthError.
   * @param {{ signal: AbortSignal, onOpen: (request: (method: string, params: object) => Promise<any>) => Promise<void>,
   *   onNotification: (message: object) => Promise<void>, onLink: (link: object) => Promise<boolean> }} handlers
   */
  function stream(plugin, access, { signal, onOpen, onNotification, onLink }) {
    const work = (request, { listen }) => listen(signal, onNotification, () => onOpen(request));
    return conversation(plugin, access, work, { timeout: DISCOVERY_MS, onLink });
  }

  /**
   * Right after a sign-in: the app's actions, and who signed in, to label the account. An app names a
   * tool that says who the person is (plugin.json "mcp": { "whoami" }), whose answer's first email
   * address, or else its name, is the label; an app each person reaches at their own address is labelled with that
   * address's host when it says nothing else (D-265). `actingAs`: who an app whose key acts for whoever is named says it
   * acted as (D-288).
   * @param {object} plugin
   * @param {string | { token: string, actAs?: string }} given the key, or the key and who it acts as
   */
  async function signedIn(plugin, given) {
    const access = typeof given === "string" ? { token: given } : { token: given.token, actAs: given.actAs || "" };
    return conversation(plugin, access, async (request, { state }) => {
      const listed = await listTools(request);
      let label = null;
      if (plugin.mcp.whoami && listed.some((tool) => tool.name === plugin.mcp.whoami)) {
        const text = resultText(await request("tools/call", { name: plugin.mcp.whoami, arguments: {} }).catch(() => null));
        label = firstEmail(text);
      }
      if (!label && plugin.mcp.address) label = new URL(plugin.mcp.url).host;
      return { tools: listed, label: label ? label.slice(0, 200) : null, actingAs: state.actingAs };
    }, { timeout: DISCOVERY_MS });
  }

  /**
   * The app's actions as the switches on its page show them, stored when they change. An app that signs in with a key
   * (D-288) has no registration to keep them with: `create` makes its row, naming no sign-in, the first time.
   */
  async function storeTools(plugin, listed, options, { create = false } = {}) {
    const shown = listed.map((tool) => ({
      id: tool.name,
      name: tool.title || tool.name,
      reads: tool.annotations?.readOnlyHint === true
    }));
    const key = registrationKey(plugin);
    if (create) await connectorApps.createMany([await keyedRow(plugin, key, sealed)], { ...passedOn(options), onConflict: { keys: ["pluginId"], action: "ignore" } });
    const row = await storedRow(key, options);
    if (!row || JSON.stringify(row.tools || []) === JSON.stringify(shown)) return;
    await connectorApps.patch(String(row.id), { tools: shown, updatedAt: new Date().toISOString() }, { ...passedOn(options), returning: "none", missing: "skip" });
  }

  /**
   * Every connector app's actions as last stored, by app: `{ id, name, reads }`. An app each person reaches at their own
   * address (D-265) has a registration for each address: its actions for a home are the first of the home's own
   * registrations, at the addresses of `accounts` (the home's), that listed any, never another home's; none for an app
   * the home has no account of. One row an app, read by its key in the one statement with every other app's one
   * registration.
   * @param {object} options
   * @param {Array<{ pluginId: string, address?: string | null }>} [accounts] the home's accounts
   */
  async function storedTools(options, accounts = []) {
    // Each app reached at one address keeps its one registration under its id (registrationKey).
    const plainKeys = catalogue.filter((entry) => entry.mcp && !entry.mcp.address).map(registrationKey);
    const homeKeys = new Map();
    for (const account of accounts) {
      const plugin = catalogue.find((entry) => entry.id === account.pluginId);
      if (!plugin?.mcp?.address || !account.address) continue;
      homeKeys.set(plugin.id, [...new Set([...(homeKeys.get(plugin.id) || []), registrationKey(atAddress(plugin, account.address))])]);
    }
    const rows = await storedRegistrations(connectorApps, { plainKeys, homeKeys }, options);
    return new Map(rows.map((row) => [appOfKey(row.pluginId), row.tools || []]));
  }

  /**
   * Forgets the registrations at the addresses of `removed` accounts that no account, in any home, uses any more (`inUse`,
   * D-265): a new account there registers again. An app reached at one address keeps its one registration. One read and
   * one delete however many were removed; an address written with its last slash or without is one workspace, with one
   * registration (registrationKey), so an account at either keeps it.
   * @param {Array<{ pluginId: string, address?: string | null }>} removed
   * @param {(pluginIds: string[], addresses: string[], options: object) => Promise<Array<{ pluginId: string, address: string }>>} inUse
   */
  async function forgetUnused(removed, inUse, options) {
    const plugins = new Map(catalogue.filter((entry) => entry.mcp?.address).map((entry) => [entry.id, entry]));
    const keyOf = (pluginId, address) => registrationKey(atAddress(plugins.get(pluginId), address));
    const gone = new Map();
    for (const account of removed) {
      if (plugins.has(account.pluginId) && account.address) gone.set(keyOf(account.pluginId, account.address), account);
    }
    if (!gone.size) return;
    const spellings = [...gone.values()].flatMap((account) => [plain(account.address), `${plain(account.address)}/`]);
    const used = await inUse([...new Set([...gone.values()].map((account) => account.pluginId))], [...new Set(spellings)], options);
    for (const row of used) gone.delete(keyOf(row.pluginId, row.address));
    if (gone.size) await connectorApps.deleteWhere({ pluginIds: [...gone.keys()] }, passedOn(options));
  }

  return Object.freeze({
    provider,
    forget,
    tools,
    call,
    stream,
    signedIn,
    storeTools,
    storedTools,
    forgetUnused
  });
}
