import extensions from "./extensions.js";
import { roleCatalog } from "./roles.js";
import { surfaceAccessPolicies } from "./surfaceAccessPolicies.js";

export const config = {};

config.surfaceModeAll = "all";
config.surfaceDefaultId = "start";
config.webRootAllowed = "yes";
config.surfaceAccessPolicies = surfaceAccessPolicies;

// Homes (D-36): every person lives in one or more homes (JSKIT workspaces) and may create more. Nobody gets a home made
// for them: a person makes their first one, choosing its address for good, as Mercbot first opens (D-295).
// Nobody is invited into a home here, so JSKIT serves no invitation routes; a copy serving many people turns
// invitations on in config/extensions.js. JSKIT asks how long an invitation would last even with them off. Homes start
// with Mercbot's own colours, which JSKIT themes the page from.
config.tenancyMode = "workspaces";
config.tenancyPolicy = { workspace: { allowSelfCreate: true, autoProvision: false } };
config.roleCatalog = roleCatalog;
config.workspaceInvitations = { enabled: false };
config.workspaceMembers = { defaults: { inviteExpiresInMs: 7 * 24 * 60 * 60 * 1000 } };
config.workspaceSettings = {
  defaults: {
    invitesEnabled: false,
    lightPrimaryColor: "#1C1C1C",
    lightSecondaryColor: "#565F71",
    lightSurfaceColor: "#FFFFFF",
    lightSurfaceVariantColor: "#F0F0F0",
    darkPrimaryColor: "#F5F5F5",
    darkSecondaryColor: "#A6A6A6",
    darkSurfaceColor: "#1F1F1F",
    darkSurfaceVariantColor: "#1F1F1F"
  }
};
// A home may keep its files in its own WebDAV storage (D-26), at any address, a home's NAS included. A copy built on
// Mercbot that serves many people keeps it on the public internet in config/extensions.js (`webdavStorage: {
// privateAddresses: false }`, D-208 amended): an address that is, or resolves to, a private, loopback or link-local one is
// refused before it is reached. Or it turns WebDAV storage off (`enabled: false`): Settings → Files then doesn't offer it
// and the server refuses it; a home already on it keeps its files there until it chooses another place.
config.webdavStorage = { enabled: true, privateAddresses: true };
// The AI providers' prompt caches kept warm (D-274): every 10 minutes, a one-token call to each provider bots' replies
// run on, with the start every home's bots share, unless real work warmed it lately. Off here, as a copy of one's own
// shouldn't spend by default; a copy that serves many homes turns it on in config/extensions.js (`aiWarmUp: { enabled:
// true }`), and AI_WARMUP=off turns it off again. Only staging and production send it.
config.aiWarmUp = { enabled: false };
// An app each person reaches at their own address (D-265: a Vibe64 workspace) is given a whole address in Connect apps.
// A copy built on Mercbot whose people all use one host may let them give only a name, by saying how an address is made
// of it in config/extensions.js (`connectorAddresses: { vibe64: { fromName: "https://{name}.example.com/mcp", example } }`).
config.connectorAddresses = {};
// Where a home's owners and admins propose an app to BotApps (D-300): Mercbot posts it there, only in production, and
// the BotApps proposals service at mercbot.ai files it. A copy sends them elsewhere in config/extensions.js
// (`appProposals: { address }`), or turns proposing off with `address: null`; a copy that provides
// `mercbot.app-proposals` itself files them its own way.
config.appProposals = { address: "https://mercbot.ai/api/app-proposals" };
// The pages run only Mercbot's own scripts and frame only its own pages (config/server.js). A copy built on Mercbot that
// shows another service on them, such as a human check, names that service's https origins in config/extensions.js
// (`contentPolicy: { scriptAndFrameSources: ["https://challenges.cloudflare.com"] }`, D-266): its scripts may run and its
// frames show; an API its scripts call goes in `connectSources` (["https://api.example.com"]), allowed in connect-src. Any
// other source (http, a wildcard, a path, a keyword such as 'unsafe-inline') stops the start.
config.contentPolicy = { scriptAndFrameSources: [], connectSources: [] };
// Notifications on people's devices (D-133, D-262), through JSKIT's push-core and push-web: the kinds of news a person
// turns on or off (the sweep's), Mercbot's own service worker, which loads JSKIT's (src/public/sw.js), and on an
// Android phone one channel for each kind, which the phone's settings show by name.
const PUSH_KINDS = [
  { id: "results", label: "Results from routines and watches" },
  { id: "waiting", label: "A bot waiting for your answer" },
  { id: "messages", label: "Messages and mentions" }
];
config.push = {
  kinds: PUSH_KINDS,
  serviceWorker: "/sw.js",
  android: { channels: PUSH_KINDS.map(({ id, label }) => ({ id, name: label, importance: id === "results" ? 3 : 4 })) }
};
config.surfaceDefinitions = {
  // Opening Mercbot (D-36): finds the home the person used last, or their first, and goes there.
  // Someone not signed in sees the front page there instead, so it's public.
  start: {
    id: "start",
    label: "Mercbot",
    pagesRoot: "",
    enabled: true,
    requiresAuth: false,
    requiresWorkspace: false,
    accessPolicyId: "public",
    origin: ""
  },
  home: {
    id: "home",
    label: "Home",
    pagesRoot: "w/[workspaceSlug]",
    enabled: true,
    requiresAuth: true,
    requiresWorkspace: true,
    accessPolicyId: "authenticated",
    origin: ""
  },
  auth: {
    id: "auth",
    label: "Sign in",
    pagesRoot: "auth",
    enabled: true,
    requiresAuth: false,
    requiresWorkspace: false,
    accessPolicyId: "public",
    origin: ""
  },
  // Bot templates: the public gallery and template pages at /templates, for anyone.
  templates: {
    id: "templates",
    label: "Bot templates",
    pagesRoot: "templates",
    enabled: true,
    requiresAuth: false,
    requiresWorkspace: false,
    accessPolicyId: "public",
    origin: ""
  },
  // The help centre: public pages at /help.
  help: {
    id: "help",
    label: "Help",
    pagesRoot: "help",
    enabled: true,
    requiresAuth: false,
    requiresWorkspace: false,
    accessPolicyId: "public",
    origin: ""
  },
  // A template's share page, at its short link /t/<code>.
  share: {
    id: "share",
    label: "Shared bot",
    pagesRoot: "t",
    enabled: true,
    requiresAuth: false,
    requiresWorkspace: false,
    accessPolicyId: "public",
    origin: ""
  },
  account: {
    id: "account",
    label: "Account",
    pagesRoot: "account",
    enabled: true,
    requiresAuth: true,
    requiresWorkspace: false,
    accessPolicyId: "authenticated",
    origin: ""
  }
};

const isPlainObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

/** `extension` merged into `target`: an object into the object under the same key, key by key; anything else replaces. */
export function merged(target, extension) {
  const result = { ...target };
  for (const [key, value] of Object.entries(extension)) {
    result[key] = isPlainObject(value) && isPlainObject(target[key]) ? merged(target[key], value) : value;
  }
  return result;
}

// What a copy built on Mercbot adds or changes (config/extensions.js), applied last.
Object.assign(config, merged(config, extensions));
