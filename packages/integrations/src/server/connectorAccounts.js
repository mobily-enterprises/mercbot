import { ActAsRefusedError, ConnectorAuthError, atAddress } from "./connector.js";
import { ConnectionError, fresh } from "./oauth.js";

// How long a server keeps an account's list of an app's actions before asking the app again.
const TOOLS_MINUTES = 10;

/**
 * The connected accounts of apps that host their own connection point (D-34), once connections.js has signed them in:
 * who signed in and the app's actions right after a sign-in, each action run with a key that is renewed when it runs out
 * or the app refuses it, an account signed out when the app no longer takes its sign-in, and the sign-in withdrawn at
 * the app when the account is removed (or whoever runs the copy disconnects it).
 * @param {object} dependencies
 * @param {ReturnType<typeof import("./connector.js").createConnector>} dependencies.connector
 * @param {import("./types.js").Accounts} dependencies.accounts
 * @param {import("./types.js").OAuthClient} dependencies.oauthClient
 * @param {(pluginId: string) => object | null} dependencies.pluginOf the catalogue's entry for an app
 * @param {{ seal: (accountId: string, value: unknown) => Promise<object>, open: (accountId: string, sealed: object) => Promise<any> }}
 *   dependencies.tokens an account's keys, sealed for its row and opened on it (connections.js)
 * @param {(account: object, plugin: object) => typeof fetch} dependencies.paced the account's own way to its app, in its
 *   Request pace (appRequests.js, D-96)
 * @param {(userId: string, options: object) => Promise<string>} dependencies.emailOf a person's sign-in address, which the
 *   home's key of an app whose keys follow docs/mcp-keys.md names on each call (D-290)
 */
