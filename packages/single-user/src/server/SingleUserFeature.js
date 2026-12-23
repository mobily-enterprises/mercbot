import { randomBytes } from "node:crypto";
import os from "node:os";
import { hashPassword, verifyPassword } from "@jskit-ai/auth-provider-local-core/server/lib/index";
import { defineFeature } from "@jskit-ai/kernel/server/features";
import { passedOn } from "@jskit-ai/resource-runtime/server";
import { serverPage } from "@local/account/server-page";
import { SINGLE_USER_EMAIL } from "@local/account/this-copy";
import { KEY_COOKIE, cookieOf } from "./gate.js";
import { keyMatcher, loadKey, passwordOf } from "./key.js";

// The browser keeps the key's cookie as long as browsers allow (400 days); `mercbot new-key` ends it sooner.
const KEY_COOKIE_OPTIONS = Object.freeze({ path: "/", httpOnly: true, sameSite: "strict", maxAge: 400 * 24 * 60 * 60 });
// Leaves /open?key=… for Mercbot itself, from its own page, so the key's SameSite=Strict cookie goes with it (a redirect
// from a page opened elsewhere, such as the file `mercbot open` opens, would go without it). In Mercbot's look
// (serverPage.js), so the moment it shows is the device's light or dark, never a white flash.
const OPENED = serverPage({ title: "Mercbot", head: '<meta http-equiv="refresh" content="0;url=/">', body: '<p><a href="/">Open Mercbot</a></p>' });

/**
 * Who runs this copy (`mercbot.copy-runners`): its one person, and nobody else.
 * @param {import("@jskit-ai/users-core/server/types").UsersProfiles} profiles users.profiles
 */
export function oneRunner(profiles) {
  return Object.freeze({
    /**
     * @param {string} userId
     * @param {object} options the call's
     */
    async runsThisCopy(userId, options) {
      const user = await profiles.findById(String(userId), passedOn(options));
      return String(user?.email || "").toLowerCase() === SINGLE_USER_EMAIL;
    }
  });
}

/**
 * The cookies a draft screen's picture carries on this copy (`mercbot.picture-cookies`, D-334): the key's, which every
 * request its page makes needs to pass the gate (gate.js), as the person's own browser sends it.
 * @param {string} key the copy's key
 */
export function keyPictureCookies(key) {
  return Object.freeze({
    cookies: () => [{ name: KEY_COOKIE, value: key, path: "/", httpOnly: true, sameSite: "strict", secure: false }]
  });
}

// A person's own copy (D-81): one person, made on the first start, signed in by the copy's key
// instead of a password, who runs the copy (`mercbot.copy-runners`). The gate in front of every request (gate.js) has
// already checked the key; this signs the person in with JSKIT's own sessions, so everything else works as for anyone
// signed in: /open does it when `mercbot open` brings the key, and any later request with the key's cookie but no
// session (none, one that ran out, or one ended on the server while the browser kept its cookie) is signed in again
// before its route runs.
const SingleUserFeature = defineFeature({
  id: "mercbot.single-user",
  requires: {
    env: "runtime.env",
    fastify: "runtime.fastify",
    authService: "auth.service",
    accounts: "auth.local.accounts",
    sessions: "auth.local.sessions",
    profiles: "users.profiles"
  },
  provides: {
    copyRunners: "mercbot.copy-runners",
    // The key's cookie for a draft screen's picture (D-334): the page's own requests pass the gate with it, as the
    // person's do, beside the one-off sign-in a Builder's look gets (the apps' draftPictures.js).
    pictureCookies: "mercbot.picture-cookies"
  },
  /**
   * @param {object} capabilities
   * @param {import("@jskit-ai/kernel/server/types").RuntimeEnv} capabilities.env
   * @param {import("@jskit-ai/kernel/server/types").RuntimeFastify} capabilities.fastify
   * @param {import("@jskit-ai/auth-core/server/types").AuthService} capabilities.authService
   * @param {import("@jskit-ai/users-core/server/types").UsersProfiles} capabilities.profiles
   */
  setup({ env, fastify, authService, profiles }) {
    const key = loadKey(env);
    const matches = keyMatcher(key);

    // A sign-in under way on this server, which requests arriving meanwhile without a session share: a page whose
    // session ran out sends several at once, and each signing in would be a password check (scrypt) and a session.
    let signingIn = null;
    const login = () => {
      signingIn ??= authService.login({ email: SINGLE_USER_EMAIL, password: passwordOf(key) }).finally(() => {
        signingIn = null;
      });
      return signingIn;
    };

    /** Writes `session`'s cookies on this reply, and for the rest of this request. */
    function useSession(request, reply, session) {
      const cookies = [];
      authService.writeSessionCookies({ setCookie: (...cookie) => cookies.push(cookie) }, session);
      for (const [name, value, options] of cookies) {
        reply.setCookie(name, value, options);
        request.cookies[name] = value;
      }
    }

    /** Signs the person in on this reply, and for the rest of this request. */
    async function signIn(request, reply) {
      useSession(request, reply, (await login()).session);
    }

    /**
     * Whether the request's session cookies still hold a session: one without its access cookie is refreshed here, as
     * JSKIT's own check would, so one whose session ended on the server is found out before its route runs. A check
     * that couldn't decide counts as a session, so a passing failure never signs the person in twice.
     */
    async function sessionHolds(request, reply) {
      if (authService.hasAccessTokenCookie(request)) return true;
      // Without profile sync, so this answer isn't remembered for the request: its route's own check reads it afresh.
      const found = await authService.authenticateRequest(request, { syncProfile: false }).catch(() => ({ transientFailure: true }));
      if (found.authenticated && found.session) useSession(request, reply, found.session);
      return Boolean(found.authenticated || found.transientFailure);
    }

    fastify.get("/open", async (request, reply) => {
      if (!matches(request.query?.key)) return reply.code(401).type("text/plain").send("To open Mercbot, run mercbot open in a terminal on this computer.");
      await signIn(request, reply);
      reply.setCookie(KEY_COOKIE, key, KEY_COOKIE_OPTIONS);
      return reply.header("cache-control", "no-store").header("referrer-policy", "no-referrer").type("text/html; charset=utf-8").send(OPENED);
    });

    // Before JSKIT's own checks (its auth hooks are added once its plugins load, after this).
    fastify.addHook("preHandler", async (request, reply) => {
      if (!matches(cookieOf(request, KEY_COOKIE))) return;
      if (authService.hasSessionCookie(request) && (await sessionHolds(request, reply))) return;
      await signIn(request, reply);
    });
    return { copyRunners: oneRunner(profiles), pictureCookies: keyPictureCookies(key) };
  },
  /**
   * The person, made on the first start. Their password follows the key, so after `mercbot new-key` it's changed and
   * every session signed in with the old key ends.
   */
  async boot({ env, accounts, sessions }) {
    const password = passwordOf(loadKey(env));
    const person = await accounts.findByEmail(SINGLE_USER_EMAIL);
    if (!person) {
      await accounts.create({
        id: `usr_${randomBytes(18).toString("base64url")}`,
        email: SINGLE_USER_EMAIL,
        displayName: os.userInfo().username,
        password: await hashPassword(password)
      });
    } else if (!(await verifyPassword(password, person.password))) {
      await accounts.updatePassword(person.id, await hashPassword(password));
      await sessions.revokeForUser(person.id);
    }
  }
});

export { SingleUserFeature };
