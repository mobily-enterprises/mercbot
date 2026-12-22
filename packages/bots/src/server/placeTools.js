import { randomUUID } from "node:crypto";
import { lstat } from "node:fs/promises";
import { managesHome } from "@local/account/manages-home";
import { folderOf } from "./fileTools.js";
import { refused, sameName as same } from "./roomTools.js";

// Taking the person somewhere and opening a card for them when they ask (manage's go_to and show_card,
// assistantTools.js), in their own turn. Neither changes anything: each posts a line in the chat they asked in, for them
// alone (`forUserId`), with an Open chip (`body.open: { target, params }`) that opens the place or the card again
// whenever it's pressed, and tells that person's own pages, and nobody else's, to open it now (the "nudge" news on
// bot-events, `{ chatId, open, line }`). A page acts on the nudge only while it still shows the chat the person asked in
// and its composer is empty and unfocused; otherwise the line's chip stays (the plan's nudge rule). Only what the person
// could open themselves is ever opened, as Classic decides it: a room they can see, a bot and a person of their home, an
// app of their home, a page of the bot's files, a home they belong to, a Settings section their role lists.

/** The places go_to takes the person to, as its `target` may name the kind: a room (any chat), den, quiet corner… */
export const PLACE_KINDS = Object.freeze(["room", "den", "quiet", "app", "page", "home"]);

/**
 * Settings' sections (src/components/mercbot/settingsSections.js), those listed to the home's owners and admins alone
 * marked: show_card settings:<section> opens one the person's role lists.
 */
export const SETTINGS_SECTIONS = Object.freeze({
  general: false,
  computer: false,
  permissions: false,
  files: true,
  website: false,
  templates: false,
  "main-bot": true,
  "common-knowledge": false,
  "recurring-tasks": false,
  vault: false,
  usage: false,
  link: false,
  about: false
});

/**
 * The cards show_card opens, by the `target` the model names: what each needs (`room`: a room, this chat when none is
 * named; `name`: a bot or a person by name; `path`: a page; `text`: an invitation's email or a search's words) and how
 * its line reads. The registry grows as each card lands on the page.
 */
export const CARD_TARGETS = Object.freeze({
  room: "the room's card (room: which, or this chat)",
  bot: "a bot's card (name)",
  person: "a person's card (name)",
  people: "the home's people",
  invite: "the invitation card, its email filled in from text and never sent (owners and admins)",
  settings: "Settings, or one section: settings:general, settings:vault…",
  accounts: "the connected accounts",
  homes: "the person's homes",
  apps: "the home's apps",
  files: "a room's files (room, or this chat)",
  "page:share": "a page's Share card (path)",
  "page:versions": "a page's versions (path)",
  find: "the Find card, its words from text",
  setup: "the setup cards: pick apps and bots for the home (owners and admins)"
});

const quoted = (title) => `“${title}”`;
// What the model is told once a line and its nudge are out.
const OPENED = "The person's page opens it now if they're still in this chat and not typing; otherwise the line's Open chip stays. Say it in a few words, nothing more.";

/**
 * What go_to and show_card read, as the person sees it: each answers null for nothing so named, or `{ error }` in words.
 * Built from the turn (placeLookups) or a test's stand-ins.
 * @typedef {{
 *   chat: (name: string) => Promise<object | null | { error: string }>,
 *   here: () => Promise<object>,
 *   bot: (name: string) => Promise<{ id: string, name: string, archivedAt: string | null } | null>,
 *   people: (name: string) => Promise<Array<{ id: string, name: string }>>,
 *   apps: () => Promise<Array<{ slug: string, name: string, kind: string }>>,
 *   homes: () => Promise<Array<{ id: string, slug: string, name: string }>>,
 *   page: (path: string) => Promise<{ path: string, botId: string | null, chatId: string | null } | { error: string }>,
 *   manages: () => Promise<boolean>
 * }} PlaceLookups
 */

/**
 * go_to and show_card, for the person's own turn.
 * @param {object} shared
 * @param {{ user_id: string, chat_id: string, workspace_id: string }} shared.seat the bot in its chat, for the person
 * @param {(messages: object[]) => Promise<unknown>} shared.post adds a line to the chat at once
 * @param {(event: object) => Promise<unknown>} shared.nudge tells the person's own pages (bot-events), nobody else's
 * @param {PlaceLookups | null} shared.look what they read; null in a warm-up, whose tools are never called
 */
