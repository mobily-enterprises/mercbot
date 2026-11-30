import { AppError } from "@jskit-ai/kernel/server/runtime/errors";
import { UpdateDoesntFit, templateVersionNow, updateFromTemplate } from "./templates.js";

// Apps and their template's improvements (D-141, D-162): an app made from a ready-made template and never changed takes
// a new version of it only when an owner or admin says so (the owner, 29 Nov: people may not want the change), from
// its Has updates button: the template's screens and scripts, published at once, with no AI. One whose screens or
// scripts were changed is a fork (apps.forkedAt): it keeps its changes, and the Builder explains what its template's
// update would change, then merges it into a draft when asked. An update whose draft doesn't pass its save check (a
// home's own table that clashes) makes the app a fork, at the version it had, for the Builder. One whose upgrades can't
// bring the app's records along (D-169) changes nothing, makes it a fork too, and the home's Builder steps in by
// itself: the person is told, and the Builder's chat for the app gets the failure, to explain it and finish by hand.

/** An app as the home sees it, with whether its template has improved since it was made or last updated (`templateUpdate`). */
export function withTemplateState(app) {
  const version = app.templateKey ? templateVersionNow(app.templateKey) : null;
  return { ...app, templateUpdate: Boolean(version && version !== app.templateVersion) };
}

/**
 * @param {object} parts
 * @param {object} parts.resources AppsFeature's handles: apps
 * @param {object} parts.apps the app store (createApps)
 * @param {object} parts.updating what updateFromTemplate takes: registry, apps, catalog, scripts, gate
 * @param {() => { builderTakesOver: (options: object, turn: { chatId: string, text: string }) => Promise<unknown> }} parts.connected
 *   the bots' (mercbot.app-connected): the Builder's turn in its chat for the app
 */
export function createTemplateFollow({ resources, apps, updating, connected }) {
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
   * One app's update, claimed: its template's screens, scripts and upgrades, published as the person taking it when it
   * was live, all in one transaction (updateFromTemplate), or a fork if they don't fit. Answers `{ updated }`, and, when
   * its upgrades failed, `failure` (apps_template_upgrade_failed's params).
   */
  async function update(app, actor, options) {
    const ctx = { options, actor, via: { kind: "template" } };
    // Published only when it was live: an app not published yet stays a draft, brought up to date.
    const then = app.liveVersionId ? (txOptions) => apps.publish(actor, app.slug, { canManage: true }, txOptions) : null;
    try {
      await updateFromTemplate(updating, ctx, app.id, { strict: true, then });
      return { updated: true };
    } catch (error) {
      const why = error instanceof UpdateDoesntFit ? error.errors[0]?.message : error?.message;
      await giveUp(app, why, options).catch(() => {});
      return { updated: false, failure: error?.code === "apps_template_upgrade_failed" ? { message: error.message, ...error.params } : null };
    }
  }

  /** What the person's message to the Builder says of an upgrade that failed: everything it needs to carry on. */
  function failureTurn(app, failure) {
    const done = (failure.done || []).map((step) => JSON.stringify(step)).join("; ");
    return [
      `I pressed Update on ${app.name}, and its template's new version couldn't bring our records along, so nothing changed: ` +
        `${app.name} is as it was, with its records, and it's a fork now.`,
      `The upgrade that failed: "${failure.upgrade}" (${failure.note}), at step ${failure.step ?? "?"}${failure.what ? ` (${failure.what})` : ""}: ${failure.why}`,
      ...(done ? [`Its steps before that, undone with it: ${done}.`] : []),
      `Please explain what went wrong, in plain words. Then finish the update by hand: template_compare first, then, when I ` +
        "say yes, template_update and app_data_upgrade for the records (a dry run first, telling me its counts). Change nothing until I say yes."
    ].join("\n\n");
  }

  /**
   * The home's Builder takes over an update whose upgrades failed (D-169): it's posted, as the person who pressed Update,
   * in the app's chat with the Builder (made if there's none), and the Builder answers it there by itself. Answers the
   * Builder and the chat, or null when it couldn't be posted (the person is told to ask the Builder).
   */
  async function handOff(app, failure, options) {
    try {
      const builder = await apps.builder(options);
      const chat = await apps.appChat(app.slug, options);
      await connected().builderTakesOver(options, { chatId: String(chat.id), text: failureTurn(app, failure) });
      return { id: builder.id, name: builder.name, chatId: String(chat.id) };
    } catch (error) {
      console.warn(`${app.name}'s failed update couldn't be handed to the Builder.`, error);
      return null;
    }
  }

  /** The person's warning, in plain words: what failed, that nothing changed, and that the Builder is taking over. */
  function warningOf(app, failure, builder) {
    const what = `${app.name}'s update couldn't bring your records along, so nothing changed: ${app.name} and its records are as they were.`;
    const step = `The step that failed: ${failure.what || `step ${failure.step}`} (${failure.note}): ${failure.why}`;
    const next = builder
      ? `${builder.name}, your Builder, is taking over in its chat for ${app.name}: it explains what went wrong and finishes the update with you, changing nothing until you say yes. That's AI work, counted in Spending.`
      : `Ask your Builder to finish the update: Ask Builder in ${app.name}. That's AI work, counted in Spending.`;
    return `${what} ${step} ${next}`;
  }

  /**
   * Has updates, for an app that follows its template (D-162): it takes its template's latest version now. A fork is
   * refused (409 apps_template_forked): its update is the Builder's to explain and merge. Answers `{ updated, forked }`,
   * `updated` false when it was current already or the update didn't fit (it's a fork then, `forked: true`). When its
   * upgrades couldn't bring the records along (D-169), also `warning` (the person's words), `failure` (the upgrade, its
   * step, why) and `builder` ({ id, name, chatId }: the chat where the Builder took over), or no `builder` when it
   * couldn't be handed over.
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
    const { updated, failure } = await update(app, actor, options);
    if (!failure) return { updated, forked: !updated };
    const builder = await handOff(app, failure, options);
    const { upgrade, note, step, what, why } = failure;
    const warning = warningOf(app, failure, builder);
    return { updated: false, forked: true, warning, failure: { upgrade, note, step, what, why }, ...(builder ? { builder } : {}) };
  }

  return Object.freeze({ takeUpdate });
}
