import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createTool } from "@jskit-ai/agent/server";
import { listInWords } from "@local/account/list-in-words";
import { managesHome } from "@local/account/manages-home";
import { COUNTRIES, isCountry } from "@local/account/shared/countries";
import { HOME_TONE as FOLLOW_HOME, TONES, TONE_LABELS } from "@local/homes/tones";
import { z } from "zod";
import { ROOM_CHANGES } from "./roomTools.js";
import { HIRE_MOST } from "./hireTools.js";

// Mercbot as the person's assistant in the app itself (amazing mode), in every turn of their own:
// help_search answers from Mercbot's help pages, with the page's link; manage makes the changes the person asks of the
// app: their rooms, the rooms' bots and people and the bot's files (roomTools.js), their own light settings (theme,
// accent, the bots' reply language, time zone) and their country, straight away, as Settings → General does, and, for the home's owners
// alone, its tone at any time, as Settings does (outside the welcome chat, whose own set_home_tone does it,
// gettingToKnow.js). A chat inside an app offers both, as the person's own turn does (D-274); work another bot asked
// for offers manage and refuses it (PERSONS_OWN_TOOLS); a routine's run and an app's task offer neither (botTools.js).
//
// The four preferences are kept where Settings keeps them: on the person's device (shellPreferences.js), the theme and
// time zone saved to their account from there too. So a change is a line in the chat carrying the new values
// (`body.preferences`), which the person's page applies as Settings would, keeping what it had for the line's Undo; the
// tool tells the model what the device said it had (the turn's language and time zone), so it can put them back by
// calling it again. The person's country is kept on the server (personCountries.js), so a change of it is saved there
// first, as the person, and its line carries it too, for the page's Undo (preferencesFromLine.js).

const APP_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
/** Mercbot's help pages (the help centre's, at /help/<slug>), with the groups a copy built on Mercbot adds. */
export const HELP_ROOT = path.join(APP_ROOT, "help");

/** The most help pages an answer names. */
const MOST_MATCHES = 3;
/** An excerpt's most characters, around where the page first answers. */
const EXCERPT_LENGTH = 220;
/** A page's own words found more often than this add nothing more to its score (as the help centre's search). */
const MOST_COUNTED = 5;
// Words a question has that say nothing about what it's after.
const QUIET_WORDS = new Set([
  "a", "an", "and", "are", "can", "could", "do", "does", "for", "from", "get", "how", "i", "in", "into", "is", "it", "its",
  "me", "my", "of", "on", "or", "please", "should", "the", "there", "this", "to", "what", "when", "where", "which", "who",
  "why", "will", "with", "would", "you", "your"
]);

/**
 * The help centre's pages, in its order: Mercbot's groups (index.json), then a copy's (extensions.json), each page
 * listed once and only when its file is there.
 * @param {{ index: { groups: Array<{ pages: Array<{ slug: string, title: string }> }> },
 *   added: { groups: Array<{ pages: Array<{ slug: string, title: string }> }> }, read: (slug: string) => Promise<string | null> }} sources
 */
export async function helpPagesFrom({ index, added, read }) {
  const listed = [...index.groups, ...(added?.groups || [])].flatMap((group) => group.pages);
  const unique = listed.filter((page, at) => listed.findIndex((other) => other.slug === page.slug) === at);
  const pages = await Promise.all(unique.map(async (page) => ({ slug: page.slug, title: page.title, text: await read(page.slug) })));
  return pages.filter((page) => typeof page.text === "string");
}

/** Mercbot's help pages, read from `root` (HELP_ROOT): about half a megabyte, read when a turn first searches them. */
export async function readHelpPages(root = HELP_ROOT) {
  const json = async (name) => JSON.parse(await readFile(path.join(root, name), "utf8"));
  const [index, added] = await Promise.all([json("index.json"), json("extensions.json").catch(() => ({ groups: [] }))]);
  return helpPagesFrom({ index, added, read: (slug) => readFile(path.join(root, `${slug}.md`), "utf8").catch(() => null) });
}

/** How many times `word` is in `text`, counting at most MOST_COUNTED. */
function timesIn(text, word) {
  let times = 0;
  for (let at = text.indexOf(word); at !== -1 && times < MOST_COUNTED; at = text.indexOf(word, at + word.length)) times += 1;
  return times;
}

/** A question's telling words, lower-case: "How do recurring tasks work?" is recurring, tasks, work. */
export function questionWords(question) {
  const words = String(question ?? "").toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((word) => word && !QUIET_WORDS.has(word));
  return [...new Set(words)];
}

