import { passedOn } from "@jskit-ai/resource-runtime/server";
import { managesHome } from "@local/account/manages-home";
import { ACCOUNT_GONE } from "./accounts.js";
import { ConnectionError } from "./oauth.js";

// Apps connected with API credentials an admin makes in the app (D-93), beside the sign-ins of oauth.js and the general
// connector: plugin.json's `credentials` block names the app's `kind` (one of the kinds below) and the `fields` its form
// asks for. The values are checked with the app before anything is saved, sealed in plugin_accounts.tokens, and the app's
// hourly key is made from them, as a sign-in's is renewed. `home: true` makes the account the home's, added and changed by
// its owners and admins only (D-37), as an organisation's credentials are; who each person is at the app is then
// appPeople.js's.
//
// A kind (sednaCredentials.js): `{ name, normalize(values), org(values), api(values), mint(values), check({ values,
// access, people }), matches({ values, access, people }), person({ values, access, address }), personById({ values,
// access, id }), users({ values, access, words }) }`. `mint` throws a ConnectionError coded CREDENTIALS_REFUSED when the
// app no longer takes the values. `access` is `{ token, fetch }`: the key, and the account's own way to the app, in its
// Request pace (appRequests.js, D-96), which every read but making the key goes through. `check` may answer `values`, the
// credentials with what it found (a DAV server's home), which are kept in their place; a kind may name `via`, the fetch
// its app is reached with (davCredentials.js: public addresses only); and a personal kind (`home: false` in plugin.json)
// needs none of the people functions.

/** The app turned the credentials down: a ConnectionError whose code says so, which signs a renewal's account out. */
export const CREDENTIALS_REFUSED = "integrations_credentials_refused";

/**
 * The values of an app's credentials form, checked against the fields its plugin.json declares. Only declared fields are
 * read; a missing one, unless `optional`, is refused naming it, and one with `choices` (whose key a key is, D-290) takes
 * only one of their values.
 * @param {{ name: string, credentials: { fields: Array<{ id: string, label: string, optional?: boolean, maxLength?: number,
 *   choices?: Array<{ value: string }> }> } }} plugin
 * @param {Record<string, unknown> | null | undefined} body
 * @returns {Record<string, string>}
 */
export function credentialValues(plugin, body) {
  const values = {};
  for (const field of plugin.credentials.fields) {
    const value = String(body?.[field.id] ?? "").trim();
    if (!value) {
      if (field.optional) continue;
      throw new ConnectionError(400, `Fill in ${field.label}.`, { code: "integrations_credentials_field_missing", params: { field: field.label } });
    }
    if (value.length > (field.maxLength || 500)) {
      throw new ConnectionError(400, `${field.label} is too long.`, { code: "integrations_credentials_field_long", params: { field: field.label } });
    }
    if (field.choices && !field.choices.some((choice) => choice.value === value)) {
      throw new ConnectionError(400, `Choose one of ${field.label}'s choices.`, { code: "integrations_credentials_field_choice", params: { field: field.label } });
    }
    values[field.id] = value;
  }
  return values;
}

/**
 * The kind an app's credentials are for, or a 409 for an app connected another way.
 * @param {{ name?: string, credentials?: { kind: string } } | null} plugin
 * @param {Record<string, object>} kinds
 */
export function credentialKind(plugin, kinds) {
  const kind = plugin?.credentials && kinds[plugin.credentials.kind];
  if (!kind) {
    const app = plugin?.name || "this app";
    throw new ConnectionError(409, `${app} isn't connected with API credentials.`, { code: "integrations_credentials_unsupported", params: { app } });
  }
  return kind;
}

/**
 * The 409 for an app connected with API credentials, asked to sign in another way: through a provider's consent screen,
 * or through the hub, which never lends them (each copy keeps its own, D-93).
 * @param {{ name: string }} plugin
 */
export function credentialsOnly(plugin) {
  return new ConnectionError(409, `${plugin.name} connects with API credentials: an owner or admin enters them in Connect accounts.`, {
    code: "integrations_credentials_only",
    params: { app: plugin.name }
  });
}

/**
 * An account whose credentials are no longer accepted, or were never entered: 409, enter them again in Connect apps.
 * @param {{ name: string }} kind
 */
export function credentialsMissing(kind) {
  return new ConnectionError(409, `${kind.name} isn't connected: an owner or admin of the home enters its API credentials in Connect accounts.`, {
    code: "integrations_credentials_missing",
    params: { app: kind.name }
  });
}

/** How many tests of typed credentials one account may make, and in how long (a test signs in for real). */
const TESTS = Object.freeze({ most: 5, minutes: 10 });
/**
 * How many tries of a typed password one person may make, saves and Tests together, across every account and home of
 * theirs, and in how long: each signs in to a server the person names, so they could be used to guess its passwords.
 */
const TRIES = Object.freeze({ most: 10, minutes: 10 });

/**
 * The search entries credential_tests' owns entry adds: `testedBefore`, the tests made before a time, and
 * `testedSince`, the ones made since.
 */
export const CREDENTIAL_TEST_FILTERS = Object.freeze({
  testedBefore: { type: "dateTime", actualField: "tested_at", filterOperator: "<" },
  testedSince: { type: "dateTime", actualField: "tested_at", filterOperator: ">=" }
});

/** An app whose API credentials are the whole home's (D-93): its owners' and admins' to enter and test (403). */
export function mustEnterHomeCredentials(plugin, options) {
  if (!plugin.credentials?.home || managesHome(options?.context)) return;
  throw new ConnectionError(403, `Only the home's owners and admins can enter ${plugin.name}'s credentials: they're the whole home's.`, {
    code: "integrations_home_app_forbidden",
    params: { app: plugin.name }
  });
}

