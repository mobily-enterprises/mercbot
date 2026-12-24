import http from "node:http";
import https from "node:https";
import { isIP } from "node:net";
import { logSideEffect } from "@jskit-ai/kernel/server/runtime/appEnvironment";
import { appEnvironment } from "@jskit-ai/kernel/shared/support/appEnvironment";
import { passedOn } from "@jskit-ai/resource-core/shared/callOptions";
import { isPrivateAddress, publicLookup } from "@local/account/public-address";
import { sealedColumn } from "@local/account/vault-crypto";
import { resolveWorkspaceScopeValue } from "@jskit-ai/resource-runtime/server";
import { GateError } from "./validate.js";
import { refused } from "./hostRefusal.js";

// Outside web services for scripts (D-35, owner 2026-10-29): only https origins a home's owners or
// admins allowed, never private network addresses (checked on the address actually connected to,
// so DNS can't be switched after the check), no redirects, 10 s in all and 1 MB per call. Secret headers
// (API keys) are sealed (the account's sealed values) for their home and address, which name the row for good (the list
// is written whole each time), and added here; scripts never see them. The list is AppsFeature's
// app_web_access, in the home of each call's options. A call that can change something there (any method but
// GET) is an outbound webhook: outside production (APP_ENV, D-87) a test copy checks it like a real one, logs it and
// answers as if it went (D-69), and so does a run in a draft's preview (`simulate`, D-71), which works on practice data.
const TIMEOUT_MS = 10000;
const MAX_BYTES = 1024 * 1024;
const MAX_ORIGINS = 50;
const HEADER = /^[A-Za-z0-9-]{1,64}$/u;
// Headers only the server sets: a script's own Host would send the address's secret headers to another site behind the
// same server or CDN (the call's TLS name follows it), and the others say how the bytes go.
const SERVER_HEADERS = new Set(["host", "connection", "content-length", "transfer-encoding", "te", "trailer", "upgrade", "keep-alive", "proxy-connection"]);
/** What an address's secret headers are sealed for: its row, named by its home and its address. */
const HEADERS = "app_web_access:headers";

/**
 * app_web_access's sealed headers, for the account's re-seal upkeep: read and written with AppsFeature's own handle.
 * @param {Record<string, any>} resources AppsFeature's handles
 * @param {(reason: string) => object} systemContext
 * @returns {import("@local/account/server/types").SealedColumn}
 */
export function webAccessColumn(resources, systemContext) {
  return sealedColumn({
    name: "app_web_access.headers",
    handle: resources.appWebAccess,
    field: "headers",
    place: HEADERS,
    rowOf: (record) => `${record.workspaceId}:${record.origin}`,
    fields: ["workspaceId", "origin"],
    options: () => ({ context: systemContext("seal again scripts' secret headers as the key keeper in use seals now") })
  });
}

function originOf(text) {
  if (!URL.canParse(String(text || ""))) return null;
  const url = new URL(text);
  return ["https:", "http:"].includes(url.protocol) ? url.origin : null;
}

/**
 * The web addresses a home's scripts may call, with their sealed headers (see above).
 * @param {object} dependencies
 * @param {Record<string, import("@jskit-ai/resource-runtime/server/types").ResourceHandle>} dependencies.resources
 *   AppsFeature's handles: appWebAccess and auditEvents.
 * @param {import("@jskit-ai/kernel/server/types").RuntimeEnv} dependencies.env
 * @param {import("@local/account/server/types").SealedValues | null | undefined} dependencies.sealed the account's sealed
 *   values; without them (or a key keeper) no secret header is kept
 * @param {boolean} [dependencies.insecure] Tests only: allows http and local addresses.
 */
