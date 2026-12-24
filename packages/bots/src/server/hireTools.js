import { HOME_TONE, TONE_LABELS, mayChangeTone } from "@local/homes/tones";
import { mayChangeBot } from "./botAdditions.js";
import { BotsError } from "./botsError.js";
import { refused, roomCardDone as cardDone } from "./roomTools.js";
import { BOT_PALETTE, BRAND_COLOR } from "./botPalette.js";
import { CLOUD_SHAPES } from "./botRows.js";
import { GALLERY } from "./templates.js";

// Hiring bots and changing them when the person asks (manage's bot actions, assistantTools.js), in their own turn, as
// the person, through the same functions Classic's Team and bot card call (botSettings.js, botArchive.js,
// botKnowledge.js), so who may is decided as there, and refused in its words.
// - propose_bots shows one to three of Mercbot's or the home's own templates on a Hire card under the reply (a message
//   of kind "hire"): each bot with its look, its line and why, and an Add the person presses, which adds it through Add
//   bots' own route (botTeams.js addBots). Nothing is added by the tool.
// - rename_bot, set_bot_tone (the home's owners alone, as Settings) and resume_bot are done at once and said in a line
//   with Undo (`body.undo`: renameBot, botTone, archiveBot), which the page runs through Classic's routes.
// - archive_bot and add_knowledge are never done by the tool: each is a card the person presses (BOT_CARD_ACTIONS), the
//   knowledge card showing exactly what goes in and which bot.

/** The most bots a Hire card suggests. */
export const HIRE_MOST = 3;
/** Where a file put into another bot's knowledge is copied to, in its folder (useBotKnowledge.js KNOWLEDGE_FOLDER). */
const KNOWLEDGE_FOLDER = "/files/bot/Knowledge";
/** The biggest file copied into another bot's knowledge: as big as an upload may be (files' uploadedFile.js UPLOAD_LIMIT). */
export const KNOWLEDGE_FILE_BYTES = 150 * 1024 * 1024;
// The colours and shapes a home template's bot is suggested in, in turn (the brand's are Mercbot's own).
const COLOURS = BOT_PALETTE.filter((colour) => colour !== "#000000" && colour !== BRAND_COLOR);

const plain = (name) => String(name ?? "").toLowerCase().replace(/[^a-z0-9]/gu, "");
const capital = (tag) => tag.charAt(0).toUpperCase() + tag.slice(1);

/**
 * The Mercbot templates a Hire card may suggest (the gallery's: none another took over, D-212), by slug, name or tag.
 */
const LIBRARY_CHOICES = GALLERY;

/**
 * The bot actions of manage, for the person's own turn.
 * @param {object} shared
 * @param {object} shared.seat the bot in its chat, for the person it works for
 * @param {object} shared.call the model's reader
 * @param {import("./types.js").BotRecords} shared.records
 * @param {(actionId: string, input: object, lead?: string, change?: object | null) => Promise<object>} shared.attempt the
 *   turn's way to an action (botTools.js), which parks archive_bot and add_knowledge on their cards
 * @param {object[]} shared.before the reply's lines before it, where a change's line with Undo goes
 * @param {object[]} shared.after the reply's cards under it, where the Hire card goes
 * @param {{ builder: (options: object) => Promise<{ id: string } | null> }} shared.apps the home's apps (`apps.apps`)
 * @param {{ asPerson: () => Promise<object> } | null} shared.person the person's own call (roomTools.js personsCall)
 * @param {{ updateBot: Function, unarchiveBot: Function } | null} shared.bots Classic's bot changes (botSettings.js,
 *   botArchive.js); null in a warm-up, whose tools are never called
 */
