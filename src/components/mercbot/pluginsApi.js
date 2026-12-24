import { httpClient as client } from "./httpClient.js";
import { currentHome, requestInHome } from "./homeApi.js";
import { rememberSignInAsked, rememberWayBack, signInInThisTab } from "./signInReturn.js";

// Client for the integrations package (packages/integrations).

// Connect apps belongs to the current home (D-37): a person's own accounts and the home's.

// The release's catalogue of apps (D-33), the same for every home: read once a page, by the version the home's state
// names, which the browser keeps until a release names another (GET /api/plugins/catalogue?v=).
// readable-check: allow module-state - shared resource: one release's catalogue, the same for every home and screen on the page
let catalogueRead = null;

/** The catalogue `version` names: read once, or again when a read of it failed or a new release names another. */
function catalogueOf(version) {
  if (catalogueRead?.version !== version) {
    const read = client.request(`/api/plugins/catalogue?v=${encodeURIComponent(version)}`).then((answer) => answer.plugins);
    catalogueRead = { version, read };
    read.catch(() => {
      if (catalogueRead?.read === read) catalogueRead = null;
    });
  }
  return catalogueRead.read;
}

/**
 * A Connect apps answer as the whole list, from the home's state (`state=1`: only the apps with something of the home's)
 * and the catalogue it names, by the routes' rule (packages/integrations registerRoutes.js): every other app is as the
 * catalogue has it, not installed, with no accounts, every action on and not wanted.
 * @param {{ plugins: Array<Record<string, any>>, catalogue: string }} answer
 */
async function withCatalogue({ plugins: homeApps, catalogue: version, ...answer }) {
  const home = new Map(homeApps.map((plugin) => [plugin.id, plugin]));
  const catalogue = await catalogueOf(version);
  return {
    ...answer,
    plugins: catalogue.map((entry) => ({
      ...entry,
      installed: false,
      canRemove: false,
      accounts: [],
      ...(entry.actions?.length ? { actions: entry.actions.map((action) => ({ ...action, enabled: true })) } : {}),
      ...(entry.soon ? { wanted: false } : {}),
      ...home.get(entry.id)
    }))
  };
}

/** A call whose answer carries Connect apps' list: asked for as the home's state, answered as the whole list. */
const listing = (path, options) => requestInHome(client, `${path}${path.includes("?") ? "&" : "?"}state=1`, options).then(withCatalogue);