export function createConnectorAccounts({ connector, accounts, oauthClient, pluginOf, tokens: accountTokens, paced, emailOf }) {
  // Each account's list of its app's actions, as this server last asked for it: a bot asks for the
  // list before using an app, and each action it runs is checked against it. The home's key (D-290) lists what each
  // person may do there, so its lists are kept by the person it acted as too.
  const toolLists = new Map();
  /** Forgets an account's lists, the ones kept by each person its home's key acted as included. */
  const forgetLists = (accountId) => {
    for (const key of toolLists.keys()) if (key === accountId || key.startsWith(`${accountId} `)) toolLists.delete(key);
  };
  // A registration at an address no account signs in at any more goes with its last account (D-265).
  accounts.whenRemoved((removed, options) => connector.forgetUnused(removed, accounts.addressesInUse, options));

  /**
   * Right after a sign-in: the label (who signed in) and the app's actions, kept for its page's switches. `plugin` is the
   * app at the account's address (atAddress).
   */
  async function signedIn(plugin, access, options) {
    try {
      const { tools, label } = await connector.signedIn(plugin, access);
      await connector.storeTools(plugin, tools, options);
      return label;
    } catch (error) {
      console.warn(`Reading ${plugin.name}'s actions after a sign-in failed; it's connected anyway.`, error?.message || error);
      return null;
    }
  }

  /**
   * An account whose app no longer takes its sign-in (withdrawn on the app's own site, or run out):
   * it shows as needing sign-in again in Connect apps, still named, and the bot says so plainly.
   */
  async function signedOutByApp(account, plugin, options) {
    forgetLists(account.id);
    await accounts.patchAccount(account, { tokens: null, status: "needs-auth", signInState: null, connectedAt: null }, options);
    return new ConnectionError(
      409,
      `${plugin.name} isn't connected any more: its sign-in was withdrawn or has run out. Sign in again from Connect accounts.`,
      { code: "integrations_connector_signed_out", params: { app: plugin.name, account: account.label || account.name } }
    );
  }

  const notConnected = (account, plugin) =>
    new ConnectionError(409, `${plugin.name} isn't connected. Connect it in Connect accounts.`, {
      code: "integrations_account_signed_out",
      params: { account: account.name, provider: plugin.name }
    });

  /**
   * Runs `work` with a key for one of the call's connected accounts of such an app. A key about to
   * run out is renewed first; a key the app refuses is renewed once and tried again. A renewal the
   * app refuses (invalid_grant, or no way to renew) signs the account out: the apps say such a
   * refusal is final. A renewal holds the account's row: Notion and Todoist take each refresh key
   * once, so of two servers (or calls) renewing at once the second waits and takes the first's new
   * key instead of being refused (D-15).
   */
  async function withKey(accountId, options, work) {
    const account = await accounts.reachableAccount(accountId, options, { tokens: true });
    const listed = pluginOf(account.pluginId);
    if (!listed?.mcp) {
      throw new ConnectionError(400, `${listed?.name || "That app"} has its own tools, not a connection point.`, {
        code: "integrations_connector_not_connector",
        params: { app: listed?.name || account.pluginId }
      });
    }
    if (!account.tokens || account.status !== "connected") throw notConnected(account, listed);
    // The app at the account's own address, for an app each person reaches at theirs (D-265).
    const plugin = atAddress(listed, account.address);
    if (listed.credentials) return withPastedKey(account, plugin, options, work);
    const provider = await connector.provider(plugin, options);
    let tokens = await accountTokens.open(account.id, account.tokens);
    const renew = async () => {
      const used = tokens.access;
      const renewed = await accounts.withLockedAccount(account, options, async (locked, txOptions) => {
        if (!locked?.tokens || locked.status !== "connected") return { refused: notConnected(account, plugin) };
        const current = await accountTokens.open(account.id, locked.tokens);
        // Renewed meanwhile by another server or call: its key is the one to use.
        if (current.access !== used && fresh(current)) return { tokens: current };
        if (!current.refresh) return { refused: await signedOutByApp(account, plugin, txOptions) };
        try {
          const next = await oauthClient.refresh(provider, current);
          await accounts.patchAccount(account, { tokens: await accountTokens.seal(account.id, next) }, txOptions);
          return { tokens: next };
        } catch (error) {
          if (error?.error === "invalid_grant" || error?.error === "invalid_client") return { refused: await signedOutByApp(account, plugin, txOptions) };
          throw new ConnectionError(502, `${plugin.name} didn't renew the sign-in. Try again in a few minutes.`, {
            code: "integrations_connector_renewal_failed",
            params: { app: plugin.name }
          });
        }
      });
      if (renewed.refused) throw renewed.refused;
      tokens = renewed.tokens;
    };
    if (!fresh(tokens)) await renew();
    const fetch = paced(account, plugin);
    try {
      return await work(plugin, { token: tokens.access, fetch }, account);
    } catch (error) {
      if (!(error instanceof ConnectorAuthError)) throw error;
    }
    await renew();
    try {
      return await work(plugin, { token: tokens.access, fetch }, account);
    } catch (error) {
      if (error instanceof ConnectorAuthError) throw await signedOutByApp(account, plugin, options);
      throw error;
    }
  }

  /**
   * Who a call with an account's pasted key acts as (D-290), for an app whose keys follow docs/mcp-keys.md: a person's
   * own key names nobody, and only its person's turns use it (403 for anyone else's, whatever chose the account); the
   * home's key names the person whose turn it is, by their sign-in address, read here from who the call is for, never
   * from anything a bot or a person typed. Any other app's key names nobody. Answers the `actAs` to send, or "".
   */
  async function actingAs(account, plugin, kept, options) {
    if (plugin.mcp.actAs !== "email") return "";
    const person = String(accounts.personOf(options) ?? "");
    if (kept.values?.keyKind !== "home") {
      if (person && person === account.userId) return "";
      throw new ConnectionError(403, `This ${plugin.name} account is another person's own: it acts only as them, so only their turns use it.`, {
        code: "integrations_key_not_theirs",
        params: { app: plugin.name }
      });
    }
    const email = person ? await emailOf(person, options) : "";
    if (!email) {
      throw new ConnectionError(409, `The home's ${plugin.name} key acts as the person whose turn it is, by their sign-in address, and this turn's person has none. Connect your own ${plugin.name}: enter your own key in Connect accounts.`, {
        code: "integrations_key_person_unknown",
        params: { app: plugin.name }
      });
    }
    return email;
  }

  /**
   * Runs `work` for an account of an app that signs in with a key (D-288): the key as it was entered, never renewed, and
   * the person it acts as (actingAs). A key the app turns down signs the account out, for its person to enter a new one;
   * the home's key refused for the person it named (D-290) stays, and they are told to connect their own.
   */
  async function withPastedKey(account, plugin, options, work) {
    const kept = await accountTokens.open(account.id, account.tokens);
    const actAs = await actingAs(account, plugin, kept, options);
    const access = { token: kept.access, fetch: paced(account, plugin), ...(actAs ? { actAs } : {}) };
    try {
      return await work(plugin, access, account);
    } catch (error) {
      if (error instanceof ActAsRefusedError) {
        throw new ConnectionError(409, `${plugin.name} has no user with your sign-in address (${actAs}), so the home's ${plugin.name} key can't act for you. Connect your own ${plugin.name}: enter your own key in Connect accounts.`, {
          code: "integrations_key_person_unmatched",
          params: { app: plugin.name }
        });
      }
      if (!(error instanceof ConnectorAuthError)) throw error;
    }
    forgetLists(account.id);
    await accounts.patchAccount(account, { tokens: null, status: "needs-auth", signInState: null, connectedAt: null }, options);
    throw new ConnectionError(409, `${plugin.name} isn't connected any more: it turned down the key. Enter a new key in Connect accounts.`, {
      code: "integrations_connector_signed_out",
      params: { app: plugin.name, account: account.label || account.name }
    });
  }

  /**
   * Refuses, as a call with the account's key would (actingAs), a turn that may not use it: another person's own key
   * (D-290). For what Mercbot answers in the app's place, such as an event stream's watches (D-265), before it does.
   * Nothing is sent to the app.
   */
  async function mayUse(accountId, options) {
    const account = await accounts.reachableAccount(accountId, options, { tokens: true });
    const listed = pluginOf(account.pluginId);
    if (!listed?.mcp || !listed.credentials || !account.tokens) return;
    await actingAs(account, atAddress(listed, account.address), await accountTokens.open(account.id, account.tokens), options);
  }

  /**
   * The app's actions for one account: `{ name, title, description, inputSchema, annotations }`, as
   * the app lists them, kept for a few minutes.
   */
  function tools(accountId, options) {
    return withKey(accountId, options, async (plugin, access, account) => {
      const listKey = access.actAs ? `${account.id} ${access.actAs}` : account.id;
      const kept = toolLists.get(listKey);
      if (kept && kept.at > Date.now() - TOOLS_MINUTES * 60000) return kept.tools;
      const found = await connector.tools(plugin, access);
      toolLists.set(listKey, { at: Date.now(), tools: found });
      await connector.storeTools(plugin, found, options).catch(() => {});
      return found;
    });
  }

  /**
   * Runs one of the app's actions as the account: what the app answered (`content`, `isError`), `waiting` with the
   * `links` shown when it waits for the person on its own page (D-265, connector.call's `onLink`).
   */
  function call(accountId, name, input, options, { onLink } = {}) {
    return withKey(accountId, options, (plugin, access) => connector.call(plugin, access, name, input, { onLink }));
  }

  /**
   * The account's events (D-265), for as long as `handlers.signal` lets them come: one held stream (connector.stream),
   * its key renewed first when it's about to run out, and once more when the app refuses it. Answers why it ended.
   */
  function stream(accountId, options, handlers) {
    return withKey(accountId, options, (plugin, { token, actAs }) => connector.stream(plugin, { token, actAs }, handlers));
  }

  /**
   * On removing an account (or whoever runs the copy disconnecting it): the app withdraws its permission too, where it
   * can. A key that can't be opened any more (the vault key changed) can't be withdrawn, and the log says so: the account
   * goes here all the same (D-315).
   */
  async function withdraw(account, options) {
    forgetLists(account.id);
    const listed = pluginOf(account.pluginId);
    // A pasted key (D-288) has no sign-in to withdraw at the app: it's the app's to revoke.
    if (!account.tokens || !listed?.mcp || listed.credentials) return;
    let tokens = null;
    try {
      tokens = await accountTokens.open(account.id, account.tokens);
    } catch (error) {
      console.warn(`A removed ${listed.name} account's key couldn't be opened, so it wasn't withdrawn there. ${error?.message || error}`);
      return;
    }
    await Promise.resolve()
      .then(() => connector.provider(atAddress(listed, account.address), options))
      .then((provider) => oauthClient.revoke(provider, tokens.refresh || tokens.access))
      .catch((error) => console.warn(`Withdrawing the ${listed.name} sign-in at the app failed; it is removed here anyway.`, error?.message || error));
  }

  return Object.freeze({
    signedIn,
    mayUse,
    tools,
    call,
    stream,
    withdraw
  });
}