export function buildPlaceActions({ seat, post, nudge, look }) {
  const userId = String(seat.user_id);
  const from = String(seat.chat_id);
  function through() {
    if (!look) throw new Error("This turn opens nothing.");
    return look;
  }

  /** The line with its Open chip, for the person alone, and, unless it's a card they press (`press`), the nudge. */
  async function opened(text, target, params, { press = "" } = {}) {
    const open = { target, params, ...(press ? { label: press } : {}) };
    const line = randomUUID();
    await post([{ kind: "event", role: "bot", body: { text, detail: text, open, forUserId: userId, line } }]);
    if (press) return { status: "card shown", note: `A line with ${press} is in the chat: the person presses it to go. Say so in a few words.` };
    await nudge({ type: "nudge", chatId: from, open, line });
    return { status: "done", note: OPENED };
  }

  /** A chat the person can open, by its name; `{ error }` for one two share; null for none. */
  async function chatNamed(name) {
    try {
      return await through().chat(name);
    } catch (error) {
      return refused(error);
    }
  }

  /** The one person of the home so called, other than the person; `{ error }` otherwise. */
  async function personNamed(name) {
    const found = await through().people(name);
    if (found.length > 1) return { error: `More than one person in this home is called "${name}". Ask which one they mean.` };
    if (!found.length) return null;
    if (String(found[0].id) === userId) return { error: "That's the person themselves." };
    return found[0];
  }

  /**
   * go_to to a chat: one they're in at once, a public room they aren't in as a line with Go in. A one-to-one chat has no
   * title of its own: it's named by the other side, as the person named it.
   */
  function toChat(chat, named) {
    if (String(chat.id) === from) return { status: "unchanged", note: "The person is in this chat already." };
    const title = chat.title || named;
    if (!chat.place) {
      // Opening a public room joins it (D-125): that's theirs to press.
      return opened(`${quoted(title)} is a public room you're not in`, "chat", { chatId: String(chat.id) }, { press: "Go in" });
    }
    const where = chat.directBotId ? `your chat with ${title}` : chat.directPerson ? `your quiet corner with ${title}` : quoted(title);
    return opened(`Went to ${where}`, "chat", { chatId: String(chat.id) });
  }

  /**
   * go_to: the person taken to a place by its name (or a page by its path): a room, den or quiet corner they can open,
   * a bot's den or a quiet corner with someone of the home (made on the page when first opened, as Message makes it),
   * an app of the home, a page of the bot's files, or another of their homes. `target` narrows what the name is.
   */
  async function goTo({ name, path: given, target }) {
    const { apps, homes, page, bot: botNamed } = through();
    const kind = PLACE_KINDS.includes(target) ? target : "";
    if (kind === "page" || (!kind && given)) {
      const found = await page(String(given ?? ""));
      if (found.error) return found;
      return opened(`Went to the page ${found.path.split("/").pop()}`, "page", found);
    }
    const wanted = String(name ?? "").trim();
    if (!wanted) return { error: "Name the place in name: a room, a bot, a person, an app or a home." };
    if (!kind || ["room", "den", "quiet"].includes(kind)) {
      const chat = await chatNamed(wanted);
      if (chat?.error) return chat;
      if (chat) return toChat(chat, wanted);
    }
    if (!kind || kind === "den") {
      const bot = await botNamed(wanted);
      if (bot?.archivedAt) return { error: `${bot.name} is archived: bring it back first (resume_bot), then go to its den.` };
      if (bot) return opened(`Went to ${bot.name}'s den`, "den", { botId: String(bot.id) });
    }
    if (!kind || kind === "quiet") {
      const person = await personNamed(wanted);
      if (person?.error) return person;
      if (person) return opened(`Went to your quiet corner with ${person.name}`, "quiet", { userId: String(person.id) });
    }
    if (!kind || kind === "app") {
      const found = (await apps()).filter((app) => same(app.name) === same(wanted));
      if (found.length > 1) return { error: `More than one app is called "${wanted}". Ask which one they mean.` };
      if (found.length) return opened(`Went to the app ${quoted(found[0].name)}`, "app", { slug: found[0].slug });
    }
    if (!kind || kind === "home") {
      const home = (await homes()).find((entry) => same(entry.name) === same(wanted));
      if (home && String(home.id) === String(seat.workspace_id)) return { status: "unchanged", note: `The person is in ${home.name} already.` };
      if (home) return opened(`Went to the home ${quoted(home.name)}`, "home", { slug: home.slug });
    }
    return { error: `There's no room, bot, person, app or home called "${wanted}" that the person can open. Say so.` };
  }

  /** The room show_card's room and files name: the one named, or this chat. */
  async function roomOf(room) {
    const named = String(room ?? "").trim();
    if (!named) return through().here();
    const chat = await chatNamed(named);
    return chat ?? { error: `There's no room or chat called "${named}" that the person can open.` };
  }

  /**
   * show_card: one of the registry's cards (CARD_TARGETS) opened on the person's page, with what it shows prefilled
   * and nothing submitted; refused, in words, where the person's role doesn't list it.
   */
  async function showCard({ target: given, room, name, path: pagePath, text }) {
    const { bot: botNamed, page, manages } = through();
    const target = String(given ?? "").trim();
    const [kind, section = ""] = target.startsWith("page:") ? [target] : target.split(":");
    const words = String(text ?? "").trim();
    if (kind === "room" || kind === "files") {
      const chat = await roomOf(room);
      if (chat.error) return chat;
      const title = String(chat.id) === from ? "this chat" : quoted(chat.title || "the chat");
      return opened(kind === "room" ? `Here's the card of ${title}.` : `Here are the files of ${title}.`, kind, { chatId: String(chat.id) });
    }
    if (kind === "bot") {
      const bot = await botNamed(String(name ?? ""));
      if (!bot) return { error: `There's no bot called "${name ?? ""}" in this home.` };
      return opened(`Here's ${bot.name}'s card.`, "bot", { botId: String(bot.id) });
    }
    if (kind === "person") {
      const person = await personNamed(String(name ?? ""));
      if (person?.error) return person;
      if (!person) return { error: `Nobody called "${name ?? ""}" is in this home.` };
      return opened(`Here's ${person.name}'s card.`, "person", { userId: String(person.id) });
    }
    if (kind === "invite") {
      if (!(await manages())) return { error: "Only the home's owners and admins invite people. Say so: nothing was opened." };
      if (words && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(words)) return { error: `"${words}" isn't an email address.` };
      return opened("Here's the invitation card: check it and press Send.", "invite", words ? { email: words } : {});
    }
    if (kind === "settings") {
      if (!section) return opened("Here's Settings.", "settings", {});
      if (!Object.hasOwn(SETTINGS_SECTIONS, section)) {
        return { error: `Settings has no section ${section}. Its sections: ${Object.keys(SETTINGS_SECTIONS).join(", ")}.` };
      }
      if (SETTINGS_SECTIONS[section] && !(await manages())) {
        return { error: "Only the home's owners and admins have that part of Settings. Say so: nothing was opened." };
      }
      return opened("Here it is, in Settings.", "settings", { section });
    }
    if (kind === "page:share" || kind === "page:versions") {
      const found = await page(String(pagePath ?? ""));
      if (found.error) return found;
      const file = found.path.split("/").pop();
      return opened(kind === "page:share" ? `Here's how ${file} is shared.` : `Here are the versions of ${file}.`, kind, found);
    }
    if (kind === "setup") {
      if (!(await manages())) return { error: "Only the home's owners and admins add apps and bots. Say so: nothing was opened." };
      return opened("Here are the setup cards: pick apps and bots for the home.", "setup", {});
    }
    if (kind === "find") return opened(words ? `Here's Find, looking for “${words}”.` : "Here's Find.", "find", words ? { query: words } : {});
    const plain = { people: "Here are the home's people.", accounts: "Here are the connected accounts.", homes: "Here are your homes.", apps: "Here are the home's apps." };
    if (Object.hasOwn(plain, kind)) return opened(plain[kind], kind, {});
    return { error: `show_card has no card ${target}. The cards: ${Object.keys(CARD_TARGETS).join(", ")}.` };
  }

  return { goTo, showCard };
}

