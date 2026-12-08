import { X509Certificate } from "node:crypto";
import { isStagingOrProduction } from "@jskit-ai/kernel/shared/support/appEnvironment";

// Mercbot's OpenBao keeper of each home's Vault key (D-264, D-285): OpenBao's transit engine, at the address whoever runs
// the copy gives (MERCBOT_OPENBAO_*), in use once all five settings are set; without them Mercbot's own keeper, under
// MERCBOT_VAULT_KEY, keeps the home keys (localKeeper.js). A home's key is sent to OpenBao to be locked or unlocked, the
// home's id as its derivation context (the transit key is made with derived=true), and OpenBao's own key never leaves it.
// The keeper signs in with AppRole (role id and secret id), renews its token before it expires and signs in again when a
// renewal is refused, all checked before each call, so nothing runs while it's idle. The policy allows only encrypt,
// decrypt and rewrap of that one transit key, and reading its metadata (its newest version). No message or log line
// carries an id, token, key or value: only the operation and OpenBao's status. Mercbot keeps unlocked keys a few
// minutes, so a failure is one refused request, said to the person as the keeper being unreachable. It calls only the
// address its settings give, over https in staging and production (or on this machine), never following a redirect,
// and reads an answer only up to what OpenBao could send; settings it can't use safely leave the server starting and the
// keeper refusing every home key. Given its private authority's certificate (MERCBOT_OPENBAO_CA_CERTIFICATE), it trusts
// that authority alone for OpenBao's certificate, which must name OpenBao's address; without it, Node's own. Every
// failure is the keeper's own (`unreachable`, so the Vault key upkeep stops at it rather than try each home) except
// OpenBao refusing one lock with 400 to decrypt or rewrap: another home's, or damaged.

/** The five settings the keeper reads, all or none. */
export const OPENBAO_SETTINGS = Object.freeze([
  "MERCBOT_OPENBAO_URL",
  "MERCBOT_OPENBAO_ROLE_ID",
  "MERCBOT_OPENBAO_SECRET_ID",
  "MERCBOT_OPENBAO_TRANSIT_MOUNT",
  "MERCBOT_OPENBAO_TRANSIT_KEY"
]);

/**
 * The private authority that signed OpenBao's certificate, as PEM: optional, and on its own it turns nothing on. Given,
 * the keeper trusts that authority alone; without it, Node's own trust.
 */
export const OPENBAO_CA_SETTING = "MERCBOT_OPENBAO_CA_CERTIFICATE";

/** How long one call to OpenBao may take, and how long its newest key version is trusted before it's asked again. */
const CALL_MS = 10 * 1000;
const VERSION_MS = 5 * 60 * 1000;
/**
 * The least time between two sign-ins a refusal (403) asks for. A revoked token is replaced at once, but an OpenBao
 * that refuses the keeper whatever its token (its policy changed) would otherwise get a sign-in, and keep a new token,
 * for every call: one per home in the upkeep.
 */
const REFUSED_SIGN_IN_MS = 60 * 1000;
/** The most of an answer read: OpenBao's are a few hundred bytes, its key's description a few KB. */
const ANSWER_KB = 64;

/** One PEM certificate, and only that: OpenBao's authority (or a bundle of them) is given as nothing else. */
const PEM_CERTIFICATE = /-----BEGIN CERTIFICATE-----[A-Za-z0-9+/=\s]+-----END CERTIFICATE-----/gu;

/** A mount path's segment: letters, digits, '.', '_' and '-', never `.` or `..`. */
const SEGMENT = /^(?!\.{1,2}$)[A-Za-z0-9_.-]+$/u;

/** A failure that would be the same for every home, marked so the Vault key upkeep stops at it. */
const keeperOwn = (error) => Object.assign(error instanceof Error ? error : new Error(String(error)), { unreachable: true });

/**
 * The settings OpenBao is reached with, or null when none is set (Mercbot's own keeper is then used). Some but
 * not all, or a mount that isn't a path is a mistake that stops the server, naming it.
 * @param {import("@jskit-ai/kernel/server/types").RuntimeEnv} env
 * The authority's certificate given on one line, its line breaks written `\n`, is read with them.
 * @returns {{ url: string, roleId: string, secretId: string, transitMount: string, keyName: string, caCertificate: string } | null}
 */
