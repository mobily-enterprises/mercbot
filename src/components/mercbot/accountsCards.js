import { accountLine, accountTitle, linksOnly, searchApps, signsIn } from "./appsCatalogue.js";

// Amazing mode's Your accounts card (MercbotAccountsCards.vue, D-322): the home's accounts as app badges, each opening
// its own account card, and "+ Connect another" listing the apps one can connect, each opening a one-account card. The
// rules are Connect accounts' own (appsCatalogue.js accountLine, D-110, D-111), read here so the card and Classic's
// window never disagree about what a person may do with an account.

/** How many apps "+ Connect another" shows before Show all, as Connect accounts' overview does. */
export const CHOICES_SHOWN = 6;

/**
 * What an account's card offers the person looking at it (D-110, D-111, D-319), as Connect accounts' line offers it:
 * Rename and Remove to whoever may change it (the person who added it, the home's owners and admins), Sign in (again)
 * while it isn't connected, Change credentials (or Change link) on a connected app they entered the key of, and the
 * "Only I can send or change things" switch to the person who connected it alone. A credentials app's Sign in opens its
 * form, in the card.
 * @param {Record<string, any>} account
 * @param {Record<string, any>} plugin
 * @param {{ homeName: string }} where
 */
export function accountCardOffers(account, plugin, where) {
  const line = accountLine(account, plugin, where);
  const changesKey = Boolean(plugin.credentials) && account.status === "connected" && line.entersKey;
  return {
    line,
    rename: line.canChange,
    remove: line.canRemove,
    signIn: line.canChange && !changesKey ? line.signIn : "",
    changeCredentials: line.canChange && changesKey ? (linksOnly(plugin) ? "Change link" : "Change credentials") : "",
    ownSwitch: line.ownSwitch
  };
}

/**
 * Whether an account waits for the person looking at it to sign in again (C-CONN-06): it isn't connected (signed out,
 * failed, or asking for more access) and they are someone who may sign it in. Someone else's account that isn't
 * connected shows how it stands, but doesn't count as theirs to do.
 * @param {Record<string, any>} account
 * @param {Record<string, any>} plugin
 * @param {{ homeName: string }} where
 */
export const needsSigningInAgain = (account, plugin, where) => account.status !== "connected" && Boolean(accountCardOffers(account, plugin, where).signIn);

/**
 * The Your accounts card's badges: one for each account of each app the home added, in the catalogue's order, saying how
 * it stands (Connected, Sign in again for one the person should sign in again, else Connect accounts' own words); an
 * added app people sign in to that has no account yet is one badge, "No account yet", opening its one-account card.
 * Coming-soon apps have no accounts, so none.
 * @param {Array<Record<string, any>>} plugins
 * @param {{ homeName: string }} where
 * @returns {Array<{ key: string, plugin: Record<string, any>, account: Record<string, any> | null, title: string,
 *   state: string, words: string }>}
 */
export function accountBadges(plugins, where) {
  return plugins.filter((plugin) => plugin.installed && !plugin.soon).flatMap((plugin) => {
    if (!plugin.accounts.length) {
      return signsIn(plugin) ? [{ key: `app-${plugin.id}`, plugin, account: null, title: plugin.name, state: "none", words: "No account yet" }] : [];
    }
    return plugin.accounts.map((account) => {
      const state = account.status === "connected" ? "connected" : needsSigningInAgain(account, plugin, where) ? "again" : "waiting";
      const words = state === "connected" ? "Connected" : state === "again" ? "Sign in again" : accountLine(account, plugin, where).status;
      return { key: `account-${account.id}`, plugin, account, title: accountTitle(account), state, words };
    });
  });
}

/** How many of the badges wait for the person to sign in again: the card's "Sign in again (n)". */
export const signInAgainCount = (badges) => badges.filter((badge) => badge.state === "again").length;

/**
 * The apps "+ Connect another" offers: the ones people connect (by signing in, or with API credentials) that are ready
 * (coming-soon apps are asked for in Connect accounts), less the ones whose credentials are the whole home's for someone
 * who doesn't manage it (D-93: its owners and admins enter them). A search narrows them as Connect accounts' does; without
 * one, the catalogue's order (the owner's, D-33).
 * @param {Array<Record<string, any>>} plugins
 * @param {{ managesHome: boolean, query?: string }} options
 */
export function connectChoices(plugins, { managesHome, query = "" }) {
  const among = query.trim() ? searchApps(plugins, query) : plugins;
  return among.filter((plugin) => signsIn(plugin) && !plugin.soon && !(plugin.credentials?.home && !managesHome));
}
