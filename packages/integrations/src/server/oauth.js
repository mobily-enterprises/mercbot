import { AppError } from "@jskit-ai/kernel/server/runtime/errors";
import { isStagingOrProduction } from "@jskit-ai/kernel/shared/support/appEnvironment";
import * as oauth from "oauth4webapi";

// The providers people sign in to (D-31). A plugin names its provider and the access it needs in
// plugin.json ("oauth": { "provider", "scopes" }); this copy's own registered app for each
// provider comes from Env: <ENV>_CLIENT_ID and <ENV>_CLIENT_SECRET, or <ENV>_TEST_CLIENT_ID and
// <ENV>_TEST_CLIENT_SECRET while this copy's public address is a local one.
export const PROVIDERS = Object.freeze({
  google: Object.freeze({
    name: "Google",
    env: "GOOGLE",
    server: {
      issuer: "https://accounts.google.com",
      authorization_endpoint: "https://accounts.google.com/o/oauth2/v2/auth",
      token_endpoint: "https://oauth2.googleapis.com/token",
      // Where a removed account's permission is withdrawn (connections.withdraw).
      revocation_endpoint: "https://oauth2.googleapis.com/revoke"
    },
    scopes: ["https://www.googleapis.com/auth/userinfo.email"],
    // A long-lived permission, and the consent screen every time so Google always sends one. The account chooser comes
    // first, so the person picks the mailbox rather than Google taking whichever one the browser is signed in to.
    params: { access_type: "offline", prompt: "select_account consent", include_granted_scopes: "true" },
    // The address a line already has, suggested when it is signed in again (connections.js).
    hint: "login_hint",
    whoami: { url: "https://www.googleapis.com/oauth2/v3/userinfo", label: (body) => body.email }
  }),
  microsoft: Object.freeze({
    name: "Microsoft",
    env: "MICROSOFT",
    server: {
      issuer: "https://login.microsoftonline.com/common/v2.0",
      authorization_endpoint: "https://login.microsoftonline.com/common/oauth2/v2.0/authorize",
      token_endpoint: "https://login.microsoftonline.com/common/oauth2/v2.0/token"
    },
    scopes: ["offline_access", "User.Read"],
    params: { prompt: "select_account" },
    hint: "login_hint",
    whoami: { url: "https://graph.microsoft.com/v1.0/me", label: (body) => body.mail || body.userPrincipalName }
  }),
  github: Object.freeze({
    name: "GitHub",
    env: "GITHUB",
    server: {
      issuer: "https://github.com/login/oauth",
      authorization_endpoint: "https://github.com/login/oauth/authorize",
      token_endpoint: "https://github.com/login/oauth/access_token"
    },
    scopes: ["read:user"],
    params: { prompt: "select_account" },
    hint: "login",
    whoami: { url: "https://api.github.com/user", label: (body) => body.login }
  })
});

// `approval` is a link for an organisation's IT department when its admin must approve Mercbot first.
export class ConnectionError extends AppError {
  /**
   * @param {number} status The HTTP status the route answers with.
   * @param {string} message The sentence the person sees.
   * @param {{ code: string, params?: object, approval?: string }} options The refusal's code, its values, and the approval link.
   */
  constructor(status, message, { code, approval = "", ...options }) {
    super(status, message, { ...options, code });
    this.approval = approval;
  }
}

/** How long a request to a sign-in server or the hub may take, its answer read included, before it is given up. */
export const ANSWER_MS = 15000;

/**
 * A signal that gives a request up `ms` from now, as a TimeoutError naming `who`: a provider, an app or the hub that
 * accepts the connection and never answers would otherwise hold whatever waits on it (a sign-in's end, a removal, a
 * renewal under its account's row lock, Connect apps' list). Its own timer, so a test's clock moves it.
 * @param {number} ms
 * @param {string} who
 * @returns {AbortSignal}
 */
