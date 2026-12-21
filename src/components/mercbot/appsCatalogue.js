// Connect apps' catalogue: how apps are grouped, searched, labelled and summed up.
// Pure, so the modal only holds state and the rules stay testable.

export const MAIN_CATEGORIES = ["Password Managers", "Productivity", "Communication", "Design", "Code"];
export const MORE_CATEGORIES = ["Data", "Sales", "Marketing", "Finance", "Research", "Support"];
const SECTION_LIMIT = 4;

// The glyph a tile with no mark of its maker's draws for its app's `icon` (MercbotPluginLogo.vue); any other name draws
// the generic $extension, so the catalogue's icon names are each one of these.
export const TILE_GLYPHS = {
  email: "$mail",
  calendar: "$calendarToday",
  folder: "$folder",
  chat: "$chat",
  notes: "$stickyNote2",
  code: "$dataObject",
  crm: "$handshake",
  finance: "$showChart",
  search: "$search",
  data: "$database",
  slides: "$coPresent",
  support: "$headphones",
  marketing: "$trendingUp",
  vault: "$encrypted",
  inbox: "$inbox",
  contacts: "$accountBox"
};

const inCategory = (plugins, name) => plugins.filter((plugin) => (plugin.categories || [plugin.category]).includes(name));

/** The catalogue's sections: one category, or the recommended apps then every category's first few. */
export function catalogueSections(plugins, category) {
  if (category !== "All") return [{ title: category, plugins: inCategory(plugins, category), viewAll: false }];
  return [
    // The owner's order (D-33): the catalogue arrives sorted by it, tier 1 first.
    { title: "Recommended for you", plugins: plugins.slice(0, 6), viewAll: false },
    ...[...MAIN_CATEGORIES, ...MORE_CATEGORIES].map((name) => ({
      title: name,
      plugins: inCategory(plugins, name).slice(0, SECTION_LIMIT),
      viewAll: inCategory(plugins, name).length > 0
    })).filter((section) => section.plugins.length)
  ];
}

/** How many apps a search shows; it says how many more matched. */
export const SEARCH_SHOWN = 8;

/** Search: every app whose name, description or skills match (the catalogue is the release's, held whole). */
export function searchApps(plugins, query) {
  const text = query.trim().toLowerCase();
  if (!text) return [];
  return plugins.filter((plugin) =>
    plugin.name.toLowerCase().includes(text) ||
    plugin.description.toLowerCase().includes(text) ||
    plugin.skills.some((entry) => entry.name.includes(text) || entry.description.toLowerCase().includes(text))
  );
}

/** The categories whose names match the search. */
export function searchCategories(query) {
  const text = query.trim().toLowerCase();
  return text ? [...MAIN_CATEGORIES, ...MORE_CATEGORIES].filter((name) => name.toLowerCase().includes(text)) : [];
}

// The owner's badges (D-33), and apps whose connection isn't built yet: listed, but not addable. The catalogue keeps
// each as its glyph (b, ✓, ★); everyone reads its word on the pill, and what it means on hover and as its name.
export const BADGES = { b: "Beta: built, not yet tested by hand", "✓": "Tested", "★": "Works well" };
export const BADGE_WORDS = { b: "Beta", "✓": "Tested", "★": "Works well" };
/** A catalogue row's badge: Tested or Works well, which tell apps apart; not the Beta most have (its page says it). */
export const rowBadge = (plugin) => (plugin.badge === "b" ? "" : BADGE_WORDS[plugin.badge] || "");

// Catalogue rows show the logo, the name and one pill: Add (which never signs in, D-110), or Ask for it for an app that's
// coming, which tells Mercbot's team the home wants it (then Asked for).
export const actionLabel = (plugin) => (plugin.soon ? (plugin.wanted ? "Asked for" : "Ask for it") : plugin.installed ? "Added" : "Add");

// Where an account's sign-in stands: the words and the button for each state.
// "more-access": connected, but the app now asks for more than it was given (D-42).
const NEEDS = { "needs-auth": "Sign in", started: "Reconnect", failed: "Try again", "more-access": "Sign in again" };
const WORST = ["failed", "started", "needs-auth", "more-access", "connected"];
// An account the bots can use: connected, even when it needs signing in again for more access.
export const working = (account) => account.status === "connected" || account.status === "more-access";
export const worstState = (plugin) => WORST.find((state) => plugin.accounts.some((account) => account.status === state)) || "needs-auth";

// The installed overview shows six apps, then "Show all N apps".
export const OVERVIEW_LIMIT = 6;
const counted = (count, word) => (count ? [`${count} ${word}${count === 1 ? "" : "s"}`] : []);
/** An added app's row in Your apps: its accounts and skills counted, else what the app does. */
export const parts = (plugin) => [...counted(plugin.accounts?.length || 0, "account"), ...counted(plugin.skills?.length || 0, "skill")].join(", ") ||
  plugin.description || "";