export function buildBotChanges({ seat, call, records, attempt, before, after, apps, person, bots }) {
  const userId = String(seat.user_id);
  function through() {
    if (!bots || !person) throw new Error("This turn changes no bots.");
    return { bots, asPerson: person.asPerson };
  }
  /** The change said before the reply, with its Undo: what the page runs, through Classic's routes, to put it back. */
  function said(text, undo) {
    before.push({ kind: "event", role: "bot", body: { text, undo } });
    return { status: "done", note: `Done, and said in a line with Undo: "${text}".` };
  }
  const unchanged = (note) => ({ status: "unchanged", note });
  /** The home's bot by its name, as the person sees it; `{ error }` for none. */
  async function botNamed(name) {
    const found = String(name ?? "").trim() ? await records.directory.botNamed(name, call) : null;
    return found ?? { error: `There's no bot called "${name ?? ""}" in this home. The home's bots are in the Current state note.` };
  }

  /** The catalogue the model picks from: Mercbot's templates and the home's own, a line each. */
  async function catalogue() {
    const own = await records.homeTemplates.list(call);
    return {
      status: "choose",
      note: `Call propose_bots again with 1 to ${HIRE_MOST} templates from these (by name), the ones that best fit what the person needs, and text: one line on why.`,
      mercbots: LIBRARY_CHOICES.map((template) => `${template.name} (${template.tag}): ${template.description}`),
      homes: own.map((template) => `${capital(template.tag)} (${template.tag}): ${template.description}`)
    };
  }

  /**
   * propose_bots: the templates named, each one of Mercbot's (by slug, name or tag) or the home's own (by tag), shown on
   * a Hire card with Add for each; without any, the catalogue to choose from. A Mercbot template the home's bots already
   * follow is shown as in the home, which its Add leaves out; all of them so is refused.
   */
  async function proposeBots({ templates = [], text }) {
    const named = [...new Set(templates.map((entry) => String(entry).trim()).filter(Boolean))];
    if (!named.length) return catalogue();
    if (named.length > HIRE_MOST) return { error: `Suggest at most ${HIRE_MOST} bots.` };
    if (after.some((message) => message.kind === "hire")) return { status: "already shown", note: "The Hire card is under your message already." };
    const own = await records.homeTemplates.list(call);
    const picked = [];
    for (const wanted of named) {
      const named = (template) => [template.slug, template.name, template.tag].some((key) => plain(key) === plain(wanted));
      const library = LIBRARY_CHOICES.find(named);
      const home = library ? null : own.find((template) => plain(template.tag) === plain(wanted));
      if (!library && !home) {
        return { error: `There's no bot template called "${wanted}". Call propose_bots without templates to see the ones there are.` };
      }
      picked.push(library ? { library } : { home });
    }
    const followed = await records.newBots.followedOf(picked.filter((entry) => entry.library).map((entry) => entry.library.slug), call);
    const cardBots = picked.map(({ library, home }, index) => {
      if (library) {
        const { slug, name, tag, description, shape, color, appTemplate } = library;
        const archivedInHome = followed.get(slug) ? { archivedInHome: true } : {};
        return { key: `library:${slug}`, library: slug, name, tag, description, shape, color, ...(appTemplate ? { appTemplate } : {}), inHome: followed.has(slug), ...archivedInHome };
      }
      const look = { shape: CLOUD_SHAPES[index % CLOUD_SHAPES.length], color: COLOURS[index % COLOURS.length] };
      return { key: `home:${home.id}`, home: String(home.id), name: capital(home.tag), tag: home.tag, description: home.description, ...look, inHome: false };
    });
    if (cardBots.every((bot) => bot.inHome && !bot.archivedInHome)) {
      return { error: `${cardBots.map((bot) => bot.name).join(", ")} ${cardBots.length > 1 ? "are" : "is"} in this home already: the person can message ${cardBots.length > 1 ? "them" : "it"}.` };
    }
    const why = String(text ?? "").trim().slice(0, 200);
    // For the person who asked, named as a card a person answers names them (botReplies.js forThe).
    const asker = { id: userId, name: (await records.chats.names([userId], call)).get(userId) || "" };
    after.push({ kind: "hire", role: "bot", body: { text: why || "Bots that could help", bots: cardBots, for: asker } });
    return {
      status: "card shown",
      note: "The Hire card is under your message: each bot has Add, and nothing is added unless the person presses it. Say so in a line, and stop."
    };
  }

  /** rename_bot: the bot's new name, at once, as its card renames it (its maker and the home's owners and admins). */
  async function renameBot({ bot: which, name }) {
    const found = await botNamed(which);
    if (found.error) return found;
    const renamed = String(name ?? "").trim();
    if (!renamed) return { error: "Give the bot's new name in name." };
    if (renamed === found.name) return unchanged(`It's called ${renamed} already.`);
    const { bots: changes, asPerson } = through();
    try {
      const done = await changes.updateBot(found.id, { name: renamed }, await asPerson());
      return said(`Renamed ${found.name} to ${done.name}`, { op: "renameBot", botId: String(found.id), name: found.name });
    } catch (error) {
      return refused(error);
    }
  }

  /** set_bot_tone: the bot's own tone, or "home" to follow the home's: the home's owners alone, as Settings. */
  async function changeBotTone({ bot: which, tone }) {
    const { bots: changes, asPerson } = through();
    const as = await asPerson();
    // The person's own call holds the say over tones when their role is the home's owner (personsCall), never the
    // turn's reader, which holds no role's permissions.
    if (!mayChangeTone(as.context)) {
      return { error: "Only the home's owners can change a bot's tone, on its card. Say so: it wasn't changed." };
    }
    const found = await botNamed(which);
    if (found.error) return found;
    try {
      const was = (await records.bots.get(found.id, as)).tone ?? HOME_TONE;
      if (was === tone) return unchanged(`${found.name}'s tone is that already.`);
      await changes.updateBot(found.id, { tone }, as);
      const text = tone === HOME_TONE ? `${found.name} follows the home's tone now` : `${found.name} sounds ${TONE_LABELS[tone]} now`;
      return said(text, { op: "botTone", botId: String(found.id), tone: was });
    } catch (error) {
      return refused(error);
    }
  }

  /** resume_bot: an archived bot brought back, as its card's Unarchive (its maker and the home's owners and admins). */
  async function resumeBot({ bot: which }) {
    const found = await botNamed(which);
    if (found.error) return found;
    if (!found.archivedAt) return unchanged(`${found.name} isn't archived: it's working already.`);
    const { bots: changes, asPerson } = through();
    try {
      await changes.unarchiveBot(found.id, await asPerson());
      return said(`Brought ${found.name} back`, { op: "archiveBot", botId: String(found.id) });
    } catch (error) {
      return refused(error);
    }
  }

  /** archive_bot: never done here, a card the person presses, refused first in Classic's words. */
  async function archiveBot({ bot: which }) {
    const found = await botNamed(which);
    if (found.error) return found;
    if (found.archivedAt) return unchanged(`${found.name} is archived already.`);
    const { asPerson } = through();
    const as = await asPerson();
    if (!mayChangeBot(found.madeBy, userId, as)) return { error: `Only the person who made ${found.name} and the home's owners and admins can archive it.` };
    const row = await records.bots.get(found.id, as);
    if (row.is_main) return { error: `${found.name} is this home's main bot, so it can't be archived. Another bot must be the main bot first, in Settings.` };
    if (String((await apps.builder(call))?.id) === String(found.id)) {
      return { error: `${found.name} builds this home's apps, so it can't be archived. Another bot must be the Builder first, in Settings.` };
    }
    return attempt("archive_bot", { botId: String(found.id), name: found.name });
  }

  /**
   * add_knowledge: text, or a file of the chat's, into a bot's knowledge: always a card showing exactly what goes in and
   * which bot (its maker and the home's owners and admins).
   */
  async function addKnowledge({ bot: which, text, path: given, name: title }) {
    const found = await botNamed(which);
    if (found.error) return found;
    const { asPerson } = through();
    if (!mayChangeBot(found.madeBy, userId, await asPerson())) {
      return { error: `Only the person who made ${found.name} and the home's owners and admins can change what it knows.` };
    }
    const words = String(text ?? "").trim();
    const file = String(given ?? "").trim();
    if (Boolean(words) === Boolean(file)) return { error: "Give add_knowledge either the text (text) or a file's path (path), not both." };
    const titled = String(title ?? "").trim().slice(0, 80);
    const card = { botId: String(found.id), botName: found.name, ...(titled ? { title: titled } : {}) };
    if (words) return attempt("add_knowledge", { ...card, text: words }, "", { before: "", after: words });
    if (!/^\/files\/(?:chat|bot|shared)\/./u.test(file)) return { error: "Name a file in /files/chat, /files/bot or /files/shared." };
    return attempt("add_knowledge", { ...card, file });
  }

  return { proposeBots, renameBot, changeBotTone, resumeBot, archiveBot, addKnowledge };
}