export function deadline(ms, who) {
  const stop = new AbortController();
  setTimeout(() => stop.abort(new DOMException(`${who} took too long to answer.`, "TimeoutError")), ms).unref();
  return stop.signal;
}

/**
 * This copy's public address, without a trailing slash.
 * @param {import("@jskit-ai/kernel/server/types").RuntimeEnv} env
 */
export function publicUrl(env) {
  return String(env.APP_PUBLIC_URL || `http://localhost:${env.PORT}`).replace(/\/+$/u, "");
}

/**
 * A copy reached only on its own machine, such as Preview or a home server: providers can't send
 * a person's browser back to it from elsewhere, so they paste the address they ended on instead. A staging or
 * production server is one only when its APP_PUBLIC_URL says so (as the installer's own copy's does): one started
 * without it is reached from elsewhere, though its links fall back to http://localhost.
 * @param {import("@jskit-ai/kernel/server/types").RuntimeEnv} env
 */
export function isLocal(env) {
  if (!String(env.APP_PUBLIC_URL || "").trim() && String(env.APP_ENV || "").trim() && isStagingOrProduction(env)) return false;
  return /^http:\/\/(localhost|127\.0\.0\.1)(:|\/|$)/u.test(publicUrl(env));
}

/**
 * Where providers send people back; registered with every provider (docs/deployment.md).
 * @param {import("@jskit-ai/kernel/server/types").RuntimeEnv} env
 */
export function callbackUrl(env) {
  return `${publicUrl(env)}/api/connections/callback`;
}

/**
 * This copy's own registered app for a provider, or null when it has none.
 * @param {{ env: string }} provider
 * @param {import("@jskit-ai/kernel/server/types").RuntimeEnv} env
 */
export function credentials(provider, env) {
  const pick = (prefix) => (env[`${prefix}_CLIENT_ID`] && env[`${prefix}_CLIENT_SECRET`]
    ? { id: env[`${prefix}_CLIENT_ID`], secret: env[`${prefix}_CLIENT_SECRET`] }
    : null);
  return (isLocal(env) && pick(`${provider.env}_TEST`)) || pick(provider.env);
}

/**
 * The provider protocol, through oauth4webapi. `insecure` allows a plain-http stand-in in tests.
 * @param {object} options
 * @param {import("@jskit-ai/kernel/server/types").RuntimeEnv} options.env
 * @param {boolean} [options.insecure]
 */