/** How many of an app's tools the bot may use. */
export const enabledCount = (plugin) => plugin.actions.filter((action) => action.enabled).length;

/**
 * Whether people connect the app: by signing in through Google, Microsoft or GitHub, or the app's own connection point
 * (D-34), or with API credentials an owner or admin enters (D-93).
 */
export const signsIn = (plugin) => Boolean(plugin.oauth || plugin.mcp || plugin.credentials);

/** The Information table's availability follows the accounts once sign-in exists for the app. */
export function availability(plugin) {
  if (!signsIn(plugin)) return plugin.info.availability;
  const connected = plugin.accounts.filter(working).length;
  if (connected) return connected > 1 ? `Connected (${connected} accounts)` : "Connected";
  if (plugin.credentials) return plugin.accounts.length ? `Added; needs ${plugin.credentials.what ? `your ${plugin.credentials.what}` : "its API credentials"}` : "Not added yet";
  return plugin.installed ? "Added; needs sign-in" : "Not added yet";
}

// How an account row reads: "label · address", just the address, or the label before sign-in.
export const accountTitle = (account) => [account.name, account.label].filter(Boolean).join(" · ") || "Not signed in yet";

const PROVIDER_NAMES = { google: "Google", microsoft: "Microsoft", github: "GitHub" };

/** Whose sign-in an app's accounts use: Google's, Microsoft's, GitHub's, or the app's own (D-34); none for API credentials. */
export const signInName = (plugin) => (plugin.credentials ? "" : PROVIDER_NAMES[plugin.oauth?.provider] || plugin.name);

// The apps whose accounts are mailboxes, which bots read and send from.
const MAILBOXES = new Set(["gmail", "outlook", "email"]);

/**
 * Who uses an app's accounts, in words (D-111): everyone in the home and their bots, from the account's address, or
 * before it's signed in "the account you connect".
 * @param {{ id: string }} plugin
 * @param {string} homeName
 * @param {string} [address]
 */
export function sharedWith(plugin, homeName, address = "") {
  const what = address || "the account you connect";
  // A person's own app (D-288) acts as the person who adds it.
  if (plugin.personal) return `Only you, and your bots, ${address ? "use" : "will use"} ${what}: it acts as you.`;
  return `Everyone in ${homeName}, and their bots, can ${MAILBOXES.has(plugin.id) ? "read and send from" : "use"} ${what}.`;
}

// The apps whose account is a whole drive (Google Drive's `drive` scope, OneDrive's Files.ReadWrite): the bots reach every
// file in it, not just the folder Mercbot keeps a home's files in (Settings → File storage, Google Drive's alone).
const DRIVES = {
  "google-drive": { reach: "this Drive, not just Mercbot's folder", drive: "Drive" },
  onedrive: { reach: "this OneDrive", drive: "OneDrive" }
};

/**
 * What connecting an account says before it starts (D-111): who will use it, and, for an account that is the home's,
 * that a private account belongs in a home of the person's own, since inviting someone to a home shares everything in it.
 * A drive says they can find, read and change files anywhere in it, and that a private drive belongs there.
 * @param {{ id: string, personal?: boolean }} plugin
 * @param {string} homeName
 */
export function connectingWords(plugin, homeName) {
  if (plugin.personal) return sharedWith(plugin, homeName);
  const whole = DRIVES[plugin.id];
  if (whole) {
    return `Everyone in ${homeName}, and their bots, can find, read and change files anywhere in ${whole.reach}. Keep a private ${whole.drive} in a home of your own.`;
  }
  return `${sharedWith(plugin, homeName)} Keep a private account in a home of your own.`;
}

/**
 * One account's line in Connect apps (D-110, D-111): that everyone in the home and their bots use it, who added it,
 * and what the person looking at it may do (the server's `canChange`: the person who added it, and the home's owners
 * and admins). Every line has the same bin, the first one included. The person who connected it alone has its "Only I
 * can send or change things with this account" switch (`ownSwitch`, D-319); everyone else reads `onlyNote` while it's on.
 * @param {{ addedBy?: string, addedByYou?: boolean, canChange?: boolean, status: string, label?: string | null,
 *   onlyConnectorWrites?: boolean }} account
 * @param {{ id: string, credentials?: object }} plugin
 * @param {{ homeName: string }} where
 */