/**
 * archive_bot and add_knowledge (manage): actions that always ask, on a card for the person the bot works for. Their
 * yes does it as them (the card's `call`), through Classic's own functions (`botChanges`: botArchive.js archiveBot,
 * botKnowledge.js add), which refuse whoever may not, in their words, and nothing changes. A file of the chat's goes
 * into the bot's Knowledge folder first, as the bot card's own Knowledge puts one there.
 */
export const BOT_CARD_ACTIONS = Object.freeze({
  archive_bot: {
    alwaysAsks: true,
    reversible: () => true,
    describe: ({ name }) => `archive ${name}`,
    question: ({ name }) => `Archive ${name}? It stops working in every chat and its recurring tasks pause. You can bring it back later.`,
    run: ({ botChanges, call }, { botId, name }) => cardDone(() => botChanges.archiveBot(String(botId), call), "Archived", name, "wasn't archived")
  },
  add_knowledge: {
    alwaysAsks: true,
    reversible: () => true,
    describe: ({ botName }) => `add to ${botName}'s knowledge`,
    question: ({ botName, title, text, file }) => (text
      ? `Add this to ${botName}'s knowledge${title ? ` as “${title}”` : ""}? ${botName} will use it when it helps.`
      : `Add ${file.split("/").pop()} (${file}) to ${botName}'s knowledge? ${botName} will read it and use it when it helps.`),
    run: ({ botChanges, bots, userId, call, files, place }, { botId, botName, title, text, file }) => cardDone(async () => {
      if (text) return botChanges.addKnowledge(String(botId), { title, text }, call);
      // Who may is checked before a file is copied, as at the yes: rights can change after the card was made.
      const bot = await bots.get(String(botId), call);
      if (!mayChangeBot(bot.made_by, userId, call)) {
        throw new BotsError(403, `Only the person who made ${bot.name} and the home's owners and admins can change what it knows.`, {
          code: "bots_knowledge_not_allowed"
        });
      }
      const ownFolder = String(place.botId) === String(botId) && file.startsWith("/files/bot/");
      let at = file;
      if (!ownFolder) {
        // Read from the file opened, its size as opened told before any of it is read, never past the most (a bot's
        // command can make a file of any size, or swap it for a link meanwhile).
        const { bytes, size } = await files.store.readBytes(place, file, { most: KNOWLEDGE_FILE_BYTES });
        if (!bytes) {
          throw new BotsError(413, `${file.split("/").pop()} is ${Math.ceil(size / 1024 / 1024)} MB, more than the ${KNOWLEDGE_FILE_BYTES / 1024 / 1024} MB a bot's knowledge takes from one file.`, {
            code: "bots_knowledge_file_too_big"
          });
        }
        at = `${KNOWLEDGE_FOLDER}/${file.split("/").pop()}`;
        await files.store.write(files.store.botPlace({ homeId: place.homeId, botId }), at, bytes);
        await files.store.settle(place.homeId);
      }
      return botChanges.addKnowledge(String(botId), { title: title || file.split("/").pop(), file: at }, call);
    }, "Added to the knowledge of", botName, "wasn't given it")
  }
});