/**
 * Takes one try of a typed password for `account` (a scoped read's) by the call's person: `what` is "test" (the Test
 * button, also at most TESTS.most an account) or "save". Counted in credential_tests for every server alike (D-15),
 * under the account's row lock and a lock on the person's tries in the window, then counted afresh, so two tries at
 * once never both take the last one, on one account or two (with none in the window there's no row to lock: tries at
 * that very moment on different accounts each count, far from the limit, and each route takes ten a minute from one
 * address). Only the window's tries are locked and counted; the person's and the account's older ones go once the try is
 * taken or refused, each in a statement of its own outside its transaction, since a row that is both one account's and
 * the person's, deleted inside two tries at once, would leave each waiting for the other (a deadlock). Past the person's
 * limit, 429 `integrations_credentials_tests_limit`, saying when to try again; past the account's Tests, 429
 * `integrations_credentials_account_tests_limit`; 404 once the account is gone.
 * @param {{ accounts: { personOf: Function, withLockedAccount: Function }, tests: any, systemContext: (reason: string) => object }} parts
 * @param {{ id: string }} account
 * @param {"test" | "save"} what
 * @param {object} options
 */
export async function takeTry({ accounts, tests, systemContext }, account, what, options) {
  const person = String(accounts.personOf(options) ?? "");
  if (!person) throw new Error("integrations: a typed password is tried by a signed-in person.");
  const since = new Date(Date.now() - TRIES.minutes * 60000).toISOString();
  const anyHomeOf = (given) => ({ ...passedOn(given), context: systemContext("count a person's tries of a typed password in every home") });
  let taken;
  try {
    taken = await accounts.withLockedAccount(account, options, async (locked, txOptions) => {
      if (!locked) return { gone: true };
      const anyHome = anyHomeOf(txOptions);
      // A try at once on another of the person's accounts waits here until this one ends, then counts this one's row.
      await tests.lockWhere({ userId: person, testedSince: since }, anyHome);
      if (what === "test") {
        const filters = { accountId: account.id, what: "test", testedSince: since };
        const [row] = await tests.aggregate({ measures: { made: { count: "*" } }, filters }, passedOn(txOptions));
        if (Number(row?.made) >= TESTS.most) return { full: "account" };
      }
      // The person's tries in the window, oldest first: never more than TRIES.most, as the next is refused.
      const { records } = await tests.query({ filters: { userId: person, testedSince: since }, sort: ["testedAt"], fields: ["testedAt"], page: { size: TRIES.most } }, anyHome);
      if (records.length >= TRIES.most) return { full: "person", oldest: records[0].testedAt };
      await tests.createMany([{ accountId: account.id, userId: person, what }], { ...passedOn(txOptions), returning: "none" });
      return { taken: true };
    });
  } finally {
    // The tries older than the window no longer count: forgetting them is tidying, which a later try does again.
    await tests.deleteWhere({ accountId: account.id, testedBefore: since }, { ...passedOn(options), returning: "none" })
      .then(() => tests.deleteWhere({ userId: person, testedBefore: since }, { ...anyHomeOf(options), returning: "none" }))
      .catch((error) => console.warn(`Forgetting old tries of a typed password failed; a later try forgets them: ${error?.message || error}`));
  }
  if (taken.gone) throw new ConnectionError(404, ACCOUNT_GONE, { code: "integrations_account_not_found" });
  if (taken.full === "account") {
    throw new ConnectionError(429, `That's ${TESTS.most} tests in ${TESTS.minutes} minutes: wait a few minutes before testing again.`, {
      code: "integrations_credentials_account_tests_limit",
      params: { most: TESTS.most, minutes: TESTS.minutes }
    });
  }
  if (taken.full === "person") {
    const wait = Math.max(1, Math.ceil((new Date(taken.oldest).getTime() + TRIES.minutes * 60000 - Date.now()) / 60000));
    throw new ConnectionError(429, `That's ${TRIES.most} tries of a typed password in ${TRIES.minutes} minutes: try again in ${wait} minute${wait === 1 ? "" : "s"}.`, {
      code: "integrations_credentials_tests_limit",
      params: { most: TRIES.most, minutes: TRIES.minutes, wait }
    });
  }
}

/**
 * A test of typed credentials for an account its caller may change (the Test button, plan item 14): the kind's own
 * test, step by step, with nothing saved; a home's own credentials (D-93) by its owners and admins only. A test signs in
 * to the person's servers and could be used to try passwords, so it takes a try (takeTry): at most TESTS.most an account
 * and TRIES.most a person, saves included, in ten minutes.
 * @param {{ accounts: { manageableAccount: Function, withLockedAccount: Function, personOf: Function },
 *   pluginOf: (id: string) => object, credentialKinds: Record<string, object>, tests: any,
 *   systemContext: (reason: string) => object }} parts `tests`: the credential_tests handle
 * @param {string} accountId
 * @param {Record<string, unknown>} body the form's values
 * @param {object} options
 */
export async function testCredentials({ accounts, pluginOf, credentialKinds, tests, systemContext }, accountId, body, options) {
  const account = await accounts.manageableAccount(accountId, options);
  const plugin = pluginOf(account.pluginId);
  const kind = credentialKind(plugin, credentialKinds);
  mustEnterHomeCredentials(plugin, options);
  if (!kind.test) throw new ConnectionError(409, `${plugin.name} has no test: save the credentials to check them.`, { code: "integrations_credentials_untestable" });
  const values = kind.normalize(credentialValues(plugin, body));
  await takeTry({ accounts, tests, systemContext }, account, "test", options);
  return kind.test(values);
}