export function createWebAccess({ resources, env, sealed, insecure = false }) {
  const { appWebAccess, auditEvents } = resources;
  /** The sealed values, or the refusal while this server can't keep secrets. */
  const sealer = () => {
    if (!sealed?.ready) throw new GateError(503, "Secret headers can't be kept on this server: its vault isn't set up. Save the address without them; whoever runs this copy sets MERCBOT_VAULT_KEY.", { code: "apps_web_vault_key_missing" });
    return sealed;
  };
  /** The row an address's headers are bound to: the call's home and the address. */
  const rowOf = (origin, options) => `${resolveWorkspaceScopeValue(options?.context) ?? ""}:${origin}`;

  /** Sealed secret headers as this server reads them, or null when it can't (no key keeper, another key, or another row). */
  const readable = async (stored, origin, options) => {
    if (!sealed?.ready) return null;
    try {
      return await sealed.open(stored, HEADERS, rowOf(origin, options));
    } catch {
      return null;
    }
  };

  /** The home's addresses with their sealed headers, in origin order. */
  const rowsOf = (options) => appWebAccess.queryAll({ sort: ["origin"], fields: ["origin", "headers"] }, passedOn(options));

  /**
   * The home's addresses as the Scripts tab lists them, each with its secret headers' names. Without the vault key (or
   * with another one than they were sealed with) the names can't be read: the address is still listed, its headers
   * marked `secretHeadersUnavailable`, so the tab still shows what it can.
   */
  async function list(options) {
    const rows = await rowsOf(options);
    return Promise.all(rows.map(async (row) => {
      if (!row.headers) return { origin: row.origin, secretHeaders: [] };
      const headers = await readable(row.headers, row.origin, options);
      if (!headers) return { origin: row.origin, secretHeaders: [], secretHeadersUnavailable: true };
      return { origin: row.origin, secretHeaders: Object.keys(headers) };
    }));
  }

  /**
   * entries: [{ origin, headers?: { name: value } | null }]; a header given as null keeps the
   * value already stored (people never see stored values again).
   */
  async function set(actor, given, options) {
    // No list at all clears it, as an empty one does.
    const entries = given ?? [];
    if (!Array.isArray(entries) || entries.length > MAX_ORIGINS) {
      throw new GateError(400, `Scripts may call at most ${MAX_ORIGINS} addresses: remove one you no longer use first.`, {
        code: "apps_web_origins_too_many",
        params: { max: MAX_ORIGINS }
      });
    }
    const current = new Map((await rowsOf(options)).map((row) => [row.origin, row]));
    const rows = [];
    for (const entry of entries) {
      const origin = originOf(entry?.origin);
      if (!origin || (!insecure && !origin.startsWith("https://"))) {
        const given = entry?.origin ?? "";
        throw new GateError(400, `"${given}" isn't an https address like https://api.example.com.`, {
          code: "apps_web_origin_invalid",
          params: { origin: given }
        });
      }
      if (rows.some((row) => row.origin === origin)) continue;
      const stored = current.get(origin)?.headers ?? null;
      const kept = stored ? await readable(stored, origin, options) : {};
      const given = Object.entries(entry.headers || {});
      // Secret headers this server can't read (no vault key, or another than they were sealed with) are listed with none
      // shown: saved back with none given, they stay as they were, for the key that reads them.
      if (kept === null && !given.length) {
        rows.push({ origin, headers: stored, createdBy: actor });
        continue;
      }
      const headers = {};
      for (const [name, value] of given) {
        if (!HEADER.test(name)) {
          throw new GateError(400, `"${name}" isn't a header name: use letters, digits and hyphens, such as X-Api-Key.`, { code: "apps_web_header_invalid", params: { name } });
        }
        if (SERVER_HEADERS.has(name.toLowerCase())) {
          throw new GateError(400, `"${name}" is a header the server sets itself, so it can't be a secret header: remove it.`, { code: "apps_web_header_server", params: { name } });
        }
        if (value === null || value === undefined) {
          if (kept?.[name] !== undefined) headers[name] = kept[name];
        } else {
          headers[name] = String(value).slice(0, 4000);
        }
      }
      const sealedHeaders = Object.keys(headers).length ? await sealer().seal(headers, HEADERS, rowOf(origin, options)) : null;
      rows.push({ origin, headers: sealedHeaders, createdBy: actor });
    }
    await appWebAccess.withTransaction(passedOn(options), async (txOptions) => {
      await appWebAccess.deleteWhere({}, { ...txOptions, all: true });
      if (rows.length) await appWebAccess.createMany(rows, txOptions);
      await auditEvents.create(
        { actor, via: { kind: "apps" }, action: "schema", changes: { webAccess: rows.map((row) => row.origin) } },
        { ...txOptions, returning: "none" }
      );
    });
    return list(options);
  }

  /** DNS for the request itself: an address that isn't public is refused. */
  const checkedLookup = publicLookup(insecure);

  async function fetch(target, { method = "GET", headers, body = null } = {}, options, { simulate = false } = {}) {
    const origin = originOf(target);
    if (!origin || (!insecure && !origin.startsWith("https://"))) throw refused(`"${target}" isn't an https address`);
    const [row] = await appWebAccess.queryAll({ filters: { origin }, fields: ["headers"] }, passedOn(options));
    if (!row) throw refused(`${origin} isn't on this home's list of addresses scripts may call (BotApp Center → Scripts)`);
    const url = new URL(target);
    // An IPv6 address is written in brackets ([::1]), which isIP doesn't take; node connects to it without a lookup.
    const host = url.hostname.replace(/^\[|\]$/gu, "");
    if (!insecure && isIP(host) && isPrivateAddress(host)) throw refused(`${host} is a private network address`);
    const verb = String(method).toUpperCase();
    if (!["GET", "POST", "PUT", "PATCH", "DELETE"].includes(verb)) throw refused(`method ${method} isn't allowed`);
    const own = Object.keys(headers || {}).find((name) => SERVER_HEADERS.has(name.toLowerCase()));
    if (own) throw refused(`"${own}" is a header the server sets itself: a script's call goes only to the address it names.`);
    const payload = body === null || body === undefined ? null : typeof body === "string" ? body : JSON.stringify(body);
    const sent = Object.fromEntries(
      Object.entries(headers || {})
        .filter(([name]) => HEADER.test(name))
        .map(([name, value]) => [name.toLowerCase(), String(value)])
    );
    if (payload !== null && typeof body !== "string" && !sent["content-type"]) sent["content-type"] = "application/json";
    const secret = row.headers ? await sealer().open(row.headers, HEADERS, rowOf(origin, options)) : {};
    for (const [name, value] of Object.entries(secret)) sent[name.toLowerCase()] = value;
    // Only a call that could change something, outside a draft's practice run, asks where this copy runs.
    const environment = verb === "GET" || simulate ? "" : appEnvironment(env);
    if (verb !== "GET" && environment !== "production") {
      // A draft's practice run reports it to whoever pressed the button instead (D-71).
      if (!simulate) logSideEffect(console, environment, { kind: "webhook", summary: `the script's ${verb} to ${origin}${url.pathname}`, details: { method: verb, origin } });
      return { status: 200, ok: true, headers: { "content-type": "" }, text: "", json: null, simulated: true };
    }
    const client = url.protocol === "https:" ? https : http;
    return new Promise((resolveCall, rejectCall) => {
      // 10 s for the whole call, not only between bytes: an address that keeps sending a little at a time never
      // holds the connection past the run that made it.
      let deadline = null;
      const settled = (done) => (value) => {
        clearTimeout(deadline);
        done(value);
      };
      const resolve = settled(resolveCall);
      const reject = settled(rejectCall);
      const request = client.request(
        url,
        { method: verb, headers: { "user-agent": "Mercbot-script", ...sent }, lookup: checkedLookup, timeout: TIMEOUT_MS },
        (response) => {
          const chunks = [];
          let size = 0;
          response.on("data", (chunk) => {
            size += chunk.length;
            if (size > MAX_BYTES) {
              request.destroy(refused("the answer is larger than 1 MB"));
              return;
            }
            chunks.push(chunk);
          });
          response.on("end", () => {
            const text = Buffer.concat(chunks).toString("utf8");
            const type = String(response.headers["content-type"] || "");
            let json = null;
            if (/json/iu.test(type)) {
              try {
                json = JSON.parse(text);
              } catch {
                json = null;
              }
            }
            resolve({
              status: response.statusCode,
              ok: response.statusCode >= 200 && response.statusCode < 300,
              headers: { "content-type": type, ...(response.headers.location ? { location: response.headers.location } : {}) },
              text,
              json
            });
          });
          response.on("error", reject);
        }
      );
      request.on("timeout", () => request.destroy(refused("the address didn't answer within 10 seconds")));
      // A refusal of its own, or of an address that isn't public, in its words; a socket's error (its addresses, a path on
      // this server) only as the script's host words it (hostRefusal.js hostFailure), kept in the server's log.
      request.on("error", (error) => reject(error?.code === "PRIVATE_ADDRESS" ? refused(error.message) : error));
      deadline = setTimeout(() => request.destroy(refused("the address didn't finish answering within 10 seconds")), TIMEOUT_MS);
      if (payload !== null) request.write(payload);
      request.end();
    });
  }

  return Object.freeze({
    list,
    set,
    fetch
  });
}

/** Pure helpers and data the tests reach directly (rule 64). */
export const __testables = Object.freeze({ originOf });
