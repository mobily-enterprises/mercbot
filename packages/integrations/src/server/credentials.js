import { passedOn } from "@jskit-ai/resource-runtime/server";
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
 * read; a missing one, unless `optional`, is refused naming it.
 * @param {{ name: string, credentials: { fields: Array<{ id: string, label: string, optional?: boolean, maxLength?: number }> } }} plugin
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
  return new ConnectionError(409, `${plugin.name} connects with API credentials: an owner or admin enters them in Connect apps.`, {
    code: "integrations_credentials_only",
    params: { app: plugin.name }
  });
}

/**
 * An account whose credentials are no longer accepted, or were never entered: 409, enter them again in Connect apps.
 * @param {{ name: string }} kind
 */
export function credentialsMissing(kind) {
  return new ConnectionError(409, `${kind.name} isn't connected: an owner or admin of the home enters its API credentials in Connect apps.`, {
    code: "integrations_credentials_missing",
    params: { app: kind.name }
  });
}

/** How many tests of typed credentials one account may make, and in how long (a test signs in for real). */
const TESTS = Object.freeze({ most: 5, minutes: 10 });

/** The search entries credential_tests' owns entry adds: `testedBefore`, the tests made before a time. */
export const CREDENTIAL_TEST_FILTERS = Object.freeze({
  testedBefore: { type: "dateTime", actualField: "tested_at", filterOperator: "<" }
});

/**
 * A test of typed credentials for an account its caller may change (the Test button, plan item 14): the kind's own
 * test, step by step, with nothing saved. At most TESTS.most an account in TESTS.minutes, counted in credential_tests for
 * every server alike (D-15), as a test signs in to the person's servers and could be used to try passwords: the count
 * is taken under the account's row lock, so two tests at once never both take the last one, and the account's tests
 * older than the window go as it's taken.
 * @param {{ accounts: { manageableAccount: Function, withLockedAccount: Function }, pluginOf: (id: string) => object,
 *   credentialKinds: Record<string, object>, tests: any }} parts `tests`: the credential_tests handle
 * @param {string} accountId
 * @param {Record<string, unknown>} body the form's values
 * @param {object} options
 */
export async function testCredentials({ accounts, pluginOf, credentialKinds, tests }, accountId, body, options) {
  const account = await accounts.manageableAccount(accountId, options);
  const plugin = pluginOf(account.pluginId);
  const kind = credentialKind(plugin, credentialKinds);
  if (!kind.test) throw new ConnectionError(409, `${plugin.name} has no test: save the credentials to check them.`, { code: "integrations_credentials_untestable" });
  const values = kind.normalize(credentialValues(plugin, body));
  const since = new Date(Date.now() - TESTS.minutes * 60000).toISOString();
  const taken = await accounts.withLockedAccount(account, options, async (locked, txOptions) => {
    if (!locked) return null;
    const own = { ...passedOn(txOptions), returning: "none" };
    await tests.deleteWhere({ accountId: account.id, testedBefore: since }, own);
    const [row] = await tests.aggregate({ measures: { made: { count: "*" } }, filters: { accountId: account.id } }, passedOn(txOptions));
    if (Number(row?.made) >= TESTS.most) return false;
    await tests.createMany([{ accountId: account.id }], own);
    return true;
  });
  if (taken === null) throw new ConnectionError(404, "Account not found.", { code: "integrations_account_not_found" });
  if (!taken) {
    throw new ConnectionError(429, `That's ${TESTS.most} tests in ${TESTS.minutes} minutes: wait a few minutes before testing again.`, { code: "integrations_credentials_tests_limit" });
  }
  return kind.test(values);
}
