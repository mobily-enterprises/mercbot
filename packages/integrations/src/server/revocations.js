// Withdrawing a sign-in's long-lived key at its provider (D-315): when an account is removed, disconnected, or goes with
// its person's deleted account, its key is withdrawn there (Google's revocation endpoint), so the permission ends at
// the provider and not only here. One the provider refused or didn't answer is kept, sealed as accounts' keys are
// (plugin_revocations), and a web server tries the due ones every hour, waiting longer after each failure, until it's
// withdrawn or a week has passed, when it is given up and the log says so once. A provider that says the key is no good
// any more (400 invalid_token or invalid_grant: already withdrawn, ran out, or the person took it back there) has done
// what was asked. A provider's grant to this copy is one per address (Google's revocation ends every key of the person's
// Google account for this copy's app), so a key is withdrawn only once no account that stays is signed in as its address
// (connections.js decides it for the accounts going; a kept key remembers its address, and the round drops untried one
// an account signs in as again).

import { SEALED_COLUMN_SEARCH } from "@local/account/vault-crypto";
import { SEALED_AT } from "./sealedAt.js";

/** How long a key the provider refused or didn't answer is tried again before it's given up. */
export const GIVE_UP_DAYS = 7;
/** The most due keys one round tries: the rest wait for the next round, an hour later. */
export const ROUND_MOST = 500;
/** How many keys are withdrawn at once: of a round, and of a deleted account's accounts (accountDeleting.js). */
export const AT_ONCE = 10;
/** How long a round holds the keys it claimed, so another server's round never tries them at the same time (D-15). */
const HOLD_SECONDS = 60 * 60;
/** The longest wait between two tries: after 1, 2, 4, 8 and 16 hours, once a day. */
const LONGEST_WAIT_HOURS = 24;

/** The search entries plugin_revocations' owns entry adds, each on the database's clock. */
export const REVOCATION_FILTERS = Object.freeze({
  // The keys after an id, which the re-seal upkeep walks forward by (sealedAt.js).
  ...SEALED_COLUMN_SEARCH,
  ids: { type: "array", actualField: "id", filterOperator: "in", items: { type: "id" } },
  // Whose next try has come (ix_plugin_revocations_due).
  due: {
    type: "boolean",
    applyFilter(query, due, { column }) {
      if (due) query.whereRaw("?? <= now()", [column("nextTryAt")]);
    }
  },
  // Kept at least this many days ago: past trying.
  keptDaysAgo: {
    type: "integer",
    applyFilter(query, days, { column }) {
      query.whereRaw("?? <= now() - make_interval(days => ?)", [column("createdAt"), Number(days)]);
    }
  }
});

/**
 * Whether a provider's refusal says the key is no good there any more, so there is nothing to withdraw: RFC 7009 has a
 * revocation answer 200 even then, and Google answers 400 invalid_token (or invalid_grant) instead.
 * @param {any} error oauth4webapi's ResponseBodyError
 */
export function alreadyWithdrawn(error) {
  return error?.status === 400 && ["invalid_token", "invalid_grant"].includes(String(error?.error ?? ""));
}

/**
 * @param {object} dependencies
 * @param {object} dependencies.kept the plugin_revocations handle: the keys kept to be tried again
 * @param {Record<string, { name: string, server: { revocation_endpoint?: string } }>} dependencies.providers by id
 * @param {{ revoke: (provider: object, token: string) => Promise<void> }} dependencies.oauthClient
 * @param {(value: unknown, place: string, row: string) => Promise<object>} dependencies.sealed seals a value for its row
 *   (sealedAt.js)
 * @param {(value: object, place: string, row: string) => Promise<any>} dependencies.opened opens a value on its row
 * @param {(reason: string) => object} dependencies.systemContext
 * @param {Array<{ id: string, oauth?: { provider: string } }>} dependencies.catalogue the apps, each with its provider
 * @param {(pluginIds: string[], labels: string[], exceptIds: string[], options?: object) =>
 *   Promise<Array<{ pluginId: string, label: string }>>} dependencies.signedInAs accounts.signedInAs
 */