export function createOAuth({ env, insecure = false }) {
  // Every request to a sign-in server (the code exchange, renewals, revocations) is given up after ANSWER_MS.
  const options = {
    ...(insecure ? { [oauth.allowInsecureRequests]: true } : {}),
    signal: (url) => deadline(ANSWER_MS, new URL(url).host)
  };

  function client(provider) {
    // An app that hosts its own connection point: the client this copy registered with it (connector.js).
    if (provider.client) {
      const { id, secret, method } = provider.client;
      const auth = !secret || method === "none"
        ? oauth.None()
        : method === "client_secret_post" ? oauth.ClientSecretPost(secret) : oauth.ClientSecretBasic(secret);
      return { client: { client_id: id }, auth };
    }
    const app = credentials(provider, env);
    if (!app) {
      throw new ConnectionError(409, `${provider.name} sign-in isn't set up on this copy of Mercbot.`, {
        code: "integrations_sign_in_unset",
        params: { provider: provider.name }
      });
    }
    return { client: { client_id: app.id }, auth: oauth.ClientSecretPost(app.secret) };
  }

  // The app's address, for an app that hosts its own connection point: its keys are only for it (RFC 8707).
  const resourceOf = (provider) => (provider.resource ? { resource: provider.resource } : {});
  // How an app that hosts its own connection point is reached: its sign-in server only at public addresses (connector.js).
  const optionsFor = (provider) => (provider.fetch ? { ...options, [oauth.customFetch]: provider.fetch } : options);

  /**
   * The provider's consent screen for a sign-in. `loginHint` is the address the account already has, suggested where the
   * provider takes one (its `hint` parameter), so signing in again starts from that mailbox.
   */
  async function authorizeUrl(provider, scopes, state, verifier, { loginHint = "" } = {}) {
    const { client: details } = client(provider);
    const url = new URL(provider.server.authorization_endpoint);
    const scope = [...new Set([...provider.scopes, ...scopes])].join(" ");
    const params = {
      client_id: details.client_id,
      redirect_uri: callbackUrl(env),
      response_type: "code",
      ...(scope ? { scope } : {}),
      state,
      code_challenge: await oauth.calculatePKCECodeChallenge(verifier),
      code_challenge_method: "S256",
      ...resourceOf(provider),
      ...provider.params,
      ...(loginHint && provider.hint ? { [provider.hint]: loginHint } : {})
    };
    for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
    return url.href;
  }

  const stored = (tokens, previous = {}) => ({
    access: tokens.access_token,
    refresh: tokens.refresh_token || previous.refresh || null,
    expiresAt: tokens.expires_in ? Date.now() + tokens.expires_in * 1000 : null,
    // What the person actually allowed: consent screens let them untick parts of it.
    scope: tokens.scope || previous.scope || null,
    // Where a GitHub account has this copy's GitHub App installed (D-128), as last read: a renewal keeps it.
    ...(previous.installations ? { installations: previous.installations } : {})
  });

  async function exchange(provider, params, state, verifier) {
    const { client: details, auth } = client(provider);
    const checked = oauth.validateAuthResponse(provider.server, details, params, state);
    const response = await oauth.authorizationCodeGrantRequest(
      provider.server,
      details,
      auth,
      checked,
      callbackUrl(env),
      verifier,
      { ...optionsFor(provider), additionalParameters: resourceOf(provider) }
    );
    return stored(await oauth.processAuthorizationCodeResponse(provider.server, details, response));
  }

  async function refresh(provider, tokens) {
    const { client: details, auth } = client(provider);
    const response = await oauth.refreshTokenGrantRequest(provider.server, details, auth, tokens.refresh, {
      ...optionsFor(provider),
      additionalParameters: resourceOf(provider)
    });
    return stored(await oauth.processRefreshTokenResponse(provider.server, details, response), tokens);
  }

  /** Who signed in, to label the account (an email address or user name). */
  async function whoami(provider, access) {
    const response = await fetch(provider.whoami.url, {
      headers: { authorization: `Bearer ${access}`, "user-agent": "Mercbot" },
      signal: deadline(ANSWER_MS, provider.name)
    });
    if (!response.ok) return null;
    return String(provider.whoami.label(await response.json()) || "").slice(0, 200) || null;
  }

  /** Withdraws a key at the provider, where it offers that: a courtesy on removing an account, which may fail. */
  async function revoke(provider, token) {
    if (!provider.server.revocation_endpoint || !token) return;
    const { client: details, auth } = client(provider);
    const response = await oauth.revocationRequest(provider.server, details, auth, token, optionsFor(provider));
    await oauth.processRevocationResponse(response);
  }

  function random() {
    return oauth.generateRandomCodeVerifier();
  }

  return Object.freeze({
    authorizeUrl,
    exchange,
    refresh,
    revoke,
    whoami,
    random
  });
}

/**
 * Whether a token is still good for a minute, so it is used as it is. `expiresAt` is milliseconds (a sign-in's, Sedna's)
 * or an ISO date (the keys the Email, CalDAV, CardDAV and calendar-feed kinds make); one that can't be read isn't good.
 * @param {{ access?: string, expiresAt?: number | string | null } | null | undefined} tokens
 */
export function fresh(tokens) {
  return Boolean(tokens?.access) && (!tokens.expiresAt || new Date(tokens.expiresAt).getTime() > Date.now() + 60000);
}