/**
 * What go_to and show_card read in a person's own turn, as that person sees it: their chats through Classic's own
 * (the files' chatNamed, chatMembers.js get, as the person: roomTools.js personsCall), the home's bots, people and apps
 * through the model's reader, a page among the bot's files, and the homes they belong to.
 * @param {object} turn
 * @param {object} turn.seat
 * @param {object} turn.call the model's reader
 * @param {import("./types.js").BotRecords} turn.records
 * @param {object} turn.files the files (store, transfer, pages)
 * @param {object} turn.apps the home's apps
 * @param {import("./types.js").Place} turn.place the bot's place in this chat
 * @param {{ chats: object, asPerson: () => Promise<object> }} turn.roomChanges
 * @param {(userId: string) => Promise<Array<{ id: string, slug: string, name: string }>>} turn.homesOf
 * @returns {PlaceLookups}
 */
export function placeLookups({ seat, call, records, files, apps, place, roomChanges, homesOf }) {
  const { chats, asPerson } = roomChanges;
  const userId = String(seat.user_id);
  const chatOf = async (chatId) => (await chats.get(String(chatId), await asPerson())).chat;
  return {
    async chat(name) {
      try {
        return await chatOf(await files.transfer.chatNamed(name, { userId }, await asPerson()));
      } catch (error) {
        if (error?.statusCode === 404) return null;
        throw error;
      }
    },
    here: () => chatOf(seat.chat_id),
    bot: (name) => (String(name).trim() ? records.directory.botNamed(name, call) : null),
    people: (name) => records.chats.membersCalled([name], call),
    apps: async () => (await apps.apps.list({ withPins: false }, call)).apps,
    homes: () => homesOf(userId),
    async page(given) {
      const at = String(given ?? "").trim();
      if (!folderOf(at) || !files.pages.isPagePath(at)) return { error: "Give the path of one of the bot's HTML pages, from its card." };
      const real = await files.store.resolve(place, at, { reading: true }).catch(() => null);
      if (!real || !(await lstat(real).catch(() => null))) return { error: `${at} isn't there. list_files shows the files.` };
      const idOf = (id) => (id == null ? null : String(id));
      return { path: at, botId: idOf(place.botId), chatId: idOf(place.chatId) };
    },
    manages: async () => managesHome((await asPerson()).context)
  };
}
