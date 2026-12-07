import { ConnectorAuthError } from "./connector.js";
import { ConnectionError } from "./oauth.js";

// An app that hosts its own connection point (a remote MCP server, D-34) and signs in with a key rather than a sign-in
// page (D-288): plugin.json has both its "mcp" block and `credentials: { kind: "mcp-key" }`, whose one field is the key.
// The key is sent as `Authorization: Bearer <key>` to the app's connection point only, sealed in plugin_accounts.tokens
// as every credential is, and never renewed: the app turning it down signs the account out, for its person to enter it
// again. An app whose keys act for whoever the caller names (JSKIT's service keys, "mcp": { "actAs": "email" }) is told
// on every call which person that is (`Act-As-User`): the person who added the account, by their sign-in address the
// first time, then by the id the app answered it acted as (`Acting-As-User`), so a key never acts as anyone else.

/** The key a person pastes, as it is kept: trimmed, one line, without a "Bearer " they may have copied with it. */
export function pastedKey(typed) {
  const key = String(typed ?? "").trim().replace(/^bearer\s+/iu, "");
  if (!key || /\s/u.test(key)) {
    throw new ConnectionError(400, "Paste the key as it was given: one line, without spaces.", { code: "integrations_key_invalid" });
  }
  return key;
}

/**
 * The key kind of credentials (credentials.js), on the general connector.
 * @param {{ connector: { signedIn: Function, storeTools: Function } }} parts
 */
export function createMcpKeyCredentials({ connector }) {
  // Only the key is the form's: who it acts as is never typed.
  const normalize = (values) => ({ key: pastedKey(values.key) });
  const org = () => "";
  const api = () => "";

  /** No key to make: the pasted key is the access, until the app turns it down. */
  async function mint(values) {
    return { access: values.key, expiresAt: null };
  }

  /**
   * The key tried with the app before it's kept: its actions listed (and kept for its page's switches), as `email`'s
   * person where the app acts for whoever is named, keeping the id the app says it acted as. The account is labelled
   * with who the app says signed in, else that address, else the app's host.
   * @param {{ values: { key: string }, plugin: object, email?: string, options?: object }} input
   */
  async function check({ values, plugin, email = "", options }) {
    const actsAs = plugin.mcp.actAs === "email";
    if (actsAs && !email) {
      throw new ConnectionError(409, `${plugin.name} acts as the person who adds it, by their sign-in address, and this account's person has none.`, {
        code: "integrations_key_person_unknown",
        params: { app: plugin.name }
      });
    }
    let found;
    try {
      // Sent directly, as every sign-in step is: the account takes its turns once it's connected.
      found = await connector.signedIn(plugin, { token: values.key, ...(actsAs ? { actAs: email } : {}) });
    } catch (error) {
      if (!(error instanceof ConnectorAuthError)) throw error;
      throw new ConnectionError(400, `${plugin.name} turned that key down${actsAs ? ` for ${email}` : ""}: check it, and that it's for your own ${plugin.name} account.`, {
        code: "integrations_key_refused",
        params: { app: plugin.name }
      });
    }
    await connector.storeTools(plugin, found.tools, options, { create: true });
    const actAs = actsAs ? found.actingAs || email : "";
    return {
      label: found.label || (actsAs ? email : new URL(plugin.mcp.url).host),
      values: { key: values.key, ...(actAs ? { actAs } : {}) },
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
