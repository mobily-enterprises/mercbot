import extensions from "./extensions.js";
import WEBSITE_PARTS from "./websiteParts.js";

// The Settings sections, in order: the home's, never the person's own. What is the person's, the same in every home
// (their profile, their homes, their notifications, D-133), is on Your account (src/placement.js, D-306), which General
// leads to.
// A section with its own `component` (Website, D-84) is shown by it, so leaving that part out leaves its section out.
// One `forManagers` is listed to the home's owners and admins alone: a member can change nothing in it and has nothing of
// their own there (normal-mode cleanup). It is visibility only: the routes behind it refuse what they refused before.
// Computer (resetting the computers of chats only they are in), Permissions (their own approval rules) and Mercbot
// account (whoever runs the copy links it, whoever linked it unlinks it) are a member's too.
export const SETTINGS_SECTIONS = [
  { value: "general", title: "General", icon: "$settings" },
  { value: "computer", title: "Computer", icon: "$desktopWindows" },
  { value: "permissions", title: "Permissions", icon: "$verifiedUser" },
  { value: "files", title: "File storage", icon: "$folder", forManagers: true },
  ...WEBSITE_PARTS.settingsSections,
  // The home's own templates (D-98): everyone sees them; owners and admins edit and delete them.
  { value: "templates", title: "Templates", icon: "$article" },
  // The home's main bot and Builder (D-119): owners and admins choose them; each bot's card links here.
  { value: "main-bot", title: "Main bot and Builder", icon: "$star", forManagers: true },
  // The home's common knowledge (D-113, D-119): every bot reads it; each bot's card links here.
  { value: "common-knowledge", title: "Bots' common knowledge", icon: "$menuBook" },
  // Every routine, watch and app job in the home, with what each costs (D-132); each bot's card links here.
  { value: "recurring-tasks", title: "Recurring tasks", icon: "$clockLoaderHalf" },
  { value: "vault", title: "Vault", icon: "$encrypted" },
  { value: "usage", title: "Spending", icon: "$speed" },
  { value: "link", title: "Mercbot account", icon: "$link" },
  { value: "about", title: "About", icon: "$info" }
];

// Each of Mercbot's own sections' heading on the help's Settings and notifications page (help/settings.md), where its
// questions are answered; a section a copy adds opens the page itself.
const HELP_HEADINGS = Object.freeze({
  general: "general",
  computer: "computer",
  permissions: "permissions",
  files: "file-storage",
  website: "website",
  templates: "templates",
  "main-bot": "main-bot-and-builder",
  "common-knowledge": "bots-common-knowledge",
  "recurring-tasks": "recurring-tasks",
  vault: "vault",
  usage: "spending",
  link: "mercbot-account",
  about: "about"
});

/** A Settings section's help, as the help centre's page and heading: "settings#vault". */
export const helpFor = (value) => (HELP_HEADINGS[value] ? `settings#${HELP_HEADINGS[value]}` : "settings");

/**
 * The sections Settings lists: Mercbot's own, each in its place or, when an added one (extensions.js) has its `value`
 * and is for everyone or its `visible` answered yes, that one in its place; then the other added ones that are for
 * everyone or whose `visible` answered yes, each right after the section its `after` names, else at the end.
 * Mercbot's own sections `forManagers` are left out when the person doesn't manage the home; an added section in one's
 * place keeps its own `visible`.
 * @param {ReadonlyArray<{ value: string, after?: string, visible?: () => Promise<boolean> }>} added
 * @param {ReadonlySet<string>} shown the added sections whose `visible` answered yes
 * @param {boolean} [manages] whether the person is an owner or admin of the home
 */
export function listedSections(added, shown, manages = false) {
  const listed = [...SETTINGS_SECTIONS];
  for (const entry of added) {
    if (entry.visible && !shown.has(entry.value)) continue;
    const own = listed.findIndex((section) => section.value === entry.value);
    if (own >= 0) {
      listed[own] = entry;
      continue;
    }
    const before = listed.findIndex((section) => section.value === entry.after);
    listed.splice(before < 0 ? listed.length : before + 1, 0, entry);
  }
  return manages ? listed : listed.filter((section) => !section.forManagers);
}

/**
 * The sections listed with no copy's check asked, as to an owner or admin: the ones a link (?settings=) opens without
 * asking. Despite the name, those `forManagers` among them are for the home's owners and admins alone
 * (useShellDialogs.js refuses them to a member).
 */
export const EVERYONE_SECTIONS = listedSections(extensions.settingsSections, new Set(), true);
