import { fileKind } from "./filesApi.js";
import extensions from "./extensions.js";
import { chatTitle, memberNames, joinNames } from "./chatView.js";
import { itemIcon } from "./useBotLibrary.js";

// What Settings: General is found by, with the buttons a copy built on Mercbot adds there (extensions.js).
const GENERAL_KEYWORDS = ["theme appearance accent language spell microphone timezone time zone account home name", ...extensions.generalActions.map((action) => action.title.toLowerCase())].join(" ");
// What a section is also found by, beside its title.
const SECTION_KEYWORDS = Object.freeze({
  "recurring-tasks": "routines watches jobs schedules automations scheduled costs",
  usage: "costs money spending budget usage limit",
  vault: "passwords logins cards addresses contact",
  permissions: "rules approvals ask allow auto-review",
  files: "storage drive nextcloud webdav where files are kept"
});

/**
 * The search palette's commands: Add bots, New room, the help centre, shortcuts, Your account, each settings section, Connect apps,
 * Skills, each of the person's homes (one opens it) and the three themes, the current one checked.
 * @param {{
 *   settingsSections: Array<{ value: string, title: string }>,
 *   theme: string,
 *   homes?: Array<{ slug: string, name: string }>
 * }} state
 */
export function paletteCommands({ settingsSections, theme: currentTheme, homes = [] }) {
  return [
    // Add bots (D-109), which was New bot: found by either.
    { id: "newBot", title: "Add bots", icon: "$editSquare", keywords: "new bot set" },
    { id: "newChat", title: "New room", icon: "$chat", keywords: "new chat start public private" },
    // BotApp Center, and its Create an app (D-235), everyone's as they are there: found by "apps" (normal-mode cleanup).
    { id: "botAppCenter", title: "BotApp Center", icon: "$gridView", keywords: "apps botapps my botapps get botapps ready-made apps" },
    { id: "createApp", title: "Create an app", icon: "$add", keywords: "apps make app new app build app builder" },
    { id: "help", title: "Help centre", category: "Help", icon: "$help", keywords: "help support how to questions guide manual" },
    { id: "shortcuts", title: "Keyboard shortcuts", category: "Help", icon: "$keyboard" },
    // Your account, the person's own page: found by what's on it, notifications above all, which were Settings'.
    { id: "account", title: "Your account", icon: "$accountCircle", keywords: "profile name picture homes notifications alerts push quiet hours devices phone reminders" },
    ...settingsSections.map((section) => ({
      id: `settings:${section.value}`,
      title: `Settings: ${section.title}`,
      category: "Settings",
      icon: "$settings",
      keywords: section.value === "general" ? GENERAL_KEYWORDS : SECTION_KEYWORDS[section.value] || ""
    })),
    // Connect accounts, once Connect apps: found by its old name and by what it holds.
    { id: "connectApps", title: "Connect accounts", category: "Search accounts and skills", icon: "$extension", keywords: "apps connect apps integrations services" },
    { id: "skills", title: "Skills", category: "Your private skills", icon: "$menuBook" },
    ...homes.map((home) => ({ id: `home:${home.slug}`, title: `Home: ${home.name}`, category: "Your homes", icon: "$home", keywords: "home homes switch" })),
    ...["system", "light", "dark"].map((theme) => ({
      id: `theme:${theme}`,
      title: `Theme: ${theme[0].toUpperCase()}${theme.slice(1)}`,
      category: "Settings · Appearance",
      icon: "$contrast",
      checked: currentTheme === theme
    }))
  ];
}

// How well a name matches what was typed, lower first; null for no match. A name that starts with it (0), then one with
// a word that does (by where), then one that has it inside (by where), then, for three letters or more, the letters in
// order close together from a word's start, as a quick abbreviation ("mnn" in "Morning news"): never letters scattered
// across a name ("Ana" in "mAiN bot And builder"). Every match ranks below 100, where keywords and second lines start.
const WORD_START = /[\s\p{P}]/u;
function score(text, needle) {
  const haystack = String(text || "").toLowerCase();
  if (!needle) return 0;
  const at = haystack.indexOf(needle);
  if (at === 0) return 0;
  if (at > 0) {
    let word = at;
    while (word !== -1 && !WORD_START.test(haystack[word - 1])) word = haystack.indexOf(needle, word + 1);
    return word > 0 ? 1 + Math.min(word, 39) : 40 + Math.min(at, 39);
  }
  if (needle.length < 3) return null;
  return close(haystack, needle);
}