export const pluginsApi = {
  // Connect apps' list, each app with the home's state of it, and the person's skills: the home's state is read on
  // every call, the catalogue once a page.
  list: () => listing("/plugins"),
  // Only the apps installed in the home (`installed=1`), for the composer's tokens and the search palette, which offer
  // nothing else: not the whole catalogue.
  installed: () => requestInHome(client, "/plugins?installed=1"),
  // Each change answers the list as it now stands, read as list's is.
  install: (pluginId) => listing(`/plugins/${pluginId}/install`, { method: "POST", body: {} }),
  uninstall: (pluginId) => listing(`/plugins/${pluginId}`, { method: "DELETE" }),
  // An account of the home, for everyone in it (D-111); the label may be empty (D-110).
  // An app each person reaches at their own address (D-265) is given it here.
  addAccount: (pluginId, name, address) => listing(`/plugins/${pluginId}/accounts`, { method: "POST", body: { name, ...(address ? { address } : {}) } }),
  // One account as Connect apps shows it, while the screen waits for its sign-in.
  account: (accountId) => requestInHome(client, `/plugin-accounts/${accountId}`),
  renameAccount: (accountId, name) => listing(`/plugin-accounts/${accountId}`, { method: "PATCH", body: { name } }),
  // An account's Request pace (D-96): "gentle", "normal" or "fast".
  choosePace: (accountId, pace) => listing(`/plugin-accounts/${accountId}/pace`, { method: "PUT", body: { pace } }),
  // "Only I can send or change things with this account" (D-319): its connector's alone.
  chooseOnlyConnectorWrites: (accountId, onlyConnectorWrites) =>
    listing(`/plugin-accounts/${accountId}/only-connector-writes`, { method: "PUT", body: { onlyConnectorWrites } }),
  // An action's switch on an app's page.
  setAction: (pluginId, actionId, enabled) => listing(`/plugins/${pluginId}/actions/${actionId}`, { method: "PUT", body: { enabled } }),
  removeAccount: (accountId) => listing(`/plugin-accounts/${accountId}`, { method: "DELETE" }),
  // A private skill is the person's in the current home (D-112).
  updateSkill: (skillId, changes) => requestInHome(client, `/skills/${skillId}`, { method: "PATCH", body: changes }),
  deleteSkill: (skillId) => requestInHome(client, `/skills/${skillId}`, { method: "DELETE" }),
  connect: (accountId) => requestInHome(client, `/plugin-accounts/${accountId}/connect`, { method: "POST", body: {} }),
  finishSignIn: (address) => listing("/connections/finish", { method: "POST", body: { address } }),
  // A sign-in this copy lends a copy linked to the person's account, begun here signed in (D-97): `{ url, app }`.
  beginLentSignIn: (state) => client.request("/api/connections/lent/begin", { method: "POST", body: { state } }),
  // An app connected with the home's API credentials (D-93): entering them, and who each person is at the app.
  enterCredentials: (accountId, values) => listing(`/plugin-accounts/${accountId}/credentials`, { method: "POST", body: values }),
  // Typed credentials tested with the app, step by step, nothing saved (an Email account's Test, plan item 14).
  testCredentials: (accountId, values) => requestInHome(client, `/plugin-accounts/${accountId}/credentials/test`, { method: "POST", body: values }),
  appPerson: (accountId) => requestInHome(client, `/plugin-accounts/${accountId}/people/me`),
  appPeople: (accountId) => requestInHome(client, `/plugin-accounts/${accountId}/people`),
  appUsers: (accountId, words) => requestInHome(client, `/plugin-accounts/${accountId}/app-users?${new URLSearchParams({ q: words })}`),
  pickAppUser: (accountId, appUserId) => requestInHome(client, `/plugin-accounts/${accountId}/people/me`, { method: "PUT", body: { appUserId } }),
  confirmAppPerson: (accountId, userId) => requestInHome(client, `/plugin-accounts/${accountId}/people/${userId}/confirm`, { method: "POST", body: {} }),
  forgetAppPerson: (accountId, userId) => requestInHome(client, `/plugin-accounts/${accountId}/people/${userId}`, { method: "DELETE" }),
  // The person's own GitHub repositories Mercbot's GitHub App reaches, whose name holds `words`, a page at a time, for a bot's
  // card (D-128): { repositories: [{ id, fullName, private, write }], next, installUrl }.
  githubRepositories: (words = "", after = null) =>
    requestInHome(client, `/github/repositories?${new URLSearchParams({ q: words, ...(after ? { after } : {}) })}`)
};

// This copy's link to a hub, another Mercbot that connects accounts for it (D-31). Its status
// and unlinking are asked from the current home: its owners and admins may unlink too.
export const bridgeApi = {
  status: () => requestInHome(client, "/bridge/link"),
  link: (name) => client.request("/api/bridge/link", { method: "POST", body: { name } }),
  check: () => client.request("/api/bridge/link/check", { method: "POST", body: {} }),
  unlink: () => requestInHome(client, "/bridge/link", { method: "DELETE" })
};

// Sign-in opens in a window of its own on a computer, which hands over to the provider's consent screen and closes once
// it's done; on a phone it takes this tab, through the router, and comes back (D-110, signInReturn.js). `connectPage` is
// its page, from usePaths().page("/connect", { surface: "account" }); `router` the caller's; `cardChat` the chat of the
// bot's connect card it was started from, which a sign-in that took the tab comes back to. The page starts it at once,
// as this browser asked for it (rememberSignInAsked).
export function openSignIn(connectPage, plugin, account, router, { cardChat = "" } = {}) {
  const query = new URLSearchParams({ plugin: plugin.id, home: currentHome(), ...(account ? { account: account.id } : {}) });
  const address = `${connectPage}?${query}`;
  rememberSignInAsked({ plugin: plugin.id, home: query.get("home"), account: account ? account.id : "" });
  if (signInInThisTab()) {
    rememberWayBack(plugin.id, cardChat);
    router.push(address);
  } else {
    window.open(address, "_blank", "popup,width=520,height=720,noopener");
  }
}
