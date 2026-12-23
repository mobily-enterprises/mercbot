import { isAppIcon } from "../shared/appIcons.js";
import { tellAppsChanged } from "./appsNews.js";
import { HEX_COLOUR } from "../shared/theme/index.js";
import { homeIdOf } from "./callOptions.js";
import { pictureKindOf } from "./recordFiles.js";
import { RegistryError } from "./registry.js";

/**
 * An app's picture and colour (D-141), and its name (D-180): the tile it wears on the Apps home, the Templates tab, its
 * own bar and the sidebar. Anyone in the home who can change an app's screens can change them; each change is in the
 * activity trail. A bot can also draw the app a picture of its own, kept with the home's Database files and shown in
 * place of the set picture until a set picture is chosen again.
 * @param {object} dependencies
 * @param {Record<string, import("@jskit-ai/resource-runtime/server/types").ResourceHandle>} dependencies.resources
 *   AppsFeature's handles: apps and auditEvents
 * @param {{ find: Function }} dependencies.apps createApps' find, an app or a view by slug or id
 * @param {() => { write: Function, remove: Function } | null} dependencies.files Database files' writer, once the files
 *   feature plugged it in
 */
export function createAppIcon({ resources, apps, files }) {
  const { apps: appRows, auditEvents } = resources;

  /**
   * Sets an app's or a view's `icon` (one of the app icons) and `color` (#RRGGBB), either or both, and answers them.
   * Refused: an icon not in the set (400 `apps_icon_unknown`), another colour (400 `apps_color_invalid`), neither given
   * (400 `apps_icon_nothing`).
   */
  async function set(actor, slugOrId, { icon, color } = {}, options) {
    if (icon === undefined && color === undefined) {
      throw new RegistryError(400, "Choose a picture or a colour.", { code: "apps_icon_nothing" });
    }
    if (icon !== undefined && !isAppIcon(icon)) {
      throw new RegistryError(400, `“${icon}” isn't one of the app pictures.`, { code: "apps_icon_unknown", params: { icon } });
    }
    checkColour(color);
    const app = await apps.find(slugOrId, options);
    // Choosing a set picture takes a bot's picture away.
    const to = { icon: icon ?? app.icon, color: color ?? app.color, picture: icon === undefined ? app.picture : null };
    await save(actor, app, to, options);
    return to;
  }

  /**
   * Puts a bot's picture on an app's or a view's tile: `upload` ({ source, name }, a file the caller may read) must be a
   * PNG, JPEG, GIF or WebP picture (400 `apps_icon_not_picture`), and its `color`, when given, goes on in the same
   * change (400 `apps_color_invalid`). It's kept with the home's Database files; the one it replaces goes. Answers
   * { icon, color, picture }.
   */
  async function putPicture(actor, slugOrId, upload, options) {
    checkColour(upload.color);
    if (!(await pictureKindOf(upload.source))) throw new RegistryError(400, "An app's picture must be a PNG, JPEG, GIF or WebP picture.", { code: "apps_icon_not_picture" });
    const writer = files();
    if (!writer) throw new RegistryError(503, "Pictures can't be kept right now.", { code: "apps_files_unavailable" });
    const app = await apps.find(slugOrId, options);
    const written = await writer.write(homeIdOf(options), { table: "app-pictures", record: app.id, field: "tile" }, upload.source, upload.name);
    const to = { icon: app.icon, color: upload.color ?? app.color, picture: written.path };
    try {
      await save(actor, app, to, options);
    } catch (error) {
      // No record holds the picture just written (D-130): it goes too.
      await writer.remove(homeIdOf(options), written.path).catch((removal) => console.warn(`An app's unsaved picture stays in Database files: ${removal?.message}`));
      throw error;
    }
    return to;
  }

  /**
   * Renames an app (D-180): its name, trimmed, 1 to 80 characters, wherever it shows; its slug, and so its address, stays.
   * Refused: a view (409 `apps_view_refused`), no name (400 `apps_app_name_missing`), a longer one (400
   * `apps_app_name_long`). Each rename is in the activity trail. Answers { slug, name }.
   */
  async function rename(actor, slugOrId, name, options) {
    const to = String(name ?? "").trim();
    if (!to) throw new RegistryError(400, "An app needs a name.", { code: "apps_app_name_missing" });
    if (to.length > 80) throw new RegistryError(400, "An app's name is at most 80 characters.", { code: "apps_app_name_long" });
    const app = await apps.find(slugOrId, options);
    if (app.kind === "view") throw new RegistryError(409, "A view can't be renamed.", { code: "apps_view_refused", params: { what: "be renamed" } });
    if (to !== app.name) {
      await appRows.withTransaction(options, async (txOptions) => {
        await appRows.patch(app.id, { name: to }, { ...txOptions, returning: "none" });
        await auditEvents.create(
          { actor, via: { kind: "app", appId: app.id }, action: "app", changes: { renamedApp: { slug: app.slug, from: app.name, to } } },
          { ...txOptions, returning: "none" }
        );
        await tellAppsChanged(txOptions, [app]);
      });
    }
    return { slug: app.slug, name: to };
  }

  /** A colour, when given, is #RRGGBB (400 `apps_color_invalid`). */
  function checkColour(color) {
    if (color !== undefined && !HEX_COLOUR.test(String(color))) {
      throw new RegistryError(400, "A colour is written #RRGGBB, such as #1E5BD8.", { code: "apps_color_invalid" });
    }
  }

  /** Writes the tile and its activity entry together, then removes a bot's picture the tile no longer shows. */
  async function save(actor, app, to, options) {
    await appRows.withTransaction(options, async (txOptions) => {
      await appRows.patch(app.id, to, { ...txOptions, returning: "none" });
      await auditEvents.create(
        { actor, via: { kind: "app", appId: app.id }, action: "app", changes: { icon: { name: app.name, from: { icon: app.icon, color: app.color, picture: app.picture }, to } } },
        { ...txOptions, returning: "none" }
      );
      await tellAppsChanged(txOptions, [app]);
    });
    if (app.picture && app.picture !== to.picture) {
      await files()?.remove(homeIdOf(options), app.picture).catch((error) => console.warn(`An app's old picture stays in Database files: ${error?.message}`));
    }
  }

  return Object.freeze({
    set,
    rename,
    putPicture
  });
}