// The letters in order from the start of a word, within twice their own length, the earliest first: 80 and up, or null.
function close(haystack, needle) {
  for (let start = haystack.indexOf(needle[0]); start !== -1; start = haystack.indexOf(needle[0], start + 1)) {
    if (start > 0 && !WORD_START.test(haystack[start - 1])) continue;
    let from = start + 1;
    for (const char of needle.slice(1)) {
      from = haystack.indexOf(char, from);
      if (from === -1) return null;
      from += 1;
    }
    if (from - start <= needle.length * 2) return 80 + Math.min(start, 19);
  }
  return null;
}

function best(...scores) {
  const found = scores.filter((value) => value !== null);
  return found.length ? Math.min(...found) : null;
}

const byScore = (entries) => entries
  .filter((entry) => entry.score !== null)
  .sort((a, b) => a.score - b.score || a.title.localeCompare(b.title));

function chatRow(chat, me, tag = "") {
  const title = chatTitle(chat, me);
  const names = memberNames(chat, me).filter((name) => name !== "you");
  return {
    key: `chat-${chat.id}`,
    kind: "chat",
    chat,
    title,
    secondary: chat.title && names.length ? joinNames(names) : "",
    tag: tag || (chat.archivedAt ? "archived" : chat.hidden ? "hidden" : ""),
    unread: chat.unread && !chat.archivedAt
  };
}

// The home's people and bots (D3), as People and Bots have them: a bot opens the person's direct chat with it, a person their card.
const botRow = (bot) => ({ key: `bot-${bot.id}`, kind: "bot", bot, title: bot.name, secondary: "Bot" });
const personRow = (person) => ({ key: `person-${person.id}`, kind: "person", person, title: person.name, secondary: person.roleLabel || "Person" });

// Before typing: unread first, then pinned in tile order (the everyone chat first), then by latest activity. Hidden
// and archived chats aren't listed until you search.
function emptyOrder(chats) {
  const rank = (chat) => (chat.unread ? 0 : chat.pinned ? 1 : 2);
  const pin = (chat) => (chat.everyone ? -1 : chat.pinPosition ?? 0);
  return chats.filter((chat) => !chat.hidden && !chat.archivedAt).sort((a, b) => rank(a) - rank(b) ||
    (rank(a) === 1 ? pin(a) - pin(b) : new Date(b.lastActivityAt) - new Date(a.lastActivityAt)));
}

// A message cut so the match is visible, with "…" where it was cut.
function snippet(text, needle) {
  const plain = String(text || "").replace(/\s+/gu, " ").trim();
  const at = plain.toLowerCase().indexOf(needle);
  return { title: at > 24 ? `…${plain.slice(at - 18)}` : plain };
}

// Midnight of a date's day, where the person is.
const dayOf = (date) => new Date(date.getFullYear(), date.getMonth(), date.getDate());

