import { createTool } from "@jskit-ai/agent/server";
import { z } from "zod";
import { createCallerReaders } from "./records/recordRows.js";
import { BUILDING_DONE, isBuilding } from "./building.js";
import { BotsError } from "./botsError.js";

// Making apps (the owner, 19 Dec 2026): in a home whose Builder is its main bot, that bot makes apps in a private chat of
// its own with each person, "Making apps" (records/chatRepository.js makingApps), with the tools a Builder of its own
// makes them with in its own chat (botTurns.js buildsApps), and is the main bot everywhere else, with the main bot's
// tools and make_app_in_making_apps: a request for an app, from the person or another bot, goes there as the bot's brief,
// which it answers there by itself (botTalk.js briefAnswerer), and the reply links the chat. Create an app in BotApp
// Center opens the same chat (POST …/bots/:botId/making-apps).

/** The most a brief may be: a message's length (botRows.js messageBody), as start_room's. */
const BRIEF_LIMIT = 8000;

// Each tool's input, made once as the module loads: every turn offers the same schema, which the agent converts once.
const MAKE_APP_INPUT = z.object({
  brief: z.string().min(1).max(BRIEF_LIMIT)
    .describe("What the person wants, written from this conversation for you to build from: what the app is for, what it keeps, who uses it")
});

/** What make_app_in_making_apps tells the bot once its brief is in the person's Making apps chat. */
const STARTED = "Your brief is in the person's Making apps chat with you, and you're starting on it there now. " +
  "Say in one line that you've started it in Making apps, where they carry on with you: the line above your reply opens it. Don't build it here.";

/**
 * make_app_in_making_apps, in every turn of a home's main bot that is its Builder too but in a Making apps chat or an
 * app's chat (botTurns.js turnTools): `handOffApp(brief)` (createMakingApps' handOff for the turn's seat) puts the brief
 * in its person's Making apps chat, and a line above the reply ("Started it in Making apps", `before`) opens that chat.
 * @param {{ handOffApp: (brief: string) => Promise<{ chatId: string, title: string }>, before: object[] }} turn
 */
export function buildMakingAppsTools({ handOffApp, before }) {
  async function makeApp({ brief }) {
    const words = String(brief).trim();
    if (!words) return { error: "Write the brief: what the app is for, from this conversation." };
    const { chatId, title } = await handOffApp(words);
    before.push({
      kind: "event",
      role: "bot",
      body: { text: "Started it in", name: title, chatId, detail: `Started the app in ${title}, the person's chat with you for making apps.` }
    });
    return { status: "started", chat: title, next: STARTED };
  }
  return {
    makeAppInMakingApps: createTool(Object.freeze({
      id: "make_app_in_making_apps",
      description:
        "Start making an app the person asked for (a database, a tracker, screens of their own) in their Making apps chat with you, " +
        "the one chat where you make apps: your brief goes there, and you start on it there at once. Never build an app anywhere else.",
      inputSchema: MAKE_APP_INPUT,
      execute: (input) => makeApp(input)
    }))
  };
}

/**
 * Each person's Making apps chat with the home's main bot that is its Builder too.
 * @param {object} dependencies
 * @param {import("./types.js").BotRecords} dependencies.records mercbot.bots.records
 * @param {import("@local/notices/server/types").Notices} dependencies.notices
 * @param {(reason: string) => object} dependencies.systemContext the bots' system context
 * @param {(chatId: string, brief: { botId: string, by: string, userId: string, text?: string }, options: object) => void} dependencies.answerBrief
 *   the bot answers its own brief there (botReplies.js answerBrief)
 */
export function createMakingApps({ records, notices, systemContext, answerBrief }) {
  const { homeOf, personOf } = createCallerReaders();
  const tell = (userId, event) => notices.publishEach("bots", [String(userId)], event)
    .catch((error) => console.warn("Telling a person about their Making apps chat failed; they see it on their next read.", error));

  /**
   * The person's Making apps chat with the bot (`options` the person's), made on first use, when they hear of it in their
   * chat list: Create an app's (the route), and each hand-off's.
   * @param {string} botId
   * @param {object} options
   */
  async function open(botId, options) {
    const { chat, made } = await records.chats.makingApps(String(botId), options);
    if (made) await tell(personOf(options), { type: "chat", chatId: String(chat.id), change: "created", homeId: String(homeOf(options)) });
    return chat;
  }

  /**
   * An app asked of the bot outside its Making apps chat (make_app_in_making_apps), for the person its turn works for:
   * as them, their Making apps chat with it, made on first use, gets the bot's brief, and the bot answers it there by
   * itself, building, once this turn's tool has answered. Answers the chat's id and title, for the line that opens it.
   * @param {{ id: string, name: string, workspace_id: string, user_id: string }} seat the turn's bot, for its person
   * @param {string} brief
   */
  async function handOff(seat, brief) {
    const [homeId, userId, botId] = [String(seat.workspace_id), String(seat.user_id), String(seat.id)];
    const asPerson = {
      context: systemContext("an app asked of the home's main bot is made in the person's Making apps chat with it")
        .forWorkspaceUser(homeId, userId, { actorId: userId })
    };
    const chat = await open(botId, asPerson);
    const said = { kind: "text", role: "bot", authorBotId: botId, body: { text: brief.slice(0, BRIEF_LIMIT), authorName: seat.name, brief: true } };
    await records.messages.append(String(chat.id), [said], asPerson);
    await tell(userId, { type: "messages", chatId: String(chat.id) });
    answerBrief(String(chat.id), { botId, by: botId, userId, text: said.body.text }, asPerson);
    return { chatId: String(chat.id), title: chat.title };
  }

  /**
   * The person published an app from its draft card in a chat (`options` theirs): a chat making an app (D-324) asks them,
   * on a card from its first bot, whether they're done making it; "Yes, we're done" ends it (botCards.js answerChoice).
   * Any other chat, and one with no bot, gets nothing. Only one of the chat's people says it, as writing there needs:
   * someone reading a public room without joining it is refused (403). Answers the card it posted, if any.
   * @param {string} chatId
   * @param {object} options
   */
  async function published(chatId, options) {
    const chat = await records.chats.get(String(chatId), options);
    const userId = personOf(options);
    if (!(await records.chats.isPerson(chat.id, userId, options))) {
      throw new BotsError(403, "Join this room to write in it.", { code: "bots_chat_join_first" });
    }
    if (!isBuilding(chat)) return { messages: [] };
    const [bot] = (await records.chats.botsOf([String(chat.id)], options)).get(String(chat.id)) ?? [];
    if (!bot) return { messages: [] };
    const card = {
      kind: "choice",
      role: "bot",
      authorBotId: String(bot.bot_id),
      body: {
        purpose: BUILDING_DONE.purpose,
        question: BUILDING_DONE.question,
        options: [BUILDING_DONE.yes, BUILDING_DONE.no],
        multi: false,
        chosen: null,
        for: { id: String(userId) },
        authorName: bot.name
      }
    };
    const messages = await records.messages.append(String(chat.id), [card], options);
    await tell(userId, { type: "messages", chatId: String(chat.id) });
    return { messages };
  }

  return Object.freeze({
    open,
    handOff,
    published
  });
}
