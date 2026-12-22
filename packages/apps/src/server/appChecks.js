import { passedOn } from "@jskit-ai/resource-runtime/server";
import { checkAppWithIds, withCopies } from "../shared/check.js";
import { scriptWrites } from "../shared/listParts.js";
import { controlClasses } from "../shared/choices.js";
import { toNames, viewsIn } from "../shared/definitions.js";
import { textClasses } from "../shared/bodges.js";
import { checkStyle } from "./appStyle.js";
import { RegistryError } from "./registry.js";

// The save's checks of an app (check.js and the style's, D-179, D-283): the one copy of the rules a save, a publish and a
// restore hold a version to (D-283, 2026-12-08), so a draft saved before a rule, or an older version, goes live only
// when it passes today's.

// The keys of the views a definition names, each once.
const viewKeysOf = (definition) => [...new Set([...viewsIn(definition)].map(String))];

/**
 * A version refused for its findings: 409 `apps_check_failed`, the findings in the save's own words, the first three in
 * the sentence between `opening` and `closing`, and up to 30 in `params.errors`, as the Builder's save answers them.
 */
function checkFailed(errors, { opening, closing, params = {} }) {
  const said = errors.slice(0, 3).map((error) => `${error.path}: ${error.message}`).join(" ");
  const more = errors.length > 3 ? ` And ${errors.length - 3} more.` : "";
  return new RegistryError(409, `${opening} ${said}${more} ${closing}`, {
    code: "apps_check_failed",
    params: { errors: errors.slice(0, 30), ...params }
  });
}

/**
 * Built by createApps, whose reads these are.
 * @param {object} dependencies
 * @param {{ loadTables: (options: object) => Promise<object[]> }} dependencies.registry the home's tables
 * @param {(options: object) => Promise<{ id: string, name: string }[]>} dependencies.botsOf the home's bots
 * @param {(options: object, given?: { keys?: string[] }) => Promise<object[]>} dependencies.viewsOf the home's views
 * @param {(definition: object, options: object) => Promise<object>} dependencies.namedViews a definition's views by key
 * @param {(definition: object, botNames: boolean, options: object) => Promise<object>} dependencies.namedBots by name
 * @param {import("@jskit-ai/resource-runtime/server/types").ResourceHandle} dependencies.appScripts the apps' scripts
 */
export function createAppChecks({ registry, botsOf, viewsOf, namedViews, namedBots, appScripts }) {
  /**
   * The save's checks of an app's definition by names, with the scripts it runs (`scripts`: rows or a version's, each
   * { key, kind, settings, code }). Answers `errors` ({ path, message } each), and, for a save to store, `checked` (its
   * names as ids), `views` and `expanded` (its view copies made), and the home's `bots` and `tables`.
   */
  async function findingsOf(definition, scripts, options, { before = undefined, parents = true } = {}) {
    const tables = await registry.loadTables(options);
    const bots = await botsOf(options);
    // The views it names, alone; all of them only when it names one that isn't there, which the check's refusal lists.
    const viewKeys = viewKeysOf(definition);
    const found = await viewsOf(options, { keys: viewKeys });
    const views = found.length < viewKeys.length ? await viewsOf(options) : found;
    const expanded = withCopies(definition, views);
    const runs = scripts.map((script) => ({
      key: script.key,
      kind: script.kind,
      params: script.settings?.params || [],
      writes: scriptWrites(script.code)
    }));
    // Every save keeps an app's style off the platform's parts and on the theme's colours (D-179).
    const checked = checkAppWithIds(expanded, tables, { bots: bots.map((bot) => bot.name), scripts: runs, views, before, parents });
    // Its style keeps its controls' Material 3 shape too (D-283): a control's class never restyles its look.
    // A style the Builder changed boxes no text (D-334): a callout is that box.
    const texts = before !== undefined && expanded?.style !== before?.style ? textClasses(expanded) : new Set();
    const errors = [...checked.errors, ...checkStyle(expanded?.style, { rails: true, controls: controlClasses(expanded), texts }).errors];
    return { errors, checked, views, expanded, bots, tables };
  }

  /**
   * A stored version (`stored`, by ids) with its scripts (`scripts`, null for one kept from before scripts had drafts:
   * the app's live ones), checked as a save checks it before it goes live; failing, refused (checkFailed, `refusal`'s
   * words). A publish or a restore moves no screen, so, as a save that moves none, it doesn't ask an app from before
   * D-211 for the parents it never had. A version with no screens is an app of scripts alone (a job, a webhook), whose
   * draft only script saves made, never a save of its definition: it has nothing of the save's to hold to.
   */
  async function mustPass(app, stored, scripts, txOptions, refusal) {
    if (!stored?.screens) return;
    const tables = await registry.loadTables(txOptions);
    const named = await namedViews(await namedBots(toNames(stored, tables), true, txOptions), txOptions);
    const runs = scripts ?? (await appScripts.queryAll({ filters: { appId: app.id, draft: false } }, passedOn(txOptions)));
    const { errors } = await findingsOf(named, runs, txOptions, { parents: false });
    if (errors.length) throw checkFailed(errors, refusal);
  }

  return Object.freeze({
    findingsOf,
    mustPass
  });
}