export function openBaoSettings(env) {
  const value = (name) => String(env?.[name] ?? "").trim();
  const values = OPENBAO_SETTINGS.map(value);
  if (values.every((setting) => !setting)) return null;
  const missing = OPENBAO_SETTINGS.filter((_name, index) => !values[index]);
  if (missing.length) throw new Error(`The vault's key keeper needs ${missing.join(", ")} as well: set all five OpenBao settings, or none.`);
  const [url, roleId, secretId, mount, keyName] = values;
  const transitMount = mount.replace(/^\/+|\/+$/gu, "");
  if (!transitMount.split("/").every((segment) => SEGMENT.test(segment))) {
    throw new Error("MERCBOT_OPENBAO_TRANSIT_MOUNT isn't a mount path: use letters, digits, '.', '_', '-' and '/'.");
  }
  const caCertificate = value(OPENBAO_CA_SETTING).replace(/\\n/gu, "\n");
  return { url: url.replace(/\/+$/u, ""), roleId, secretId, transitMount, keyName, caCertificate };
}

/** Whether staging or production rules apply: APP_ENV says so, and one that's missing or unknown counts as production. */
function deployed(env) {
  try {
    return isStagingOrProduction(env);
  } catch {
    return true;
  }
}

/** This machine's own addresses, which plain http never leaves. */
const onThisMachine = (hostname) => hostname === "localhost" || hostname === "[::1]" || /^127(?:\.\d{1,3}){3}$/u.test(hostname);

/** Whether `text` is PEM certificates and nothing else, each one a certificate Node can read. */
function pemCertificates(text) {
  const blocks = text.match(PEM_CERTIFICATE) ?? [];
  if (!blocks.length || text.replace(PEM_CERTIFICATE, "").trim()) return false;
  try {
    for (const block of blocks) new X509Certificate(block);
    return true;
  } catch {
    return false;
  }
}

/**
 * Why the keeper can't use these settings safely here, or "" when it can. The server still starts (a rollout always
 * rolls out), and the keeper refuses every home key: an address with a user name or password (a fetch error would
 * repeat it), one that isn't http(s)://host[:port][/path], plain http in staging and production unless it's on this
 * machine, a transit key that isn't a key name, or an authority's certificate that isn't a PEM certificate. No reason
 * repeats the address or the certificate.
 * @param {{ url: string, keyName: string, caCertificate?: string }} settings
 * @param {import("@jskit-ai/kernel/server/types").RuntimeEnv} env
 */