export function accountLine(account, plugin, { homeName }) {
  const canChange = Boolean(account.canChange);
  // The home's key (D-290): it acts as each person whose turn it is, for everyone without a key of their own, and the
  // home's owners and admins (who alone may change it) enter it again.
  const homeKey = account.keyKind === "home";
  // A person's own app (D-288): only they and their bots use its account, and only they enter its key; the home's owners
  // and admins may still remove it.
  const someoneElses = Boolean(plugin.personal) && !account.addedByYou && !homeKey;
  const whose = account.addedBy || "the person who added it";
  // "Only I can send or change things with this account" (D-319) is for an account the home shares as it is: a person's
  // own app and an account acting as each person (the home's key, the home's API credentials) never offer it.
  const sharedAsIs = !plugin.personal && !homeKey && !plugin.credentials?.home;
  const who = homeKey
    ? `Everyone in ${homeName}, and their bots, use the home's key: it acts as each person, by their sign-in address, unless they add their own key.`
    : someoneElses ? `Only ${whose}, and their bots, use it: it acts as them.` : sharedWith(plugin, homeName, account.label || "");
  return {
    who,
    addedBy: account.addedByYou ? "you" : account.addedBy || "",
    canChange,
    canRemove: canChange,
    // The switch is the person's who connected it alone, whoever else may change the account.
    ownSwitch: sharedAsIs && Boolean(account.addedByYou),
    // Everyone else reads, while it's on, who alone sends or changes things with it.
    onlyNote: sharedAsIs && !account.addedByYou && account.onlyConnectorWrites ? `Only ${whose} can send or change things with it.` : "",
    // Whether the person looking enters its key again (Change credentials).
    entersKey: canChange && !someoneElses,
    removeQuestion: homeKey
      ? `Remove the home's key? The bots of everyone without their own key stop using ${plugin.name}.`
      : plugin.personal
      ? someoneElses ? `Remove ${whose}'s account? Their bots stop using it.` : "Remove it? Your bots stop using it."
      : `Remove it for everyone in ${homeName}? Their bots stop using it.`,
    status: account.status === "connected" ? "Connected" : account.status === "more-access" ? "Needs more access" : plugin.credentials ? "Not connected" : "Needs sign-in",
    // Signing in again keeps to the address the line already has (D-110).
    signIn: someoneElses || (working(account) && account.status !== "more-access")
      ? ""
      : plugin.credentials?.button || (account.status === "needs-auth" && account.label ? "Sign in again" : NEEDS[account.status] || "Sign in")
  };
}

/**
 * The choices of a credentials field that has them, as the person may pick them: a choice for the home's owners and
 * admins only (`managers`, the home's key of D-290) is left out for anyone else.
 * @param {{ choices?: Array<{ value: string, label: string, managers?: boolean }> }} field
 * @param {boolean} managesHome
 */
export const keyChoices = (field, managesHome) => (field.choices || []).filter((choice) => managesHome || !choice.managers);

/**
 * What removing an app from the home takes with it (D-111), asked before it goes.
 * @param {{ name: string, accounts: Array<object> }} plugin
 * @param {string} homeName
 */
export function removeAppQuestion(plugin, homeName) {
  const count = plugin.accounts.length;
  const going = count ? `, with its ${count === 1 ? "account" : `${count} accounts`}` : "";
  return `Remove ${plugin.name} from ${homeName}${going}? Everyone's bots stop using it.`;
}

/** Whether an app's credentials are links alone (a calendar feed's): its form saves with "Save link", its account changes with "Change link". */
export function linksOnly(plugin) {
  const fields = plugin?.credentials?.fields || [];
  return fields.length > 0 && fields.every((field) => field.kind === "link");
}

/**
 * What saving an app's API credentials says (D-93): the account's label, who in the home it found by email address, and
 * how many past those it looked up it didn't check (`more`: Sedna's people past its first 50, a number; false for a kind
 * that matches nobody), so the ones it looked up never read as the whole home.
 * @param {{ app: string, label: string, matched: Array<object>, unmatched: Array<object>, more?: number | boolean }} credentials
 */
export function credentialsSavedWords({ app, label, matched, unmatched, more }) {
  const missing = unmatched.length ? ` ${unmatched.length} not found by email: they pick themselves on this page.` : "";
  const unchecked = Number(more) > 0 ? ` ${Number(more)} more ${Number(more) === 1 ? "wasn't" : "weren't"} checked yet: each is found by email address when they open this page.` : "";
  return `${app} is connected as ${label}. ${matched.length} ${matched.length === 1 ? "person" : "people"} found by email address.${missing}${unchecked}`;
}

/**
 * What the Add account step says will happen, and its button (D-110): on a computer the app's sign-in opens in a window
 * of its own, which closes once it's done; on a phone it takes this tab and comes back. API credentials are typed here.
 * @param {{ credentials?: object, oauth?: { provider: string }, name: string }} plugin
 * @param {boolean} inThisTab
 */
export function addAccountStep(plugin, inThisTab) {
  const by = signInName(plugin);
  if (!by) return { note: plugin.credentials?.what ? `You enter your ${plugin.credentials.what} next.` : `You enter ${plugin.name}'s API credentials next.`, submit: "Add" };
  return {
    note: inThisTab ? `${by}'s sign-in opens here, then brings you back.` : `A ${by} window opens so you can pick the account.`,
    submit: `Sign in with ${by}`
  };
}