// Minutes and hours within a day; past that, days by the calendar, so "yesterday" is the day before today.
function ago(iso) {
  const now = new Date();
  const sent = new Date(iso);
  const minutes = Math.round((now - sent) / 60000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  if (minutes < 1440) return `${Math.round(minutes / 60)} h ago`;
  const days = Math.max(1, Math.round((dayOf(now) - dayOf(sent)) / 86400000));
  return days === 1 ? "yesterday" : `${days} days ago`;
}

// Where a found message is, and when: "In Kitchen · 2 h ago".
const whereAndWhen = (message) => `In ${message.chatName || "a chat"} · ${ago(message.createdAt)}`;

/**
 * The palette's rows. Before typing: the person's chats, then commands. While typing: chats, the home's bots and people,
 * the home's own apps (BotApps, D-207), the apps it connects, hidden and archived chats and the public rooms the person
 * isn't in, commands, routines, made files and messages, each by how well its name matches (`score`): starting with what
 * was typed first.
 * @param {{
 *   needle: string,
 *   me: string,
 *   chats: Array<import("../../types.js").Chat>,
 *   publicRooms?: Array<import("../../types.js").Chat>,
 *   bots: Array<Record<string, any>>,
 *   people: Array<{ id: string, name: string, roleLabel: string }>,
 *   commands: ReturnType<typeof paletteCommands>,
 *   apps: Array<import("../../types.js").Plugin>,
 *   botApps?: Array<{ id: string, slug: string, name: string }>,
 *   routines: Array<Record<string, any>>,
 *   files: Array<Record<string, any>>,
 *   messages: Array<Record<string, any>>
 * }} state `needle` is the typed text, trimmed and lower case.
 */
export function paletteEntries({ needle, me, chats: allChats, publicRooms = [], bots: allBots, people, commands: allCommands, apps, botApps = [], routines, files, messages }) {
  const commands = allCommands.map((command) => ({ key: command.id, kind: "command", ...command }));
  if (!needle) return [...emptyOrder(allChats).map((chat) => chatRow(chat, me)), ...commands];
  // A chat by its name or who's in it; a public room the person isn't in tagged so (D-125: opening it joins it).
  const matched = byScore([...allChats.map((chat) => [chat, ""]), ...publicRooms.map((room) => [room, "not in it"])].map(([chat, tag]) => {
    const row = chatRow(chat, me, tag);
    const inNames = score(row.secondary, needle);
    return { ...row, score: best(score(row.title, needle), inNames === null ? null : 100 + inNames) };
  }));
  const chats = matched.filter((entry) => !entry.tag);
  const tucked = matched.filter((entry) => entry.tag);
  // A bot's template tag is searched too (D-98); its contiguous match counts from where it starts.
  const botRows = byScore(allBots.map((bot) => {
    const tag = bot.template?.tag || "";
    return { ...botRow(bot), score: best(score(bot.name, needle), tag.includes(needle) ? tag.indexOf(needle) + 100 : null) };
  }));
  const personRows = byScore(people.filter((person) => String(person.id) !== String(me))
    .map((person) => ({ ...personRow(person), score: score(person.name, needle) })));
  // A view is an apps row too (D-55), found once, as a view that opens in its viewer (D-237), never as a BotApp.
  const botAppRows = byScore(botApps.filter((app) => app.kind !== "view").map((app) => ({ key: `botapp-${app.id}`, kind: "botApp", app, title: app.name, secondary: "BotApp", score: score(app.name, needle) })));
  const appRows = byScore(apps.map((plugin) => ({
    key: `app-${plugin.id}`,
    kind: "app",
    plugin,
    title: plugin.name,
    secondary: plugin.description,
    score: best(score(plugin.name, needle), String(plugin.description || "").toLowerCase().includes(needle) ? 100 + String(plugin.description).toLowerCase().indexOf(needle) : null)
  })));
  const commandRows = byScore(commands.map((command) => ({
    ...command,
    secondary: command.category,
    score: best(score(command.title, needle), command.keywords?.includes(needle) ? 100 : null)
  })));
  const routineRows = byScore(routines.map((routine) => ({
    key: `routine-${routine.id}`,
    kind: "routine",
    routine,
    title: routine.name,
    secondary: [routine.schedule, routine.botName, routine.chatName].filter(Boolean).join(" · "),
    score: score(routine.name, needle)
  })));
  const fileRows = files.map((file) => ({
    key: `file-${file.chatId ?? "home"}-${file.botId ?? "home"}-${file.path}`,
    kind: "file",
    file,
    title: file.name,
    secondary: file.kind === "view" ? "View" : `${{ page: "Page", chart: "Chart", picture: "Picture" }[file.kind] || fileKind(file.name).label} · ${file.botName}`,
    icon: itemIcon(file)
  }));
  const messageRows = messages.map((message) => ({ key: `message-${message.id}`, kind: "message", message, ...snippet(message.text, needle), secondary: whereAndWhen(message) }));
  return [...chats, ...botRows, ...personRows, ...botAppRows, ...appRows, ...tucked, ...commandRows, ...routineRows, ...fileRows, ...messageRows];
}