export function openBaoRefusal({ url, keyName, caCertificate = "" }, env) {
  let address = null;
  try {
    address = new URL(url);
  } catch {
    // not an address: said below
  }
  if (address && (address.username || address.password)) {
    return "MERCBOT_OPENBAO_URL carries a user name or password: the vault's key keeper signs in with AppRole alone, so it refuses every home key until the address is given without them.";
  }
  if (!address || !["http:", "https:"].includes(address.protocol) || /[?#]/u.test(url)) {
    return "MERCBOT_OPENBAO_URL isn't OpenBao's address (https://host[:port]), so the vault's key keeper refuses every home key until it is.";
  }
  if (address.protocol === "http:" && deployed(env) && !onThisMachine(address.hostname)) {
    return "MERCBOT_OPENBAO_URL isn't an https address, so the vault's key keeper refuses every home key in staging and production: give OpenBao's https address.";
  }
  if (!SEGMENT.test(keyName)) {
    return "MERCBOT_OPENBAO_TRANSIT_KEY isn't a key name (letters, digits, '.', '_' and '-'), so the vault's key keeper refuses every home key until it is.";
  }
  if (caCertificate && !pemCertificates(caCertificate)) {
    return `${OPENBAO_CA_SETTING} isn't a PEM certificate (-----BEGIN CERTIFICATE----- …), so the vault's key keeper refuses every home key until it is.`;
  }
  return "";
}

/**
 * A fetch that trusts only the authority given for the server's certificate, checking it names the address called
 * (Node's default), whatever NODE_TLS_REJECT_UNAUTHORIZED or NODE_EXTRA_CA_CERTS say. undici loads on the first call.
 * @param {string} ca
 * @returns {typeof fetch}
 */
function trustingOnly(ca) {
  /** @type {Promise<{ fetch: Function, dispatcher: object }> | null} */
  let client = null;
  return async (address, init) => {
    client ??= import("undici").then(({ Agent, fetch }) => ({ fetch, dispatcher: new Agent({ connect: { ca, rejectUnauthorized: true } }) }));
    const { fetch, dispatcher } = await client;
    return fetch(address, { ...init, dispatcher });
  };
}

/**
 * @param {{ url: string, roleId: string, secretId: string, transitMount: string, keyName: string, caCertificate?: string }} settings
 * @param {{ fetch?: typeof fetch, now?: () => number, refusal?: string }} [options] the HTTP client and clock (tests
 *   pass their own), and openBaoRefusal's reason, which makes a keeper that refuses every home key and calls nothing;
 *   without a client of its own, one that trusts only the settings' authority when they give one, else Node's fetch
 * @returns {import("./types.js").VaultKeeper}
 */
export function createOpenBaoKeeper(settings, { fetch: send = settings?.caCertificate ? trustingOnly(settings.caCertificate) : globalThis.fetch, now = Date.now, refusal = "" } = {}) {
  if (refusal) {
    const refuse = async () => {
      throw keeperOwn(new Error(refusal));
    };
    return Object.freeze({
      name: "openbao",
      lock: refuse,
      unlock: refuse,
      currentPrefix: refuse,
      relock: refuse
    });
  }
  const { url, roleId, secretId, transitMount, keyName } = settings;
  const context = (homeId) => Buffer.from(String(homeId)).toString("base64");
  let newest = { prefix: "", until: 0 };
  /** The token and when to renew it, when it runs out, and whether it can be renewed; one sign-in or renewal at a time. */
  let session = { token: "", renewAt: 0, expiresAt: 0, renewable: false };
  /** @type {Promise<string> | null} */
  let signing = null;
  /** When a refusal last made the keeper sign in. */
  let refusalSignInAt = -Infinity;
  /** The failures that are one home key's alone (OpenBao refusing that lock); every other is the keeper's own. */
  const oneKey = new WeakSet();

  /** A keeper call whose failures are marked as the keeper's own, but for one key's alone. */
  const marked = (work) => async (...args) => {
    try {
      return await work(...args);
    } catch (error) {
      throw oneKey.has(error) ? error : keeperOwn(error);
    }
  };

  /** A refusal's status, its body let go unread so its connection is used again. */
  async function refused(response) {
    await response.body?.cancel();
    return response.status;
  }

  /** An answer's JSON, read up to ANSWER_KB: a bigger one, or one that isn't JSON, is refused without repeating it. */
  async function jsonOf(response, operation) {
    const chunks = [];
    let size = 0;
    for await (const chunk of response.body ?? []) {
      size += chunk.byteLength;
      // Leaving the loop lets the rest of the answer go unread.
      if (size > ANSWER_KB * 1024) throw new Error(`OpenBao answered ${operation} with more than ${ANSWER_KB} KB.`);
      chunks.push(chunk);
    }
    try {
      return JSON.parse(Buffer.concat(chunks).toString("utf8"));
    } catch {
      throw new Error(`OpenBao answered ${operation} with something that isn't JSON.`);
    }
  }

  /** A POST to OpenBao's API: its status, and its JSON when it succeeded. A redirect is a refusal, never followed. */
  async function post(path, body, operation, token = "") {
    const response = await send(`${url}/v1/${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", ...(token ? { "x-vault-token": token } : {}) },
      body: JSON.stringify(body),
      redirect: "manual",
      signal: AbortSignal.timeout(CALL_MS)
    });
    if (!response.ok) return { status: await refused(response) };
    return { status: response.status, json: await jsonOf(response, operation) };
  }

  /** The token an AppRole sign-in or renewal answered, kept with when to renew it and when it runs out. */
  function keep(json, operation) {
    const auth = json?.auth;
    const lease = auth?.lease_duration;
    if (typeof auth?.client_token !== "string" || !auth.client_token || !Number.isInteger(lease) || lease < 0) {
      throw new Error(`OpenBao answered ${operation} without its client_token.`);
    }
    const at = now();
    session = {
      token: auth.client_token,
      renewAt: lease === 0 ? Infinity : at + (lease * 1000 * 2) / 3,
      expiresAt: lease === 0 ? Infinity : at + lease * 1000 - CALL_MS,
      renewable: auth.renewable === true
    };
    return session.token;
  }

  async function signIn() {
    const { status, json } = await post("auth/approle/login", { role_id: roleId, secret_id: secretId }, "login");
    if (!json) throw new Error(`OpenBao answered ${status} to login.`);
    return keep(json, "login");
  }

  async function renew() {
    const { status, json } = await post("auth/token/renew-self", {}, "renew", session.token);
    if (json) return keep(json, "renew");
    console.warn(`OpenBao refused to renew the vault keeper's token (${status}); it signed in again.`);
    return signIn();
  }

  /**
   * The token to call with: signed in, renewed or as it is, one sign-in or renewal at a time for every caller. Given the
   * token OpenBao just refused, it signs in again, unless another call already has (then that new token is the answer)
   * or a refusal made it sign in less than REFUSED_SIGN_IN_MS ago (then the refused token is the answer).
   */
  function tokenNow(refusedToken = "") {
    const at = now();
    const refusedNow = Boolean(refusedToken) && refusedToken === session.token;
    if (refusedNow && signing) return signing;
    const fresh = refusedNow && at - refusalSignInAt >= REFUSED_SIGN_IN_MS;
    if (!fresh && session.token && at < session.renewAt) return Promise.resolve(session.token);
    if (!signing) {
      if (fresh) refusalSignInAt = at;
      const expired = fresh || !session.token || at >= session.expiresAt || !session.renewable;
      signing = (expired ? signIn() : renew()).finally(() => {
        signing = null;
      });
    }
    return signing;
  }

  /**
   * One transit call on the key (`<operation>/<key>`), a POST of `body`, or without one a GET (the key's own description,
   * `keys`): its `data`, or a throw naming only OpenBao's status (a redirect is a refusal, never followed). A 403 (the
   * token revoked) signs in again once, unless another call already has, and tries once more with the new token; when
   * tokenNow gives no new one (a refusal signed in a moment ago), the refusal stands. A 400 to decrypt or rewrap is that
   * one lock's refusal (another home's, or damaged); any other refusal is the keeper's own.
   */
  async function transit(operation, body = null) {
    const call = async (token) => send(`${url}/v1/${transitMount}/${operation}/${encodeURIComponent(keyName)}`, {
      method: body ? "POST" : "GET",
      headers: { "content-type": "application/json", "x-vault-token": token },
      ...(body ? { body: JSON.stringify(body) } : {}),
      redirect: "manual",
      signal: AbortSignal.timeout(CALL_MS)
    });
    const token = await tokenNow();
    let response = await call(token);
    if (response.status === 403) {
      await refused(response);
      const again = await tokenNow(token);
      if (again === token) throw new Error(`OpenBao answered 403 to ${operation}.`);
      response = await call(again);
    }
    if (!response.ok) {
      const status = await refused(response);
      const failure = new Error(`OpenBao answered ${status} to ${operation}.`);
      if (status === 400 && (operation === "decrypt" || operation === "rewrap")) oneKey.add(failure);
      throw failure;
    }
    return (await jsonOf(response, operation))?.data;
  }

  /**
   * The field asked for in an answer, refused when it's missing (or isn't a lock, for a ciphertext): Mercbot stores only
   * what a keeper answers as the home's locked key, so anything else would lose it.
   */
  function answered(data, field, operation) {
    const value = data?.[field];
    const fits = typeof value === "string" && (field === "ciphertext" ? /^vault:v\d+:./u.test(value) : value !== "");
    if (!fits) throw new Error(`OpenBao answered ${operation} without its ${field}.`);
    return value;
  }

  async function lock(homeId, key) {
    return answered(await transit("encrypt", { plaintext: key.toString("base64"), context: context(homeId) }), "ciphertext", "encrypt");
  }

  async function unlock(homeId, locked) {
    return Buffer.from(answered(await transit("decrypt", { ciphertext: locked, context: context(homeId) }), "plaintext", "decrypt"), "base64");
  }

  /** How locks under the newest version of the transit key start (`vault:v<n>:`), asked again every few minutes. */
  async function currentPrefix() {
    if (newest.until <= now()) {
      const version = (await transit("keys"))?.latest_version;
      if (!Number.isInteger(version) || version < 1) throw new Error("OpenBao answered keys without its latest_version.");
      newest = { prefix: `vault:v${version}:`, until: now() + VERSION_MS };
    }
    return newest.prefix;
  }

  /** A home key locked again under the newest version of the transit key, by OpenBao itself, which never returns it. */
  async function relock(homeId, locked) {
    return answered(await transit("rewrap", { ciphertext: locked, context: context(homeId) }), "ciphertext", "rewrap");
  }

  return Object.freeze({
    name: "openbao",
    lock: marked(lock),
    unlock: marked(unlock),
    currentPrefix: marked(currentPrefix),
    relock: marked(relock)
  });
}

/**
 * OpenBao's keeper as a server starts it: made from its five settings, or null without them. Settings it can't use
 * safely (openBaoRefusal) make a keeper that refuses every home key, so no other keeper locks one meanwhile, and the
 * server logs why once.
 * @param {import("@jskit-ai/kernel/server/types").RuntimeEnv} env
 * @returns {import("./types.js").VaultKeeper | null}
 */
export function openBaoKeeperFrom(env) {
  const settings = openBaoSettings(env);
  if (!settings) return null;
  const refusal = openBaoRefusal(settings, env);
  if (refusal) console.warn(refusal);
  return createOpenBaoKeeper(settings, { refusal });
}
