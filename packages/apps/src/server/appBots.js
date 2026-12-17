import { passedOn } from "@jskit-ai/resource-runtime/server";
import { appGuide } from "../shared/appGuide.js";
import { briefOf } from "../shared/botBrief.js";
import { mapBots, toNames } from "../shared/definitions.js";
import { homeIdOf } from "./callOptions.js";
import { RegistryError } from "./registry.js";
import { templateDescription } from "./templates.js";

// Every app has a bot to talk to (D-147): its own (D-144) or the home's main bot, in each person's own chat with it
// inside the app, told the app's guide and brief in the cached start of its prompt.

/**
 * A version's guide (appGuide.js), as it's saved or published: from its definition by names, the home's tables and the
 * version's scripts. `app` is the app's row (its name and template).
 */
export function versionGuide(app, definition, tables, scripts = []) {
  return appGuide({
    name: app.name,
    description: templateDescription(app.templateKey),
    definition,
    tables,
    scripts: scripts.map(({ key, kind, summary, settings }) => ({ key, kind, summary, settings }))
  });
}

/**
 * The app's bot (D-147), the one rule wherever it's read: who its chat is with, and who says its scripts' messages, does
 * their AI work and runs their programs. Its own while it's in the home and not archived, else the home's main bot while
 * that one isn't; null in a home with neither. At most two reads of one bot each, however many bots the home has.
 * @param {{ botId?: string | null }} app
 * @param {{ findBot: Function, liveMainBot: Function }} directory the bots' directory (records.directory)
 * @param {object} options the call's
 * @returns {Promise<{ id: string, name: string, color: string, shape: string } | null>}
 */
export async function appBotOf(app, directory, options) {
  const own = app.botId == null ? null : await directory.findBot(String(app.botId), options);
  const bot = own && !own.archivedAt ? own : await directory.liveMainBot(options);
  return bot ? { id: bot.id, name: bot.name, color: bot.color, shape: bot.shape } : null;
}

/**
 * What an app's own bot says as it joins a person's chat with it (D-148): on a new chat, who it is and that it comes
 * with the app; on one it joins later (the app took its bot when its template began to bring one), that it does now.
 * @param {{ name: string }} bot
 * @param {{ name: string }} app
 * @param {"made" | "seated"} joined
 */
export const botIntroduction = (bot, app, joined) => (joined === "made"
  ? `I'm ${bot.name}, and I come with ${app.name}: ask me anything about it, or about what's on your screen.`
  : `I'm ${bot.name}: I come with ${app.name} now. Ask me anything about it, or about what's on your screen.`);

/**
 * @param {object} dependencies
 * @param {Record<string, import("@jskit-ai/resource-runtime/server/types").ResourceHandle>} dependencies.resources the
 *   apps feature's handles
 * @param {{ directory: { homeBotFaces: Function, findBot: Function, liveMainBot: Function }, chats: { appBotChat: Function },
 *   messages: { append: Function } }}
 *   dependencies.records mercbot.bots.records
 * @param {import("./types.js").Registry} dependencies.registry
 * @param {import("./types.js").AppStore} dependencies.apps
 * @param {import("@jskit-ai/resource-runtime/server/types").SystemContext} dependencies.systemContext AppsFeature's
 */
export function createAppBots({ resources, records, registry, apps, systemContext }) {
  const { apps: appRows, appVersions } = resources;

  /** The bot an app's chat is with (appBotOf). */
  const botFor = (app, options) => appBotOf(app, records.directory, passedOn(options));

  /**
   * The person's own chat with the app's bot, which the chat button in the app opens: made the first time they ask,
   * private, the person and the bot in it, named after the app, and found again after that (records.chats.appBotChat).
   * The app's own bot introduces itself as it joins the chat (botIntroduction); the home's main bot needs none. Answers
   * it with the bot. An app of another home is a 404; a view has none.
   */
  async function botChat(slug, options) {
    const app = await apps.find(slug, options);
    apps.notAView(app, "have a bot to talk to");
    const bot = await botFor(app, options);
    if (!bot) {
      throw new RegistryError(409, "This home has no main bot yet: an owner or admin chooses one in Settings, under Main bot and Builder.", {
        code: "apps_bot_missing"
      });
    }
    const asked = { appId: String(app.id), botId: bot.id, title: app.name };
    const { joined, ...chat } = await records.chats.appBotChat(asked, passedOn(options));
    if (joined && app.botId && String(app.botId) === bot.id) {
      const said = { kind: "text", role: "bot", authorBotId: bot.id, body: { text: botIntroduction(bot, app, joined) } };
      await records.messages.append(String(chat.id), [said], passedOn(options));
    }
    return { chat, bot };
  }

  /** What the app's chat button shows (D-147): the person's chat with its bot, { chatId, unread }, or null before they have one. */
  const chatNews = (app, options) => records.chats.appBotChatNews({ appId: String(app.id) }, passedOn(options));

  /**
   * A live version's guide: the one kept with it, or, for a version made before guides were kept, written now and
   * kept, once (as the home's system, for whoever's turn first needs it).
   */
  async function guideOf(app, version, options) {
    if (version.guide) return version.guide;
    const tables = await registry.loadTables(options);
    const names = new Map((await records.directory.homeBotFaces(passedOn(options))).map((bot) => [String(bot.id), bot.name]));
    const definition = mapBots(toNames(version.definition, tables), (id) => names.get(String(id)) ?? "(removed bot)").definition;
    // Its scripts, read only for a version without its guide yet (forTurn reads none).
    const { scripts } = (await appVersions.get(String(version.id), { fields: ["scripts"] }, { ...passedOn(options), missing: "skip" })) ?? {};
    const guide = versionGuide(app, definition, tables, scripts || []);
    const home = { context: systemContext("an app's guide, written once for a version made before guides").forWorkspace(homeIdOf(options)) };
    await appVersions.patch(String(version.id), { guide }, { ...home, returning: "none" });
    return guide;
  }

  /**
   * What the app's bot is told in its chat for the app, in the cached start of its prompt (D-147): the app's name, its
   * live version's guide and its brief. Null for an app that's gone; an app not published yet has its brief only.
   */
  async function forTurn(appId, options) {
    const query = { filters: { id: String(appId), retired: false }, page: { size: 1 } };
    const { records: [app] } = await appRows.query(query, passedOn(options));
    if (!app) return null;
    const about = { name: app.name, description: templateDescription(app.templateKey) };
    const version = app.liveVersionId
      ? await appVersions.get(String(app.liveVersionId), { fields: ["definition", "guide"] }, { ...passedOn(options), missing: "skip" })
      : null;
    if (!version) return { name: app.name, slug: app.slug, guide: "", brief: briefOf(null, about) };
    return { name: app.name, slug: app.slug, guide: await guideOf(app, version, options), brief: briefOf(version.definition, about) };
  }

  return Object.freeze({
    botFor,
    botChat,
    chatNews,
    forTurn
  });
}
