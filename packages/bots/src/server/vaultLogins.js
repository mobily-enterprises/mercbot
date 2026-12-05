import { getDomain } from "tldts";
import { seal, unseal, vaultKey } from "@local/account/vault-crypto";

// Logins in the home's vault (D-17, D8), for filling into a bot's browser without the bot ever seeing the password.

/** A site as a login names it: its host, lowercase, without scheme, "www." or path. */
const siteOf = (value) => String(value || "").trim().toLowerCase()
  .replace(/^https?:\/\//u, "").replace(/^www\./u, "").split(/[/?#]/u)[0];

/**
 * The domain a site is registered as, by the Public Suffix List with its private suffixes (as sign-in codes match a
 * site, signInCodes.js), or null for one that is only a suffix ("com", "github.io").
 */
const registered = (site) => getDomain(String(site).replace(/^\.+|\.$/gu, ""), { allowPrivateDomains: true }) || null;

/**
 * Whether two sites are one: the same host (a router at its address, an intranet name), or registered as the same
 * domain. A bare suffix is no site, so it never matches every login under it.
 */
const sameSite = (a, b) => {
  if (!a || !b) return false;
  const site = registered(a);
  return a === b || (Boolean(site) && site === registered(b));
};

/**
 * The person's saved login for a site, with its password, or null. The person is the call's.
 * @param {{ savedLogins: (options: object) => Promise<object[]> }} account the account capability
 * @param {import("@jskit-ai/kernel/server/types").RuntimeEnv} env
 * @param {string} site
 * @param {object} options the call's options
 */
export async function savedLogin(account, env, site, options) {
  const key = vaultKey(env);
  if (!key) return null;
  const wanted = siteOf(site);
  const login = (await account.savedLogins(options)).find((entry) => sameSite(siteOf(entry.data.website), wanted));
  if (!login) return null;
  return { id: String(login.id), label: login.label, username: login.data.username || "", password: unseal(login.data.secret, key).password };
}

/**
 * A login given through the secure form, saved in the home's vault for next time when they ticked the box, which only
 * the home's owners and admins have (D-263): the account refuses anyone else.
 * @param {{ saveLogin: (login: { label: string, data: object }, options: object) => Promise<{ id: string, label: string }> }} account
 * @param {import("@jskit-ai/kernel/server/types").RuntimeEnv} env
 * @param {string} site
 * @param {string} username
 * @param {string} password
 * @param {object} options the call's options
 */
export async function saveLogin(account, env, site, username, password, options) {
  const key = vaultKey(env);
  if (!key) return null;
  const website = siteOf(site);
  const saved = await account.saveLogin({
    label: website,
    data: {
      website,
      username: String(username || "").slice(0, 200),
      secret: seal({ password: String(password).slice(0, 500), notes: "" }, key)
    }
  }, options);
  return { id: String(saved.id), label: saved.label };
}

/**
 * Every saved password and secret's value (D-263), for keeping them out of what a bot writes.
 * @param {{ sealedSecrets: (options: object) => Promise<Array<{ kind: string, data: object }>> }} account
 * @param {import("@jskit-ai/kernel/server/types").RuntimeEnv} env
 * @param {object} options the call's options
 */
export async function vaultPasswords(account, env, options) {
  const key = vaultKey(env);
  if (!key) return [];
  return (await account.sealedSecrets(options)).map((item) => {
    const open = unseal(item.data.secret, key);
    return String((item.kind === "secret" ? open.value : open.password) || "");
  });
}
