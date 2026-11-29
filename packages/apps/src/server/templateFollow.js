import { AppError } from "@jskit-ai/kernel/server/runtime/errors";
import { templateVersionNow, updateFromTemplate } from "./templates.js";

// Apps and their template's improvements (D-141, D-162): an app made from a ready-made template and never changed takes
// a new version of it only when an owner or admin says so (the owner, 29 Nov: people may not want the change), from
// its Has updates button: the template's screens and scripts, published at once, with no AI. One whose screens or
// scripts were changed is a fork (apps.forkedAt): it keeps its changes, and the Builder explains what its template's
// update would change, then merges it into a draft when asked. An update whose draft doesn't pass its save check (a
// home's own table that clashes) makes the app a fork, at the version it had, for the Builder.

/** An app as the home sees it, with whether its template has improved since it was made or last updated (`templateUpdate`). */
export function withTemplateState(app) {
  const version = app.templateKey ? templateVersionNow(app.templateKey) : null;
  return { ...app, templateUpdate: Boolean(version && version !== app.templateVersion) };
}

/**
 * @param {object} parts
 * @param {object} parts.resources AppsFeature's handles: apps
 * @param {object} parts.apps the app store (createApps)
 * @param {object} parts.updating what updateFromTemplate takes: registry, apps, catalog, scripts
 */
export function createTemplateFollow({ resources, apps, updating }) {
  const { apps: appRows } = resources;

  /**
   * Takes the app's update to `version`, once, whichever page or server asks first: its recorded version moves on under
   * the row's lock, so another finds it current. Answers false when it already was, or when the app was forked meanwhile.
   */
  async function claim(app, version, options) {
    return appRows.withTransaction(options, async (txOptions) => {
      const row = await appRows.lock(String(app.id), txOptions);
      if (row.forkedAt || row.templateVersion !== app.templateVersion) return false;
      await appRows.patch(String(app.id), { templateVersion: version }, { ...txOptions, returning: "none" });
      return true;
    });
  }

  /** An update that didn't go through: the app goes back to the version it had, as a fork for the Builder to bring up. */
  async function giveUp(app, why, options) {
    console.warn(`${app.name} didn't follow its template and is a fork now: ${why}`);
    await appRows.patch(String(app.id), { templateVersion: app.templateVersion, forkedAt: new Date().toISOString() }, { ...options, returning: "none" });
  }

  /**
   * One app's update, claimed: its template's screens and scripts, published as the person taking it when it was live,
   * or a fork if they don't fit. Answers whether it went through.
   */
  async function update(app, actor, options) {
    const ctx = { options, actor, via: { kind: "template" } };
    try {
      const { errors } = await updateFromTemplate(updating, ctx, app.id);
      if (errors.length) {
        await giveUp(app, errors[0].message, options);
        return false;
      }
      // Published only when it was live: an app not published yet stays a draft, brought up to date.
      if (app.liveVersionId) await apps.publish(actor, app.slug, { canManage: true }, options);
      return true;
    } catch (error) {
      await giveUp(app, error?.message, options).catch(() => {});
      return false;
    }
  }

  /**
   * Has updates, for an app that follows its template (D-162): it takes its template's latest version now. A fork is
   * refused (409 apps_template_forked): its update is the Builder's to explain and merge. Answers `{ updated }`, false
   * when it was current already or the update didn't fit (it's a fork then, `forked: true`).
   * @param {string} slug the app
   * @param {object} actor who takes it: an owner or admin
   * @param {object} options the call's
   */
  async function takeUpdate(slug, actor, options) {
    const { app } = await apps.get(slug, {}, options);
    const version = app.templateKey ? templateVersionNow(app.templateKey) : null;
    if (!version) {
      throw new AppError(409, `${app.name} wasn't made from a ready-made template.`, { code: "apps_template_unknown", params: { app: app.slug } });
    }
    if (app.forked) {
      throw new AppError(409, `${app.name} has its own changes: ask the Builder what its template's update would change, then to merge it.`, {
        code: "apps_template_forked",
        params: { app: app.slug }
      });
    }
    if (app.templateVersion === version || !(await claim(app, version, options))) return { updated: false, forked: false };
    const updated = await update(app, actor, options);
    return { updated, forked: !updated };
  }

  return Object.freeze({ takeUpdate });
}
