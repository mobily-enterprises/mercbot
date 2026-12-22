import { isDeepStrictEqual } from "node:util";
import { passedOn } from "@jskit-ai/resource-runtime/server";
import { SCRIPT_KEY } from "./scriptChecks.js";
import { asDrafted, scriptOf } from "./scriptDrafts.js";
import { GateError } from "./validate.js";
import { renamedScript } from "../shared/scriptReferences.js";

/**
 * Renaming an app's scripts (the Builder's script_rename), with the scripts' own save and remove.
 * @param {{ apps: import("./types.js").AppStore, appScripts: object, save: Function, remove: Function }} dependencies
 */
export function createScriptRename({ apps, appScripts, save, remove }) {
  /**
   * A script renamed in the app's draft: saved under `to` as it is (checked and tested as any save), every place the
   * draft names it moved to `to` (a query's or a button's `script`, a function's calls in formulas), and `from` taken
   * away as remove() takes it, live until the person publishes. Refused for a `to` that isn't a key or is taken; a draft
   * the save check refuses with the new name keeps `from` and loses `to`, answering why.
   */
  return async function rename(actor, appSlug, from, to, options) {
    const app = await apps.find(appSlug, options);
    const row = await scriptOf(appScripts, app, from, options);
    if (!SCRIPT_KEY.test(String(to))) {
      throw new GateError(400, `"${to}" isn't a script's key: use a–z, 0–9 and _, starting with a letter (e.g. set_device).`, { code: "apps_script_key_invalid", params: { key: to } });
    }
    if (asDrafted(await appScripts.queryAll({ filters: { appId: app.id, key: String(to) } }, passedOn(options))).length) {
      throw new GateError(409, `The app already has a script "${to}".`, { code: "apps_script_key_taken", params: { key: to } });
    }
    const { kind, summary, code, tests, settings } = row;
    const saved = await save(actor, appSlug, { key: String(to), kind, summary, code, tests, settings }, options);
    if (saved.errors.length) return { errors: saved.errors };
    const { definition } = await apps.get(app.slug, { version: "draft" }, options);
    const moved = definition && renamedScript(definition, String(from), String(to), kind === "function");
    if (moved && !isDeepStrictEqual(moved, definition)) {
      const { errors } = await apps.saveDraft(actor, app.slug, moved, `Script ${from} renamed ${to}`, options);
      if (errors.length) {
        await remove(actor, appSlug, to, options);
        return { errors };
      }
    }
    await remove(actor, appSlug, from, options);
    return { renamed: { from: String(from), to: String(to) } };
  };
}
