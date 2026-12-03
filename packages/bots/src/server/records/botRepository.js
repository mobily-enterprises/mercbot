import { passedOn } from "@jskit-ai/resource-core/shared/callOptions";
import { BotsError } from "../botsError.js";
import { MAIN_BOT } from "../mainBot.js";
import { createCallerReaders, fieldsOf, isId } from "./recordRows.js";

/** @typedef {import("@jskit-ai/resource-runtime/server/types").ResourceCallOptions} CallOptions */

/**
 * The home's bots (D-112): members of its chats as people are, the home's, read by every caller in the home. Rows
 * answer in the snake_case shape the bots' code reads (recordRows.js), each with its home template's summary (D-98).
 * @param {object} dependencies
 * @param {Record<string, import("@jskit-ai/resource-runtime/server/types").ResourceHandle>} dependencies.resources
 * @param {{ lock: (workspaceId: string, options: CallOptions) => Promise<{ id: string } | null> }} dependencies.workspaces
 * @param {import("../types.js").HomeTemplateRepository} dependencies.homeTemplates
 */
export function createBotRepository({ resources, workspaces, homeTemplates }) {
  const { bots } = resources;
  const { homeOf, asRow } = createCallerReaders();
  const withSummaries = (records, options) => homeTemplates.withSummaries(records.map((record) => asRow(record, options)), options);

  /** One bot of the home, or null. */
  async function find(botId, options) {
    if (!isId(botId)) return null;
    const [bot] = await withSummaries([await bots.get(String(botId), {}, { ...passedOn(options), missing: "skip" })], options);
    return bot ?? null;
  }

  /** One bot of the home, or a 404. */
  async function get(botId, options) {
    const bot = await find(botId, options);
    if (!bot) throw new BotsError(404, "Bot not found.", { code: "bots_bot_not_found" });
    return bot;
  }

  /** The home's bots in id order: archived ones too unless `archived` is false, or only them when it's true. */
  async function list(options, { archived } = {}) {
    const filters = archived === undefined ? {} : { archived };
    return withSummaries(await bots.queryAll({ filters, sort: ["id"] }, passedOn(options)), options);
  }

  /** The home's bots among the ids given, in id order. */
  async function byIds(ids, options) {
    const wanted = [...new Set(ids.map(String))].filter(isId);
    if (!wanted.length) return [];
    return withSummaries(await bots.queryAll({ filters: { id: wanted }, sort: ["id"] }, passedOn(options)), options);
  }

  /** The home's first bot, the oldest, or null. */
  async function first(options) {
    const { records: [oldest] } = await bots.query({ sort: ["id"], page: { size: 1 } }, passedOn(options));
    return oldest ? (await withSummaries([oldest], options))[0] : null;
  }

  /** The home's main bot, or null. */
  async function main(options) {
    const { records: [found] } = await bots.query({ filters: { isMain: true }, page: { size: 1 } }, passedOn(options));
    return found ? (await withSummaries([found], options))[0] : null;
  }

  /**
   * The home's main bot, made now when it has none (D-169: a home always has one, so always a Builder), in the caller's
   * transaction (`txOptions`), under the home's lock, so two first needs at once make one: the one way it's made, for
   * the welcome chat and the Builder alike. `madeBy`, the person whose need made it. Answers `{ main, made }`, `made`
   * whether this call made it.
   * @param {CallOptions} txOptions
   * @param {{ madeBy?: string | null }} [made]
   */
  async function ensureMain(txOptions, { madeBy = null } = {}) {
    await lockHome(txOptions);
    const found = await main(txOptions);
    if (found) return { main: found, made: false };
    const { name, color, template } = MAIN_BOT;
    const columns = { made_by: madeBy, name, color, is_main: true, library_template: template, template_since: new Date().toISOString() };
    return { main: await create(columns, txOptions), made: true };
  }

  /** A new bot, given in its columns' names (made_by: who made it), read back. */
  async function create(columns, options) {
    const id = await bots.create(fieldsOf(columns), { ...passedOn(options), returning: "id" });
    return get(id, options);
  }

  /**
   * Changes to one bot, given in its columns' names. With `onlyIf` (columns, by name, and the values they must still
   * hold), they're written only while those hold, compared by the UPDATE itself, so a change made meanwhile on another
   * server is never overwritten. Answers whether the bot was changed.
   * @param {string} botId
   * @param {Record<string, unknown>} columns
   * @param {CallOptions & { onlyIf?: Record<string, unknown> }} options
   * @returns {Promise<boolean>}
   */
  async function update(botId, columns, options) {
    const onlyIf = options.onlyIf ? { onlyIf: fieldsOf(options.onlyIf) } : {};
    const written = await bots.patch(String(botId), fieldsOf(columns), { ...passedOn(options), ...onlyIf, returning: "id" });
    return written != null;
  }

  /** The home's main bot is no longer the main one: another becomes it. */
  async function clearMain(options) {
    await bots.patchWhere({ isMain: true }, { isMain: false }, { ...passedOn(options), returning: "none" });
  }

  /** A bot gone, with every chat seat, computer and run it had (ON DELETE CASCADE). */
  async function remove(botId, options) {
    await bots.delete(String(botId), passedOn(options));
  }

  /** The home, locked until the transaction ends: the first visits after sign-up wait for each other. */
  async function lockHome(txOptions) {
    await workspaces.lock(homeOf(txOptions), passedOn(txOptions));
  }

  return Object.freeze({
    find,
    get,
    list,
    byIds,
    first,
    main,
    ensureMain,
    create,
    update,
    clearMain,
    remove,
    lockHome
  });
}
