import { getDomain } from "tldts";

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

/** What the account opened (D-264), or nothing while this server keeps no Vault. */
async function unlessNoVault(opening) {
  try {
    return await opening;
  } catch (error) {
    if (error?.code === "account_vault_unavailable") return [];
    throw error;
  }
}

/**
 * The home's logins that mention a site's domain, opened by the account, or none while this server keeps no Vault. The
 * database narrows them to the domain's text; which of them is the same site is the Public Suffix List's answer
 * (sameSite), which it can't give.
 */
const openedLogins = (account, site, options) => unlessNoVault(account.openLogins(registered(site) || site, options));

/**
 * The person's saved login for a site, with its password, or null. The person is the call's.
 * @param {{ openLogins: (site: string, options: object) => Promise<Array<{ id: string, label: string, website: string, username: string, password: string }>> }} account
 *   the account capability, which opens the home's logins
 * @param {string} site
 * @param {object} options the call's options
 */
export async function savedLogin(account, site, options) {
  const wanted = siteOf(site);
  if (!wanted) return null;
  const login = (await openedLogins(account, wanted, options)).find((entry) => sameSite(siteOf(entry.website), wanted));
  if (!login) return null;
  return { id: login.id, label: login.label, username: login.username, password: login.password };
}

/**
 * The person's saved login for a site, given to the chat whose computer it's filled into (D-263): the account records
 * that the chat was given it, so the chat's posts are blanked of its password, and answers it as it is then. Null when
 * there's none (or it was deleted meanwhile).
 * @param {{ openLogins: Function, giveLogin: (chatId: string, itemId: string, options: object) => Promise<{ id: string, label: string, username: string, password: string } | null> }} account
 * @param {string} site
 * @param {string} chatId
 * @param {object} options the call's options
 */
export async function giveSavedLogin(account, site, chatId, options) {
  const login = await savedLogin(account, site, options);
  if (!login) return null;
  const given = await account.giveLogin(String(chatId), login.id, options);
  return given ? { id: given.id, label: given.label, username: given.username, password: given.password } : null;
}

/**
 * A login given through the secure form, saved in the home's vault for next time when they ticked the box, which only
 * the home's owners and admins have (D-263): the account refuses anyone else, and seals it under the home's key (D-264).
 * The form's chat (`chatId`), whose page it was typed into, is given it.
 * @param {{ saveLogin: (login: { website: string, username: string, password: string, chatId?: string }, options: object) => Promise<{ id: string, label: string }> }} account
 * @param {string} site
 * @param {string} username
 * @param {string} password
 * @param {object} options the call's options
 * @param {string} [chatId] the form's chat
 */
export async function saveLogin(account, site, username, password, options, chatId) {
  const saved = await account.saveLogin({
    website: siteOf(site),
    username: String(username || "").slice(0, 200),
    password: String(password).slice(0, 500),
    ...(chatId ? { chatId: String(chatId) } : {})
  }, options);
  return { id: String(saved.id), label: saved.label };
}

/**
 * The saved passwords and secrets' values a chat was given (D-263), for keeping them out of what a bot writes there.
 * @param {{ openSecrets: (chatId: string, options: object) => Promise<string[]> }} account
 * @param {string} chatId
 * @param {object} options the call's options
 */
export async function vaultPasswords(account, chatId, options) {
  return unlessNoVault(account.openSecrets(chatId == null ? "" : String(chatId), options));
}