export function createRevocations({ kept, providers, oauthClient, sealed, opened, systemContext, catalogue, signedInAs }) {
  const options = () => ({ context: systemContext("withdraw removed accounts' keys at their providers, and try again the ones a provider refused or didn't answer") });
  const hoursFromNow = (hours) => kept.raw("now() + make_interval(hours => ?)", [Number(hours)]);

  const providerOf = (pluginId) => catalogue.find((entry) => entry.id === pluginId)?.oauth?.provider;

  /**
   * Of these providers' addresses, the ones an account in any home but `exceptIds` is signed in as with this copy's own
   * sign-in, as `${provider} ${address}`: one read (accounts.signedInAs), whatever the number.
   * @param {Array<{ provider: string, address: string }>} asked
   * @param {string[]} [exceptIds] the accounts going together
   */
  async function signedInElsewhere(asked, exceptIds = [], options = {}) {
    const wanted = new Set(asked.map(({ provider }) => provider));
    const pluginIds = catalogue.filter((entry) => wanted.has(entry.oauth?.provider)).map((entry) => entry.id);
    const ids = exceptIds.map(String).filter((id) => /^\d+$/u.test(id));
    const held = await signedInAs(pluginIds, [...new Set(asked.map(({ address }) => address))], ids, options);
    return new Set(held.map(({ pluginId, label }) => `${providerOf(pluginId)} ${label}`));
  }

  /**
   * The accounts going together whose key is not to be withdrawn at their provider, by id: of the ones signed in as the
   * same address, only the first asks, and none does while an account that stays is signed in as it. One read, whatever
   * the number. A hub's lent sign-in names its address as `signedInAs`.
   * @param {Array<{ id: string, pluginId: string, label?: string | null, signedInAs?: string | null, tokens?: object | null,
   *   bridgeRef?: string | null }>} going
   * @param {object} [options] the call's transaction, if any
   * @returns {Promise<Set<string>>}
   */
  async function grantsKept(going, options = {}) {
    const keep = new Set();
    const first = new Map();
    for (const account of going) {
      const provider = providerOf(account.pluginId);
      const address = String(account.signedInAs ?? account.label ?? "").trim().toLowerCase();
      if (!providers[provider]?.server.revocation_endpoint || !address || account.bridgeRef || !account.tokens) continue;
      const key = `${provider} ${address}`;
      if (first.has(key)) keep.add(account.id);
      else first.set(key, account.id);
    }
    if (!first.size) return keep;
    const asked = [...first.keys()].map((key) => ({ provider: key.slice(0, key.indexOf(" ")), address: key.slice(key.indexOf(" ") + 1) }));
    for (const key of await signedInElsewhere(asked, going.map((account) => account.id), options)) {
      if (first.has(key)) keep.add(first.get(key));
    }
    return keep;
  }

  /** One try at the provider: true once the key is withdrawn there (or was already), false when it should be tried again. */
  async function attempt(provider, token) {
    try {
      await oauthClient.revoke(provider, token);
      return true;
    } catch (error) {
      if (alreadyWithdrawn(error)) return true;
      console.warn(`Withdrawing a ${provider.name} sign-in failed; it is tried again within the hour. ${error?.message || error}`);
      return false;
    }
  }

  /**
   * A key withdrawn at its provider now, or, when the provider refused or didn't answer, kept to be tried again in an
   * hour. A provider that offers no withdrawing, or no key, asks nothing.
   * @param {string} providerId the provider's id (PROVIDERS in oauth.js)
   * @param {string | null | undefined} token
   * @param {string} [address] the address it signs in as, kept with it, sealed, for the round to look for
   * @returns {Promise<boolean>} whether it was withdrawn now
   */
  async function revoke(providerId, token, address = "") {
    const provider = providers[providerId];
    if (!provider?.server.revocation_endpoint || !token) return true;
    if (await attempt(provider, token)) return true;
    const key = { token: String(token), ...(address ? { address: String(address).toLowerCase() } : {}) };
    // Its next try an hour from its keeping, on the database's clock: set as it's made, in the one transaction, with the
    // key sealed for the row it's kept in, once that row has its id.
    await kept.withTransaction(options(), async (txOptions) => {
      const id = String(await kept.create({ provider: String(providerId), token: {}, attempts: 1 }, { ...txOptions, returning: "id" }));
      const token = await sealed(key, SEALED_AT.revocation, id);
      await kept.patchWhere({ ids: [id] }, { token, nextTryAt: hoursFromNow(1) }, { ...txOptions, returning: "none" });
    });
    return false;
  }

  /**
   * An account's sealed keys withdrawn at its provider (revoke): its long-lived key, else its access key. Keys that
   * can't be opened any more (the vault key changed) can't be withdrawn, and the log says so.
   * @param {string | undefined} providerId
   * @param {object} sealedTokens
   * @param {[string, string]} at where they were sealed: their place and row (sealedAt.js)
   * @param {string} [address] the address the account was signed in as
   */
  async function revokeSealed(providerId, sealedTokens, [place, row], address = "") {
    const provider = providers[providerId];
    if (!provider?.server.revocation_endpoint) return;
    let tokens = null;
    try {
      tokens = await opened(sealedTokens, place, row);
    } catch (error) {
      console.warn(`A removed ${provider.name} account's key couldn't be opened, so it wasn't withdrawn there. ${error?.message || error}`);
      return;
    }
    await revoke(providerId, tokens?.refresh || tokens?.access, address);
  }

  /** A kept key opened, `{ token, address }`, or null when it can't be any more (the vault key changed). */
  async function keyOf(row) {
    try {
      return (await opened(row.token, SEALED_AT.revocation, String(row.id))) || null;
    } catch {
      return null;
    }
  }

  /** A kept key's try: null for one that can't be opened any more or whose provider is gone. */
  function retried(row) {
    const provider = providers[row.provider];
    const token = row.key?.token;
    if (!provider?.server.revocation_endpoint || !token) return null;
    return attempt(provider, token);
  }

  /**
   * The hourly round: the due keys, at most ROUND_MOST, claimed (SKIP LOCKED) and held for the round, each tried at its
   * provider, AT_ONCE at a time. Withdrawn ones go; the others wait twice as long as before (at most a day), and one
   * kept GIVE_UP_DAYS ago is given up, said once in the log, as is one that can't be tried at all; one whose address an
   * account is signed in as again goes untried (one read for them all). The same statements whatever the number of due
   * keys. Answers how many were withdrawn, kept and given up.
   */
  async function retryDue() {
    const due = await kept.withTransaction(options(), async (txOptions) => {
      const found = await kept.claim(
        { filters: { due: true }, sort: ["nextTryAt"], take: ROUND_MOST },
        { ...txOptions, fields: ["provider", "token", "attempts"] }
      );
      if (found.length) {
        await kept.patchWhere({ ids: found.map((row) => String(row.id)) }, { nextTryAt: kept.raw("now() + make_interval(secs => ?)", [HOLD_SECONDS]) }, { ...txOptions, returning: "none" });
      }
      return found;
    });
    if (!due.length) return { withdrawn: 0, kept: 0, givenUp: 0 };
    const rows = [];
    for (let start = 0; start < due.length; start += AT_ONCE) {
      const batch = due.slice(start, start + AT_ONCE);
      rows.push(...await Promise.all(batch.map(async (row) => ({ ...row, key: await keyOf(row) }))));
    }
    // One an account is signed in as again goes untried: withdrawing it would end that account's grant too.
    const asked = rows.filter((row) => row.key?.address).map((row) => ({ provider: row.provider, address: row.key.address }));
    const again = asked.length ? await signedInElsewhere(asked) : new Set();
    const inUse = rows.filter((row) => again.has(`${row.provider} ${row.key?.address}`));
    const toTry = rows.filter((row) => !inUse.includes(row));
    const withdrawn = [];
    const failed = [];
    const untried = [];
    for (let start = 0; start < toTry.length; start += AT_ONCE) {
      const batch = toTry.slice(start, start + AT_ONCE);
      const tried = await Promise.all(batch.map(retried));
      batch.forEach((row, index) => (tried[index] === true ? withdrawn : tried[index] === false ? failed : untried).push(row));
    }
    const ids = (rows) => rows.map((row) => String(row.id));
    const gone = [...withdrawn, ...untried, ...inUse];
    if (gone.length) await kept.deleteWhere({ ids: ids(gone) }, { ...options(), returning: "none" });
    const nameOf = (row) => providers[row.provider]?.name || row.provider;
    for (const row of untried) console.warn(`A kept ${nameOf(row)} sign-in to withdraw can't be read or tried any more, so it was given up.`);
    let givenUp = [];
    if (failed.length) {
      givenUp = await kept.deleteWhere({ ids: ids(failed), keptDaysAgo: GIVE_UP_DAYS }, { ...options(), returning: "ids" });
      const givenUpIds = new Set(givenUp.map(String));
      for (const row of failed.filter((one) => givenUpIds.has(String(one.id)))) {
        console.warn(`Withdrawing a ${nameOf(row)} sign-in failed for ${GIVE_UP_DAYS} days, so it was given up; the person can take the access back in their account there.`);
      }
      const left = ids(failed).filter((id) => !givenUpIds.has(id));
      if (left.length) {
        await kept.patchWhere({ ids: left }, {
          attempts: kept.raw("?? + 1", ["attempts"]),
          nextTryAt: kept.raw("now() + make_interval(hours => least(power(2, ??), ?)::integer)", ["attempts", LONGEST_WAIT_HOURS])
        }, { ...options(), returning: "none" });
      }
    }
    return { withdrawn: withdrawn.length, kept: failed.length - givenUp.length, givenUp: givenUp.length + untried.length };
  }

  return Object.freeze({
    grantsKept,
    revoke,
    revokeSealed,
    retryDue
  });
}
