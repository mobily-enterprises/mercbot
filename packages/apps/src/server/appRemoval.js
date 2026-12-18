import { passedOn } from "@jskit-ai/resource-runtime/server";
import { tellAppsChanged } from "./appsNews.js";
import { homeIdOf } from "./callOptions.js";
import { RegistryError } from "./registry.js";
import { createHomeZone } from "./homeZone.js";
import { jobsRestarter } from "./scripts.js";
import { freeName } from "./views.js";

const forbidden = (what) => new RegistryError(403, `Only the home's owners and admins can ${what} an app.`, { code: "apps_remove_forbidden", params: { what } });
const notFound = (key) => new RegistryError(404, `No removed app "${key}".`, { code: "apps_removed_not_found", params: { app: key } });

/**
 * Removing an app and bringing it back (D-149, the owner, 28 Nov), as a view is retired (D-62): its row, versions and
 * key stay, and so do its tables and records, which other apps may share. Only owners and admins do either, audited. A
 * removed app is out of Apps, the sidebar and pins (`retired: false` reads), its jobs and rules don't run (the scripts'
 * `appLive`), its AI work still queued is dropped, its public address answers unavailable (findPublic) and its chats are
 * put away, archived at the moment it was removed. Brought back, it is as it was: listed, pinned, its public page and
 * the chats its removal put away back, its jobs running again from then on, renamed only if its name was taken.
 * @param {object} dependencies
 * @param {Record<string, import("@jskit-ai/resource-runtime/server/types").ResourceHandle>} dependencies.resources the
 *   apps feature's handles
 * @param {import("@jskit-ai/resource-runtime/server/types").SystemContext} dependencies.systemContext AppsFeature's
 * @param {{ chats: { putAwayAppChats: Function, bringBackAppChats: Function } }} dependencies.records mercbot.bots.records
 * @param {import("./types.js").AppStore} dependencies.apps
 * @param {{ zoneOf: Function }} [dependencies.homeZone] the home's time zone, which a job on it is timed in (D-308)
 */
export function createAppRemoval({ resources, systemContext, records, apps, homeZone = createHomeZone({ resources }) }) {
  const { apps: appRows, appJobs, appScripts, auditEvents } = resources;
  const startAgain = jobsRestarter(appScripts, homeZone);
  const audit = (entry, txOptions) => auditEvents.create(entry, { ...txOptions, returning: "none" });

  /**
   * Removes the app `slug` (an app, not a view, which is retired instead), for an owner or admin (`person.canManage`;
   * 403 for anyone else). Answers its slug.
   * @param {{ actor: object, canManage: boolean }} person
   */
  async function remove(person, slug, options) {
    if (!person.canManage) throw forbidden("remove");
    const app = await apps.find(slug, options);
    apps.notAView(app, "be removed: retire it instead");
    const at = new Date().toISOString();
    await appRows.withTransaction(options, async (txOptions) => {
      await appRows.patch(String(app.id), { retiredAt: at }, { ...txOptions, returning: "none" });
      // Its AI work still waiting (D-136) is dropped, saying why; work already running finishes.
      const home = { ...txOptions, context: systemContext("a removed app's waiting AI work is dropped").forWorkspace(homeIdOf(txOptions)) };
      const dropped = { status: "failed", error: "Its app was removed before this ran.", finishedAt: at };
      await appJobs.patchWhere({ appId: String(app.id), status: "queued" }, dropped, { ...home, returning: "none" });
      await records.chats.putAwayAppChats({ appId: String(app.id), at }, passedOn(txOptions));
      const removedApp = { name: app.name, slug: app.slug };
      await audit({ actor: person.actor, via: { kind: "app", appId: String(app.id) }, action: "app", changes: { removedApp } }, txOptions);
      await tellAppsChanged(txOptions, [{ slug: app.slug, liveVersionId: null }]);
    });
    return { removed: app.slug };
  }

  /** The home's removed apps, the last removed first, to bring back. */
  async function removed(options) {
    const rows = await appRows.queryAll({ filters: { kind: "app", retired: true }, sort: ["-retiredAt"] }, passedOn(options));
    return rows.map((row) => ({
      app: row.slug,
      title: row.name,
      icon: row.icon,
      color: row.color,
      picture: row.picture ?? null,
      removedAt: row.retiredAt
    }));
  }

  /** A removed app of the home by slug or id, or null. */
  async function removedApp(key, options) {
    const { records: [row] } = await appRows.query({ filters: { kind: "app", retired: true, slugOrId: String(key) }, page: { size: 1 } }, passedOn(options));
    return row ?? null;
  }

  /**
   * Brings the removed app `key` back as it was, for an owner or admin (403 for anyone else); one whose name another app
   * or view has now comes back under the next free one, "Notes (2)". The home's live apps are locked first, as views
   * brought back are, so two brought back together take different names. Answers its slug, name and whether it changed.
   * @param {{ actor: object, canManage: boolean }} person
   */
  async function bringBack(person, key, options) {
    if (!person.canManage) throw forbidden("bring back");
    const row = await removedApp(key, options);
    if (!row) throw notFound(key);
    return appRows.withTransaction(options, async (txOptions) => {
      await appRows.lockWhere({ retired: false }, { ...txOptions, fields: ["id"] });
      const live = await appRows.queryAll({ filters: { retired: false }, fields: ["name"] }, txOptions);
      const name = freeName(row.name, live.map((app) => app.name));
      await appRows.patch(String(row.id), { retiredAt: null, name }, { ...txOptions, returning: "none" });
      await startAgain(String(row.id), txOptions);
      await records.chats.bringBackAppChats({ appId: String(row.id), at: row.retiredAt }, passedOn(txOptions));
      const back = { name, slug: row.slug, ...(name === row.name ? {} : { was: row.name }) };
      await audit({ actor: person.actor, via: { kind: "app", appId: String(row.id) }, action: "app", changes: { broughtBackApp: back } }, txOptions);
      await tellAppsChanged(txOptions, [row]);
      return { app: row.slug, title: name, renamed: name !== row.name };
    });
  }

  return Object.freeze({
    remove,
    removed,
    removedApp,
    bringBack
  });
}
