import { ActAsRefusedError, ConnectorAuthError } from "./connector.js";
import { ConnectionError } from "./oauth.js";

// An app that hosts its own connection point (a remote MCP server, D-34) and signs in with a key rather than a sign-in
// page (D-288): plugin.json has both its "mcp" block and `credentials: { kind: "mcp-key" }`, whose one field is the key.
// The key is sent as `Authorization: Bearer <key>` to the app's connection point only, sealed in plugin_accounts.tokens
// as every credential is, and never renewed: the app turning it down signs the account out, for its person to enter it
// again. An app whose keys follow docs/mcp-keys.md ("mcp": { "actAs": "email" }, D-290) takes two kinds of key, and its
// form asks which (`keyKind`): a person's own user key, which acts only as the person who made it and names nobody, and
// the home's key (a super key an admin of the app makes), which names, on every call, the person whose turn it is by
// their sign-in address (connectorAccounts.js). Each is tried as the kind it was added as before it's kept.

/** The key a person pastes, as it is kept: trimmed, one line, without a "Bearer " they may have copied with it. */
export function pastedKey(typed) {
  const key = String(typed ?? "").trim().replace(/^bearer\s+/iu, "");
  if (!key || /\s/u.test(key)) {
    throw new ConnectionError(400, "Paste the key as it was given: one line, without spaces.", { code: "integrations_key_invalid" });
  }
  return key;
}

/**
 * Whose key an account of an app whose keys follow docs/mcp-keys.md holds (D-290): "user" (a person's own, as every key
 * kept before the home's key was one), "home", or null for any other app's account or one with no key yet.
 * @param {object | null} plugin the account's app
 * @param {{ tokens?: object | null }} account a record with its tokens
 * @param {(sealed: object) => Promise<any>} opened opens the account's keys on its row
 * @returns {Promise<"home" | "user" | null>}
 */
export async function keyKindIn(plugin, account, opened) {
  if (plugin?.mcp?.actAs !== "email" || plugin.credentials?.kind !== "mcp-key" || !account.tokens) return null;
  try {
    return (await opened(account.tokens)).values?.keyKind === "home" ? "home" : "user";
  } catch {
    return null;
  }
}

/**
 * The key kind of credentials (credentials.js), on the general connector.
 * @param {{ connector: { signedIn: Function, tools: Function, storeTools: Function } }} parts
 */
export function createMcpKeyCredentials({ connector }) {
  /**
   * Whether the app takes the key naming nobody (D-290): a user key is taken, acting as its maker; the home's key (a
   * super key), which must always name the person it acts as, is refused (400, or 403). Sent directly, as every sign-in
   * step is.
   */
  async function namesNobody(plugin, token) {
    try {
      await connector.tools(plugin, { token });
      return true;
    } catch (error) {
      if (error instanceof ConnectorAuthError || (error instanceof ConnectionError && error.params?.status === 400)) return false;
      throw error;
    }
  }

  // Only the key, and whose key it is, are the form's: who it acts as is never typed.
  const normalize = (values) => ({ key: pastedKey(values.key), ...(values.keyKind ? { keyKind: values.keyKind } : {}) });
  const org = () => "";
  const api = () => "";

  /** No key to make: the pasted key is the access, until the app turns it down. */
  async function mint(values) {
    return { access: values.key, expiresAt: null };
  }

  /** The key the app turned down altogether (401), in words. */
  const refused = (plugin) =>
    new ConnectionError(400, `${plugin.name} turned that key down: check it, and that it's a ${plugin.name} key.`, {
      code: "integrations_key_refused",
      params: { app: plugin.name }
    });

  /**
   * The key tried with the app before it's kept: its actions listed (and kept for its page's switches), and for an app
   * whose keys follow docs/mcp-keys.md, as the kind it was added as. Both kinds are asked once naming `email`, the sign-in
   * address of the person adding it, which a user key takes only from the person who made it and the home's key only for
   * someone the app has; then once naming nobody, which a user key takes and the home's key, always naming someone, is
   * refused. A person's own account is labelled with who the app says signed in, else that address; the home's, and a key
   * that names nobody, with the app's host.
   * @param {{ values: { key: string, keyKind?: string }, plugin: object, email?: string, options?: object }} input
   */
  async function check({ values, plugin, email = "", options }) {
    const host = new URL(plugin.mcp.url).host;
    if (plugin.mcp.actAs !== "email") {
      const found = await connector.signedIn(plugin, { token: values.key }).catch((error) => {
        throw error instanceof ConnectorAuthError ? refused(plugin) : error;
      });
      await connector.storeTools(plugin, found.tools, options, { create: true });
      return { label: found.label || host, values: { key: values.key }, matched: [], unmatched: [], more: false };
    }
    const home = values.keyKind === "home";
    if (!email) {
      throw new ConnectionError(409, `${plugin.name} acts as each person by their sign-in address, and this account's person has none.`, {
        code: "integrations_key_person_unknown",
        params: { app: plugin.name }
      });
    }
    let found;
    try {
      // Sent directly, as every sign-in step is: the account takes its turns once it's connected.
      found = await connector.signedIn(plugin, { token: values.key, actAs: email });
    } catch (error) {
      if (error instanceof ConnectorAuthError) throw refused(plugin);
      if (!(error instanceof ActAsRefusedError)) throw error;
      throw home
        ? new ConnectionError(400, `${plugin.name} has no user with your sign-in address (${email}): the home's key acts as each person by theirs.`, {
          code: "integrations_key_person_unmatched",
          params: { app: plugin.name }
        })
        : new ConnectionError(400, `${plugin.name} won't act as ${email} with that key: it's someone else's. Enter a key you made in ${plugin.name} yourself.`, {
          code: "integrations_key_not_yours",
          params: { app: plugin.name }
        });
    }
    const alone = await namesNobody(plugin, values.key);
    if (!home && !alone) {
      throw new ConnectionError(400, `That ${plugin.name} key acts for anyone it names, so it's a key for the whole home: add it as the home's key, or enter a key you made in ${plugin.name} yourself.`, {
        code: "integrations_key_acts_for_anyone",
        params: { app: plugin.name }
      });
    }
    if (home && alone) {
      throw new ConnectionError(400, `That ${plugin.name} key acts only as the person who made it: add it as your own key. The home's key is one that acts for anyone it names, made by an admin of ${plugin.name}.`, {
        code: "integrations_key_acts_as_maker",
        params: { app: plugin.name }
      });
    }
    await connector.storeTools(plugin, found.tools, options, { create: true });
    return {
      label: home ? host : found.label || email,
      values: { key: values.key, keyKind: home ? "home" : "user" },
      matched: [],
      unmatched: [],
      more: false
    };
  }

  return Object.freeze({
    name: "The app",
    normalize,
    org,
    api,
    mint,
    check
  });
}
