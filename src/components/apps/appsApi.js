import { saidByServer } from "@/components/mercbot/accountApi.js";
import { httpClient as client } from "@/components/mercbot/httpClient.js";
import { homePath, requestInHome } from "@/components/mercbot/homeApi.js";
import { uploadFile } from "./uploadFile.js";

// Client for the Apps routes (packages/apps, D-35). Every app belongs to the current home (D-36);
// writes carry the CSRF token through JSKIT's client.
const request = (path, options) => client.request(homePath(`/apps${path}`), options);
const post = (path, body = {}) => request(path, { method: "POST", body });
const app = (slug) => `/${encodeURIComponent(slug)}`;

const queryString = (params) => {
  const entries = Object.entries(params || {}).filter(([, value]) => value !== undefined && value !== null && value !== "");
  return entries.length ? `?${new URLSearchParams(entries)}` : "";
};
/**
 * The message to show for a failed request: the server's own words when it refused with some, else `fallback`, by the
 * rule every screen shares (accountApi.js saidByServer). The transport's wording ("Network request failed.", "Request
 * failed with status 502.", a deadline's "signal timed out"), a hidden server failure, a failure on the server's side
 * without Mercbot's own code (a proxy's or a crashed service's words) and an error no server answered keep the fallback.
 * @param {unknown} error
 * @param {string} fallback
 */
export const errorText = (error, fallback) => saidByServer(error, fallback);

// A table's records, and one record (`id`), in the Data tab's routes.
const records = (table, id = null) => `/app-data/tables/${encodeURIComponent(table)}/records${id === null ? "" : `/${encodeURIComponent(id)}`}`;

