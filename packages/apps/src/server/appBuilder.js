import { passedOn } from "@jskit-ai/resource-runtime/server";

/**
 * The home's Builder (D-35), as the apps answer it: `builder(options)` → `{ id, name, color }`.
 * @param {object} dependencies
 * @param {import("@jskit-ai/resource-runtime/server/types").ResourceHandle} dependencies.appSettings the home's apps settings
 * @param {{ directory: { findBot: Function, liveMainBot: Function, ensureMainBot: Function }, chats: { everyoneIn: Function } }}
 *   dependencies.records mercbot.bots.records
 * @param {import("@local/notices/server/types").Notices} dependencies.notices the home's people hear of a main bot made
 */
export function createBuilderOf({ appSettings, records, notices }) {
  /**
   * The Builder is one bot of the home at a time (D-35): the one an owner or admin chose, else the home's main bot, its
   * first (the owner, 23 Nov: "The first bot should automatically be the builder"), so a new home can build apps at once.
   * A home always has one (D-169, the owner on a home without a Builder: "This should be impossible."): a home nobody
   * has opened yet has no main bot, so it's made now (records.directory.ensureMainBot, as the welcome chat makes it), and
   * the home's people hear of the new bot. `read` is the home's settings row when the call has just read it (the sidebar's
   * starter apps check), so it isn't read twice.
   */
  return async function builder(options, read = null) {
    const settings = read ?? (await appSettings.query({ page: { size: 1 } }, passedOn(options))).records[0];
    const chosen = settings?.builderBotId ? await records.directory.findBot(String(settings.builderBotId), passedOn(options)) : null;
    if (chosen) return { id: String(chosen.id), name: chosen.name, color: chosen.color };
    const main = await records.directory.liveMainBot(passedOn(options));
    if (main) return { id: main.id, name: main.name, color: main.color };
    const { made, ...mainBot } = await records.directory.ensureMainBot(passedOn(options));
    if (made) {
      const people = await records.chats.everyoneIn(passedOn(options));
      await notices.publishEach("bots", people.map(String), { type: "bot", botId: mainBot.id, change: "created" })
        .catch((error) => console.warn("Telling the home about its main bot failed; they see it on their next read.", error));
    }
    return mainBot;
  };
}

/**
 * The Builder as BotApp Center shows it (D-158, D-235), `{ id, name, color, main }`: `main`, whether it's the home's main
 * bot too, whose Create an app opens the person's Making apps chat with it rather than their main chat with it (the
 * owner, 19 Dec 2026). One read more than the Builder's own, for the page alone: a turn reads the Builder without it.
 * @param {(options: object, read?: object | null) => Promise<{ id: string, name: string, color: string }>} builder createBuilderOf's
 * @param {{ directory: { liveMainBot: Function } }} records mercbot.bots.records
 */
export function builderShownOf(builder, records) {
  return async function builderShown(options, read = null) {
    const bot = await builder(options, read);
    const main = await records.directory.liveMainBot(passedOn(options));
    return { ...bot, main: main?.id === bot.id };
  };
}