/** A page's text from `at` to its next heading, without Markdown's marks, on one line, cut to EXCERPT_LENGTH. */
function excerptAt(text, at) {
  const start = Math.max(0, text.lastIndexOf("\n", Math.max(0, at - 1)) + 1);
  const lines = text.slice(start).split("\n");
  const first = lines.findIndex((line) => line.trim() && !/^#+ /u.test(line));
  const end = lines.findIndex((line, index) => index > first && /^#+ /u.test(line));
  const plain = lines.slice(Math.max(0, first), end === -1 ? undefined : end).join(" ")
    .replace(/[#*`[\]]|\(\/[^)]*\)/gu, "").replace(/\s+/gu, " ").trim();
  return plain.length > EXCERPT_LENGTH ? `${plain.slice(0, EXCERPT_LENGTH).replace(/\s+\S*$/u, "")}…` : plain;
}

/**
 * The help pages that best answer `question`, best first (at most MOST_MATCHES): as the help centre scores them (a word
 * counts 10 in a page's title, 3 for each heading with it and 1 for each time in its text, up to 5), a page scoring for
 * more of the question's words first. Each with its title, an excerpt from where it first answers and its link in the app.
 * @param {string} question
 * @param {Array<{ slug: string, title: string, text: string }>} pages
 */
export function searchHelpPages(question, pages) {
  const words = questionWords(question);
  if (!words.length) return [];
  return pages.map((page) => {
    const text = page.text.toLowerCase();
    const title = page.title.toLowerCase();
    const headings = text.split("\n").filter((line) => /^#+ /u.test(line));
    const found = words.filter((word) => text.includes(word) || title.includes(word));
    if (!found.length) return null;
    const score = found.reduce((sum, word) => sum
      + (title.includes(word) ? 10 : 0)
      + headings.filter((heading) => heading.includes(word)).length * 3
      + timesIn(text, word), 0);
    // The answer starts under the first section heading naming one of the words (not the page's title), else where the
    // first is in the text.
    const heading = headings.find((line) => !line.startsWith("# ") && found.some((word) => line.includes(word)));
    const at = heading ? text.indexOf(heading) + heading.length + 1 : text.indexOf(found.find((word) => text.includes(word)) ?? "");
    return { found: found.length, score, title: page.title, excerpt: excerptAt(page.text, Math.max(0, at)), link: `/help/${page.slug}` };
  }).filter(Boolean)
    .sort((a, b) => b.found - a.found || b.score - a.score)
    .slice(0, MOST_MATCHES)
    .map(({ title, excerpt, link }) => ({ title, excerpt, link }));
}

/** The themes, accents and languages Settings → General offers, in words. */
const THEMES = Object.freeze({ system: "follow the system", light: "light", dark: "dark" });
const ACCENTS = Object.freeze({ bot: "the bot's colour", black: "black" });
const LANGUAGE_TAGS = Object.freeze(["ar", "zh-CN", "zh-TW", "cs", "da", "nl", "en", "fi", "fr", "de", "el", "he", "hi", "hu", "id", "it",
  "ja", "ko", "ms", "nb", "pl", "pt-BR", "pt-PT", "ro", "ru", "es", "sv", "th", "tr", "uk", "vi"]);
const english = new Intl.DisplayNames(["en"], { type: "language" });

/** A language as Settings offers it, from its tag or its English name ("it", "Italian"); "system" follows the device. */
function languageOf(value) {
  const wanted = String(value).trim().toLowerCase();
  if (wanted === "system") return "system";
  return LANGUAGE_TAGS.find((tag) => tag.toLowerCase() === wanted || english.of(tag).toLowerCase() === wanted) ?? null;
}

/** A time zone by its region/city name, as Settings lists them ("auto" follows the device), canonical. */
function timeZoneOf(value) {
  const wanted = String(value).trim();
  if (wanted.toLowerCase() === "auto") return "auto";
  if (wanted.toUpperCase() === "UTC") return "UTC";
  if (!wanted.includes("/")) return null;
  try {
    return new Intl.DateTimeFormat("en", { timeZone: wanted }).resolvedOptions().timeZone;
  } catch {
    return null;
  }
}

const englishRegion = new Intl.DisplayNames(["en"], { type: "region" });

/** A country by its two-letter code or its English name ("it", "Italy"), as its code; null for neither. */
function countryOf(value) {
  const wanted = String(value).trim();
  if (isCountry(wanted.toUpperCase())) return wanted.toUpperCase();
  return Object.keys(COUNTRIES).find((code) => englishRegion.of(code).toLowerCase() === wanted.toLowerCase()) ?? null;
}

/** Each change in words: "the theme to dark". */
const SAID = Object.freeze({
  country: (value) => `your country to ${englishRegion.of(value)}`,
  theme: (value) => `the theme to ${THEMES[value]}`,
  accent: (value) => `the accent to ${ACCENTS[value]}`,
  language: (value) => (value === "system" ? "the bots' reply language to follow your device" : `the bots' reply language to ${english.of(value)}`),
  timeZone: (value) => (value === "auto" ? "the time zone to follow your device" : `the time zone to ${value}`)
});

/**
 * The person's preferences a call asks for, checked as Settings offers them: `{ changes }`, each value as Settings
 * stores it, or `{ error }` in words naming what's offered.
 * @param {{ theme?: string, accent?: string, language?: string, timeZone?: string, country?: string }} input
 */
export function preferenceChanges(input) {
  const changes = {};
  if (input.theme != null) {
    if (!Object.hasOwn(THEMES, input.theme)) return { error: "A theme is system, light or dark." };
    changes.theme = input.theme;
  }
  if (input.accent != null) {
    if (!Object.hasOwn(ACCENTS, input.accent)) return { error: "An accent is bot (the open bot's colour) or black." };
    changes.accent = input.accent;
  }
  if (input.language != null) {
    const language = languageOf(input.language);
    if (!language) return { error: `Settings offers these reply languages: ${LANGUAGE_TAGS.map((tag) => english.of(tag)).join(", ")}, or system.` };
    changes.language = language;
  }
  if (input.timeZone != null) {
    const zone = timeZoneOf(input.timeZone);
    if (!zone) return { error: `"${input.timeZone}" isn't a time zone: give its region/city name, such as Australia/Perth, or auto.` };
    changes.timeZone = zone;
  }
  if (input.country != null) {
    const country = countryOf(input.country);
    if (!country) return { error: `"${input.country}" isn't a country: give its name in English or its two-letter code, such as Italy or IT.` };
    changes.country = country;
  }
  if (!Object.keys(changes).length) return { error: "Say which preference to change: theme, accent, language, timeZone or country." };
  return { changes };
}

const HELP_INPUT = z.object({ question: z.string().trim().min(1).max(300).describe("What the person wants to know, in their words") });

// manage: one tool for every change the person asks of the app itself (D-42's grouped tools: a tool per change would pass
// the model's 128), its `action` picking one, with only that action's fields read. Each action is checked on its own
// (MANAGE_NEEDS) and runs exactly as it would as a tool of its own: the room, member and file actions through Classic's
// own functions, as the person (roomTools.js buildRoomChanges), preferences and the home's tone here, going somewhere and
// opening a card (placeTools.js), and hiring and changing bots (hireTools.js).
const PREFERENCES = "set_preferences";
const HOME_TONE = "set_home_tone";
const PLACES = Object.freeze(["go_to", "show_card"]);
const BOT_CHANGES = Object.freeze(["propose_bots", "rename_bot", "set_bot_tone", "resume_bot", "archive_bot", "add_knowledge"]);
const BOT_NAMED = { bot: "the bot, by its name" };
/** The fields each action can't do without, and what the model is told when one is missing. */
const MANAGE_NEEDS = Object.freeze({
  rename_room: { name: "the room's new name" },
  ...Object.fromEntries(ROOM_CHANGES.members.map((action) => [action, { name: "the bot's or person's name, as the room lists them" }])),
  make_folder: { path: "the folder to make" },
  rename_file: { path: "the file or folder to rename", name: "its new name alone" },
  delete_file: { path: "the file or folder to delete" },
  [HOME_TONE]: { tone: "how the home's bots should sound" },
  show_card: { target: "the card to open" },
  rename_bot: { ...BOT_NAMED, name: "its new name" },
  set_bot_tone: { ...BOT_NAMED, tone: "how it should sound, or home to follow the home's" },
  resume_bot: BOT_NAMED,
  archive_bot: BOT_NAMED,
  add_knowledge: BOT_NAMED
});
const ACTIONS_WORDS =
  "Rooms (room: by the name the person sees it, or leave out for this chat): mute/unmute, pin/unpin, put_away (hide from their list)/bring_back, mark_read/mark_unread are the person's own; " +
  "rename_room, join_in_on/join_in_off (whether its bots answer when useful without being asked) are for everyone; archive_room, delete_room come back as a card. " +
  "Members (name, room): take_bot_out, make_leader (the bot that uses its computer and runs its routines); take_person_out comes back as a card. " +
  "Files (path in /files/chat, /files/bot or /files/shared): make_folder, rename_file (name: the new name alone, it stays where it is); delete_file comes back as a card. " +
  "set_preferences: the person's own theme, accent, reply language, time zone and country. " +
  "go_to (name; path for a page; target to say which: room, den, quiet, app, page, home) takes the person there; " +
  "show_card (target: room, bot, person, people, invite, settings or settings:<section>, accounts, homes, apps, files, page:share, page:versions, find, setup; " +
  "with room, name, path or text: an invite's email, find's words) opens a card for them. Neither changes anything. " +
  `Bots (bot: by name): propose_bots (templates: 1 to ${HIRE_MOST} by name, text: why; none to list them) shows a Hire card whose Add is theirs; ` +
  "rename_bot (name), set_bot_tone (tone), resume_bot; archive_bot and add_knowledge (text, or a file's path) come back as a card.";

/** Mercbot's own actions of manage, with or without set_home_tone. */
const ownActions = (withTone) => [
  ...ROOM_CHANGES.room, ...ROOM_CHANGES.members, ...ROOM_CHANGES.files, PREFERENCES, ...(withTone ? [HOME_TONE] : []),
  ...PLACES, ...BOT_CHANGES
];

// readable-check: allow no-process-state - per-process: a registry filled at boot, the actions the copy adds to manage at start
let copyActions = [];

/**
 * manage's input, with or without set_home_tone: each made once, as the module loads (and again when a copy adds its
 * actions at start, useAddedActions), and converted once.
 */
function manageInput(withTone) {
  const actions = [...ownActions(withTone), ...copyActions.map((entry) => entry.action)];
  const words = [ACTIONS_WORDS, ...copyActions.map((entry) => `${entry.action}: ${entry.words}`)].join(" ");
  return z.object({
    action: z.enum(actions).describe(withTone ? `${words} set_home_tone (tone): the home's, its owners alone.` : words),
    room: z.string().max(120).optional().describe("Room and member actions: the room by the name the person sees; leave out for this chat"),
    name: z.string().max(255).optional().describe("rename_room's, rename_file's or rename_bot's new name; a member action's bot or person; go_to's place; show_card's bot or person"),
    path: z.string().max(1000).optional().describe("File actions: the file or folder, in /files/chat, /files/bot or /files/shared"),
    theme: z.string().optional().describe("set_preferences: system, light or dark"),
    accent: z.string().optional().describe("set_preferences: bot (the open bot's colour) or black"),
    language: z.string().optional().describe("set_preferences: the bots' reply language, a language tag or its English name (it, Italian, pt-BR), or system"),
    timeZone: z.string().optional().describe("set_preferences: a time zone by its region/city name, or auto to follow the device"),
    country: z.string().max(60).optional().describe("set_preferences: the person's country, by its English name or two-letter code"),
    tone: z.enum([...TONES, FOLLOW_HOME]).optional().describe(withTone ? "set_home_tone, set_bot_tone: how the bots should sound (a bot's may be home, to follow the home's)" : "set_bot_tone: how the bot should sound, or home to follow the home's"),
    bot: z.string().max(80).optional().describe("Bot actions: the bot, by its name"),
    target: z.string().max(60).optional().describe("show_card's card; go_to's kind of place"),
    text: z.string().max(20000).optional().describe("add_knowledge's text; propose_bots' line on why; show_card's invite email or find words"),
    templates: z.array(z.string().max(80)).max(HIRE_MOST).optional().describe("propose_bots: the bot templates, by name")
  }).superRefine((input, context) => {
    for (const [field, what] of Object.entries(MANAGE_NEEDS[input.action] ?? {})) {
      if (!String(input[field] ?? "").trim()) context.addIssue({ code: "custom", path: [field], message: `${input.action} needs ${field}: ${what}.` });
    }
  });
}
let MANAGE_INPUT = manageInput(true);
// In the welcome chat, whose own set_home_tone (gettingToKnow.js) sets the tone, manage has none.
let MANAGE_INPUT_WITHOUT_TONE = manageInput(false);

/**
 * The actions a copy built on Mercbot adds to manage (`mercbot.added-actions`, types.js AddedAction): from now on manage
 * offers Mercbot's actions and these, each told to the model by its `words`, the same in every turn (D-42: one fixed set
 * of tools), and `[]` leaves Mercbot's alone. Adding to manage spends none of the model's 128 tools. An action named like
 * one already offered is refused, since manage would run only one of them.
 * @param {ReadonlyArray<import("./types.js").AddedAction>} actions
 */
export function useAddedActions(actions) {
  const names = new Set(ownActions(true));
  for (const entry of actions) {
    if (names.has(entry.action)) throw new Error(`The added action ${entry.action} is named like one manage already offers.`);
    names.add(entry.action);
  }
  copyActions = [...actions];
  MANAGE_INPUT = manageInput(true);
  MANAGE_INPUT_WITHOUT_TONE = manageInput(false);
}
const MANAGE_WORDS =
  "Change the app for the person when they ask: a room or chat (mute, pin, put away, mark read, rename, join-in), its bots and people, " +
  "the bot's files, the home's bots (hire, rename, tone, bring back, archive, knowledge) and their own preferences; or take them somewhere, " +
  "or open a card. Pick one action and give its fields. What can be put back is done at once, as the person, " +
  "and said in a line with Undo; archive_room, delete_room, take_person_out, delete_file, archive_bot and add_knowledge are never done by you: " +
  "each comes back as a card the person presses, as do new bots. Whoever may not do it in the app is refused here too; say why in a line.";
const MANAGE_DESCRIPTION = `${MANAGE_WORDS} The home's tone, set_home_tone, and a bot's, set_bot_tone, are its owners' alone.`;

/**
 * Who asked, for the actions a copy adds to manage: the seat's home and person, and whether they manage the home, as
 * their own call to Classic's routes would say (roomTools.js personsCall, `asPerson`), read when an action first needs it.
 * @param {{ workspace_id: string | number, user_id: string | number }} seat
 * @param {() => Promise<{ context: { permissions?: string[] } }>} asPerson
 * @returns {() => Promise<import("./types.js").AddedActionAsker>}
 */
export function askerOf(seat, asPerson) {
  return async () => ({
    homeId: String(seat.workspace_id), userId: String(seat.user_id), manages: managesHome((await asPerson()).context)
  });
}

/**
 * help_search and manage, for the person's own turn (botTools.js). Each answers the model in words; a change is said in
 * the chat as a line (`post`, or the room changes' own).
 * @param {object} options
 * @param {(messages: object[]) => Promise<unknown>} options.post adds messages to the chat at once
 * @param {string} options.userId the person the turn works for, whose page alone applies their preferences' line
 * @param {{ roomSettings: Function, roomMembers: Function, fileChange: Function }} options.rooms manage's room, member and
 *   file actions (roomTools.js buildRoomChanges)
 * @param {() => Promise<Array<{ slug: string, title: string, text: string }>>} [options.helpPages] the help pages (readHelpPages)
 * @param {{ timeZone?: string, language?: string }} [options.device] what the person's device said it uses, this turn
 * @param {{ read: () => Promise<string | null>, save: (country: string) => Promise<unknown> } | null} options.country
 *   the person's country, read for this call and saved as them; none where it can't be changed (a warm-up)
 * @param {{ homeTone: () => Promise<string>, changeHomeTone: (tone: string) => Promise<unknown> } | null} options.tones
 *   the home's tone, read for this call and changed as the person who asked (403 for anyone but its owners); null where
 *   there is none (a warm-up)
 * @param {boolean} [options.homeTone] whether manage sets the home's tone: not where the welcome's own set_home_tone does
 * @param {{ goTo: Function, showCard: Function } | undefined} options.places go_to and show_card (placeTools.js
 *   buildPlaceActions); none where the turn offers no such actions
 * @param {Record<string, Function> | undefined} options.bots the bot actions (hireTools.js buildBotChanges); likewise
 * @param {(() => Promise<import("./types.js").AddedActionAsker>) | null} [options.asker] who asked, for the actions a copy
 *   adds (useAddedActions): their home, themselves and whether they manage it, read as the person; none where the turn
 *   has no person's call
 */
export function buildAssistantTools({
  post, userId, rooms, helpPages = readHelpPages, device = {}, country, tones, homeTone = true, places, bots, asker
}) {
  let pages = null;
  /** The best help pages for the question, read once a turn. */
  async function searchHelp({ question }) {
    pages ??= helpPages();
    const matches = searchHelpPages(question, await pages);
    if (!matches.length) return { matches, status: "No help page answers that. Say so, and answer from what you know, or point them to the help centre at /help." };
    return { matches, status: "Answer from these in a line or two and link the best page by its link." };
  }

  /** The person's own preferences changed, said in a line their page applies, with what the device said it had. */
  async function changePreferences(input) {
    const { changes, error } = preferenceChanges(input);
    if (error) return { error };
    // The device says its language and time zone each turn; its theme and accent only its page knows. The line is for the
    // person who asked alone (`forUserId`): nobody else reads it (messageRepository.js's person's reads).
    const previous = Object.fromEntries(Object.keys(changes).filter((key) => device[key]).map((key) => [key, device[key]]));
    // The country is the server's: saved first, as the person, so a refusal changes nothing at all.
    if (changes.country) {
      if (!country) return { error: "Your country can't be changed from here." };
      const before = await country.read();
      try {
        await country.save(changes.country);
      } catch (error) {
        if (error?.statusCode !== 400) throw error;
        return { error: `${error.message} Nothing was changed.` };
      }
      if (before) previous.country = before;
    }
    const text = `Changed ${listInWords(Object.entries(changes).map(([key, value]) => SAID[key](value)))}.`;
    await post([{ kind: "event", role: "bot", body: { text, detail: text, preferences: changes, forUserId: String(userId) } }]);
    return {
      status: `${text} Their page applies it now, as Settings would. To put it back, call manage with set_preferences and what they had.`,
      changed: changes,
      previous
    };
  }

  /**
   * The home's tone changed by one of its owners (as Settings → General → Tone), saying what it was. `tones` changes it as
   * the person who asked, whose role says whether they may (the service's 403, said in Settings' words), never as the
   * turn's reader, which holds no role's permissions.
   */
  async function changeTone({ tone }) {
    if (!tones) return { error: "The home's tone can't be changed from here." };
    if (tone === FOLLOW_HOME) return { error: `The home's tone is one of ${TONES.join(", ")}.` };
    const before = await tones.homeTone();
    try {
      await tones.changeHomeTone(tone);
    } catch (error) {
      if (error?.statusCode !== 403) throw error;
      return { error: "Only the home's owners can change its tone, in Settings → General. Say so: it wasn't changed." };
    }
    return {
      status: `The home's tone is ${TONE_LABELS[tone]} now (it was ${TONE_LABELS[before] ?? before}). To put it back, call manage with set_home_tone and ${before}.`,
      previous: before
    };
  }

  /** One action of manage, with its own fields alone. */
  function manage({
    action, room, name, path: given, theme, accent, language, timeZone, country: countryAsked, tone, bot, target, text, templates
  }) {
    if (ROOM_CHANGES.room.includes(action)) return rooms.roomSettings({ action, room, name });
    if (ROOM_CHANGES.members.includes(action)) return rooms.roomMembers({ action, name, room });
    if (ROOM_CHANGES.files.includes(action)) return rooms.fileChange({ action, path: given, name });
    if (action === PREFERENCES) return changePreferences({ theme, accent, language, timeZone, country: countryAsked });
    if (action === HOME_TONE && homeTone) return changeTone({ tone });
    if (PLACES.includes(action) && places) {
      return action === "go_to" ? places.goTo({ name, path: given, target }) : places.showCard({ target, room, name, path: given, text });
    }
    if (BOT_CHANGES.includes(action) && bots) {
      if (action === "propose_bots") return bots.proposeBots({ templates, text });
      if (action === "add_knowledge") return bots.addKnowledge({ bot, text, path: given, name });
      const change = {
        rename_bot: bots.renameBot, set_bot_tone: bots.changeBotTone, resume_bot: bots.resumeBot, archive_bot: bots.archiveBot
      }[action];
      return change({ bot, name, tone });
    }
    const addedAction = copyActions.find((entry) => entry.action === action);
    if (addedAction) return asker ? asker().then((person) => addedAction.run(person)) : { error: `${action} isn't available here.` };
    return { error: `manage has no action ${action}.` };
  }

  return {
    manage: createTool(Object.freeze({
      id: "manage",
      description: homeTone ? MANAGE_DESCRIPTION : MANAGE_WORDS,
      inputSchema: homeTone ? MANAGE_INPUT : MANAGE_INPUT_WITHOUT_TONE,
      execute: (input) => manage(input)
    })),
    helpSearch: createTool(Object.freeze({
      id: "help_search",
      description: "Search Mercbot's help pages for how Mercbot works (rooms, bots, apps, files, settings, spending, privacy). Answer from what it finds, in your words, and give the page's link.",
      inputSchema: HELP_INPUT,
      execute: (input) => searchHelp(input)
    }))
  };
}