export const appsApi = {
  builder: () => request("/builder"),
  setBuilder: (botId) => request("/builder", { method: "PUT", body: { botId } }),
  // The home's tables with their counts and the apps using them; `{ app }` only that app's, `{ brief: true }` without either.
  tables: (params) => requestInHome(client, `/app-data/tables${queryString(params)}`),
  // Who may read and change a table's records (D-138): its owners and admins choose.
  setTableAccess: (table, access) => requestInHome(client, `/app-data/tables/${encodeURIComponent(table)}/access`, { method: "PUT", body: access }),
  activity: (filters) => requestInHome(client, `/app-activity${queryString(filters)}`),
  records: (table, params) => requestInHome(client, `${records(table)}${queryString(params)}`),
  createRecord: (table, values) => requestInHome(client, records(table), { method: "POST", body: { values } }),
  updateRecord: (table, id, values) => requestInHome(client, records(table, id), { method: "PATCH", body: { values } }),
  // A record's file or picture (D-130), uploaded as a form: the server stores it in Database files and answers the record;
  // `onProgress(percent)` hears how much has gone up, and `signal` stops it (a Cancel).
  attachFile: async (table, id, field, file, onProgress, signal = null) =>
    (await uploadFile(homePath(`${records(table, id)}/files/${encodeURIComponent(field)}`), file, { onProgress, signal })).record,
  obsoleteRecord: (table, id) => requestInHome(client, `${records(table, id)}/obsolete`, { method: "POST", body: {} }),
  restoreRecord: (table, id) => requestInHome(client, `${records(table, id)}/restore`, { method: "POST", body: {} }),
  // A page of a record's changes, newest first: { events, more }; `before` (the last change shown) asks for older ones.
  recordHistory: (table, id, before = null) => requestInHome(client, `${records(table, id)}/history${queryString({ before })}`),
  // The records that link to one (D-130), by table and link field, the first page of each.
  relatedRecords: (table, id) => requestInHome(client, `${records(table, id)}/related`),
  importRecords: (table, body) => requestInHome(client, `/app-data/tables/${encodeURIComponent(table)}/import`, { method: "POST", body }),
  fieldImpact: (fieldId) => requestInHome(client, `/app-data/fields/${encodeURIComponent(fieldId)}/impact`),
  removeField: (fieldId) => requestInHome(client, `/app-data/fields/${encodeURIComponent(fieldId)}/remove`, { method: "POST", body: {} }),
  watches: (botId) => request(`/watches${queryString({ bot: botId })}`),
  setWatch: (id, enabled) => request(`/watches/${encodeURIComponent(id)}`, { method: "PATCH", body: { enabled } }),
  removeWatch: (id) => request(`/watches/${encodeURIComponent(id)}`, { method: "DELETE" }),
  list: () => request(""),
  setPins: (appIds) => request("/pins", { method: "PUT", body: { appIds } }),
  get: (slug, version) => request(`${app(slug)}${version === "draft" ? "?version=draft" : ""}`),
  // The person's own chat with the app's bot (D-147), made the first time: { chat, bot }; 409 apps_bot_missing without one.
  botChat: (slug) => post(`${app(slug)}/bot-chat`),
  // A view as a part of a screen shows it: { app: { id, slug }, screen, tables, style }.
  viewPart: (slug, { look = false } = {}) => request(`${app(slug)}/part${look ? "?look=1" : ""}`),
  // `options.signal` drops a read the page no longer needs.
  query: (slug, body, options = {}) => request(`${app(slug)}/query`, { method: "POST", body, signal: options.signal }),
  action: (slug, body) => post(`${app(slug)}/action`, body),
  linkChoices: (slug, body) => post(`${app(slug)}/link-choices`, body),
  move: (slug, body) => post(`${app(slug)}/move`, body),
  // A Calendars part's ask (D-246): { screen, path, op: "available" | "link" | "unlink" | "sync", input }.
  calendars: (slug, body) => post(`${app(slug)}/calendars`, body),
  addressBooks: (slug, body) => post(`${app(slug)}/address-books`, body),
  publish: (slug) => post(`${app(slug)}/publish`),
  // A draft preview's practice data starts again from the live records (D-71).
  resetPractice: (slug) => post(`${app(slug)}/practice/reset`),
  // A page of versions, newest first ({ versions, more }); `before` is the last one shown.
  versions: (slug, before) => request(`${app(slug)}/versions${queryString({ before })}`),
  restore: (slug, versionId) => post(`${app(slug)}/restore`, { versionId }),
  retireView: (slug) => post(`${app(slug)}/retire`),
  // Owners and admins remove an app (D-149); the Removed list holds removed apps and retired views ({ views, apps }).
  removeApp: (slug) => post(`${app(slug)}/remove`),
  // Proposing it to BotApps (D-300), owners and admins: what would be sent ({ template, kind, improves }), sending
  // nothing, and sending it with what it does or what changed ({ url, number }); a 422 apps_propose_problems carries
  // params.problems [{ where, message }].
  proposalPreview: (slug) => request(`${app(slug)}/propose/preview`),
  proposeApp: (slug, description) => post(`${app(slug)}/propose`, { description }),
  // Has updates (D-162): an app that follows its template takes its latest version; a fork is refused (409).
  takeTemplateUpdate: (slug) => post(`${app(slug)}/template-update`),
  // Update all (D-221), a round of about 20 seconds leaving out the slugs `tried`:
  // { results: [{ slug, name, updated, failed?, problem? }], remaining }.
  updateAll: (tried = []) => post("/template-update-all", { tried }),
  // Check for updates (D-248): the BotApps repository read again now for the home's apps made from templates:
  // { checked: false } with no repository, else { checked: true, finished, updates: [{ slug, name }] }.
  checkUpdates: () => post("/template-check"),
  retiredViews: () => request("/retired"),
  bringBack: (slug) => post(`/retired/${encodeURIComponent(slug)}/bring-back`),
  updateCopy: (slug, screen) => post(`${app(slug)}/copies/${encodeURIComponent(screen)}/update`),
  templates: () => requestInHome(client, "/apps-templates"),
  // `again`: another copy of a template the home has an app from already (D-141), named "<template> copy 2"; `fresh`: one
  // that starts with its own things instead of sharing the first app's.
  installTemplate: (key, sample, { again = false, fresh = false } = {}) =>
    requestInHome(client, `/apps-templates/${encodeURIComponent(key)}/install`, { method: "POST", body: { sample, again, fresh } }),
  theme: () => requestInHome(client, "/apps-theme"),
  setTheme: (theme) => requestInHome(client, "/apps-theme", { method: "PUT", body: { theme } }),
  // `unlessChosen`: a page filling it from its browser's (browserTimeZone.js), which leaves a zone someone chose.
  setTimeZone: (timeZone, { unlessChosen = false } = {}) => requestInHome(client, "/apps-time-zone", { method: "PUT", body: { timeZone, unlessChosen } }),
  // The home's currency for its apps' money ("EUR"): owners and admins.
  setCurrency: (currency) => requestInHome(client, "/apps-currency", { method: "PUT", body: { currency } }),
  setAppTheme: (slug, theme) => request(`${app(slug)}/theme`, { method: "PUT", body: { theme } }),
  setAppIcon: (slug, look) => request(`${app(slug)}/icon`, { method: "PUT", body: look }),
  // Owners and admins rename an app; its address stays: { slug, name }.
  renameApp: (slug, name) => request(`${app(slug)}/name`, { method: "PUT", body: { name } }),
  scripts: (slug) => request(`${app(slug)}/scripts`),
  setScriptEnabled: (slug, key, enabled) => request(`${app(slug)}/scripts/${encodeURIComponent(key)}/enabled`, { method: "PUT", body: { enabled } }),
  allowConnected: (slug, apps) => request(`${app(slug)}/connected-access`, { method: "PUT", body: { apps } }),
  // What its jobs and public forms send without a button press (D-137).
  sending: (slug) => request(`${app(slug)}/sending`),
  setSending: (slug, sending) => request(`${app(slug)}/sending`, { method: "PUT", body: sending }),
  confirmConnected: (slug, id) => request(`${app(slug)}/connected-confirm/${encodeURIComponent(id)}`, { method: "POST" }),
  homeScripts: () => requestInHome(client, "/apps-scripts"),
  setWebAccess: (entries) => requestInHome(client, "/apps-web-access", { method: "PUT", body: { entries } })
};
