import { passedOn } from "@jskit-ai/resource-runtime/server";
import { remembered } from "./operationMemo.js";
import { newId } from "./registry.js";
import { nextSlotOf } from "./scriptSchedule.js";
import { GateError } from "./validate.js";

// Scripts belong to an app's draft (D-139). A script saved goes to the draft (a row with `draft`), which the draft's
// preview runs in place of the live one; taking a script away in the draft leaves a `removed` row there. Publishing
// makes the draft's scripts live, in the publish's transaction, and keeps them with the version (`app_versions.scripts`);
// restoring a version makes its scripts live again. Live screens, rules, functions and jobs run only live rows.

// A script's own content, which a version keeps and publishing or restoring copies onto the live row.
const CONTENT = ["kind", "summary", "code", "tests", "settings", "enabled", "createdBy", "runsAsUserId"];
const contentOf = (row) => Object.fromEntries(CONTENT.map((key) => [key, row[key] ?? null]));

/**
 * Who makes scripts live (`publishedBy` on a live row's createdBy, D-138 amended 2026-12-23): the person publishing or
 * restoring; "home" for the home's own, a ready-made app as its template has it (D-141: not changed since) or one
 * Mercbot itself publishes. A screen's, a button's or a rule's script then reaches a private table only as far as they may.
 * @param {{ type?: string, id?: string | number | null }} actor
 * @param {{ templateKey?: string | null, forkedAt?: string | null }} app
 */
export const publisherOf = (actor, app) =>
  (app.templateKey && !app.forkedAt) || actor?.type !== "person" || actor.id == null ? "home" : String(actor.id);

/**
 * Who saved a draft's script (`savedBy` on its createdBy, D-138 amended 2026-12-23): the person saving it, or the person a
 * Builder saves it for (`personId`, the call's); "home" for one a ready-made app's install or update saves as its
 * template has it (D-141); null when no one can be told. A draft's preview then runs it as far as they may reach.
 * @param {{ type?: string, id?: string | number | null }} actor
 * @param {string | number | null} personId
 * @param {boolean} fromTemplate
 */
export const saverOf = (actor, personId, fromTemplate) =>
  fromTemplate ? "home" : actor?.type === "person" && actor.id != null ? String(actor.id) : personId != null ? String(personId) : null;

/**
 * Who a draft's script runs as far as in its preview (saverOf): its `savedBy`; one saved before that was kept, the person
 * who saved it, else no one (null), who reaches no private table.
 * @param {{ createdBy?: { type?: string, id?: string | number | null, savedBy?: string | null } | null }} row
 */
export const savedByOf = (row) =>
  row.createdBy?.savedBy ? String(row.createdBy.savedBy) : row.createdBy?.type === "person" && row.createdBy.id != null ? String(row.createdBy.id) : null;

/** An app's scripts as its draft has them: each key's draft row over its live one, without those the draft removed. */
export function asDrafted(rows) {
  const byKey = new Map();
  for (const row of rows) if (!byKey.has(row.key) || row.draft) byKey.set(row.key, row);
  return [...byKey.values()].filter((row) => !row.removed);
}

/**
 * An app's script by key as its draft has it (`appScripts`: the app scripts' handle), or the 404 a person sees.
 * @param {object} appScripts
 * @param {{ id: string }} app
 * @param {string} key
 * @param {object} options
 */
export async function scriptOf(appScripts, app, key, options) {
  const [row] = asDrafted(await appScripts.queryAll({ filters: { appId: app.id, key: String(key) } }, passedOn(options)));
  if (!row) throw new GateError(404, `No script "${key}".`, { code: "apps_script_not_found", params: { key } });
  return row;
}

/**
 * @param {Record<string, import("@jskit-ai/resource-runtime/server/types").ResourceHandle> & {
 *   holdHome: (txOptions: object) => Promise<unknown>, homeZone: { zoneOf: Function } }} handles the apps feature's:
 *   appScripts, apps and appVersions, createApps' holdHome, and the home's time zone, which a job on it runs in (D-308)
 */
export function createScriptDrafts({ appScripts, apps: appRows, appVersions, holdHome, homeZone }) {
  /**
   * The app's draft, in the caller's transaction (a script saved goes to it): the one it has, or a new one copying its
   * live version (an empty app when it has none). The home is held before the app is locked (holdHome, D-130), as its
   * delete takes them. Answers the draft's version id.
   */
  async function ensureDraft(actor, appId, txOptions) {
    await holdHome(txOptions);
    const app = await appRows.lock(String(appId), txOptions);
    if (app.draftVersionId) return String(app.draftVersionId);
    const live = app.liveVersionId ? await appVersions.get(String(app.liveVersionId), { fields: ["definition"] }, txOptions) : null;
    const fields = { definition: live?.definition ?? {}, summary: "Script changes", createdBy: actor, kind: "builder" };
    const draftId = await appVersions.create({ appId: app.id, ...fields }, { ...txOptions, returning: "id" });
    await appRows.patch(app.id, { draftVersionId: String(draftId) }, { ...txOptions, returning: "none" });
    return String(draftId);
  }

  /**
   * A script saved to the app's draft (`content`: its own content), in the caller's transaction: its draft row, made or
   * changed, its version the next after the draft's or the live one's. A draft's job never runs on its own: publishing
   * sets its slot and its watch's start. Answers the row.
   */
  async function save(actor, appId, key, content, txOptions) {
    return (await saveAll(actor, appId, [{ key, content }], txOptions))[0];
  }

  /**
   * Scripts saved to the app's draft as save() saves one (`entries`: `{ key, content }`), in the caller's transaction,
   * the draft made or found once for them all (a template's install saves its scripts so): their rows, live and draft,
   * held in one read, the new draft rows made in one statement and the changed ones written in another, however many.
   * Each is its key's draft row, made or changed, its version the next after the draft's or the live one's (a key saved
   * twice, the next after the first). Answers their rows, in order.
   */
  async function saveAll(actor, appId, entries, txOptions) {
    await ensureDraft(actor, appId, txOptions);
    const keys = [...new Set(entries.map(({ key }) => String(key)))];
    const held = await appScripts.lockWhere({ appId, keys }, { ...txOptions, fields: ["id", "key", "version", "draft"] });
    const [drafted, live] = [new Map(), new Map()];
    for (const row of held) (row.draft ? drafted : live).set(row.key, row);
    // Each key's draft row as the entries leave it: its id, whether it's new, and the fields it's written with.
    const writes = new Map();
    const saved = entries.map(({ key: given, content }) => {
      const key = String(given);
      const own = drafted.get(key);
      const before = writes.get(key)
        ?? (own ? { id: own.id, made: false, version: own.version } : { id: newId("s"), made: true, version: live.get(key)?.version ?? 0 });
      const fields = { ...content, draft: true, removed: false, nextRunAt: null, cursor: null, version: before.version + 1 };
      writes.set(key, { ...before, key, version: fields.version, fields });
      return { key, fields };
    });
    const all = [...writes.values()];
    const made = all.filter((write) => write.made).map(({ id, key, fields }) => ({ id, appId, key, ...fields }));
    const changed = all.filter((write) => !write.made).map(({ id, fields }) => ({ id, ...fields }));
    const rows = new Map();
    if (made.length) for (const row of await appScripts.createMany(made, { ...txOptions, returning: "records" })) rows.set(String(row.id), row);
    if (changed.length) for (const row of await appScripts.patchMany(changed, { ...txOptions, returning: "records" })) rows.set(String(row.id), row);
    // A key saved twice answers, for its first save, the row as that save left it.
    return saved.map(({ key, fields }) => {
      const { id, version } = writes.get(key);
      const row = rows.get(String(id));
      return fields.version === version ? row : { ...row, ...fields };
    });
  }

  /** A script taken away in the app's draft, in the caller's transaction: a live one goes when it's published; a draft's own goes now. */
  async function remove(actor, appId, key, txOptions) {
    await ensureDraft(actor, appId, txOptions);
    const rows = await appScripts.lockWhere({ appId, key }, txOptions);
    const live = rows.find((row) => !row.draft);
    const drafted = rows.find((row) => row.draft);
    if (live && drafted) await appScripts.patch(drafted.id, { removed: true }, { ...txOptions, returning: "none" });
    else if (live) await appScripts.create({ ...live, id: newId("s"), draft: true, removed: true, nextRunAt: null, cursor: null }, { ...txOptions, returning: "none" });
    else if (drafted) await appScripts.delete(drafted.id, { ...txOptions, returning: "none" });
  }

  /**
   * Live rows made like each of `scripts` (`{ key, content, id? }`: a script's own content, a draft's or a version's), in
   * the caller's transaction, whose app's live rows `live` holds by key, locked: each one there changed, each new one made
   * (taking `id` when given: a draft's first publish keeps its id). A job runs on from where its live one was, or, new or
   * watching anew, from the change horizon now, read once. Each names who made it live (`publishedBy`, publisherOf). A few
   * statements however many scripts.
   */
  async function makeLive(appId, scripts, live, publishedBy, txOptions) {
    const job = (content) => content.kind === "job";
    const watchingAnew = (key, content) =>
      job(content) && content.settings?.watch && !(live.get(key)?.settings?.watch && live.get(key).cursor);
    const horizon = scripts.some(({ key, content }) => watchingAnew(key, content)) ? await appScripts.changeHorizon(txOptions) : null;
    const patches = [];
    const made = [];
    // A job on the home's time zone is timed in it (D-308).
    const homeZoneOf = () => homeZone.zoneOf(txOptions);
    for (const { key, content, id = null } of scripts) {
      const before = live.get(key);
      const watching = job(content) && content.settings?.watch;
      const fields = {
        ...content,
        createdBy: { ...(content.createdBy ?? {}), publishedBy },
        nextRunAt: job(content) && content.settings?.every ? (await nextSlotOf(content.settings, homeZoneOf)).toISOString() : null,
        cursor: watching ? (watchingAnew(key, content) ? horizon : before.cursor) : null,
        // A draft's version is the one it was saved as; a restored script's, the live one's next.
        version: content.version ?? (before ? before.version + 1 : 1)
      };
      if (before) patches.push({ id: before.id, ...fields });
      else made.push({ id: id || newId("s"), appId, key, draft: false, removed: false, ...fields });
    }
    if (patches.length) await appScripts.patchMany(patches, { ...txOptions, returning: "none" });
    if (made.length) await appScripts.createMany(made, { ...txOptions, returning: "none" });
  }

  /** The app's live rows, locked in the caller's transaction, by key. */
  const lockedLive = async (appId, txOptions) =>
    new Map((await appScripts.lockWhere({ appId, draft: false }, { ...txOptions, fields: ["id", "key", "version", "cursor", "settings"] })).map((row) => [row.key, row]));

  /**
   * The draft's scripts made live (publish, in its transaction): each draft row's content onto the live row, or the live
   * row taken away for a removed one, the draft rows gone. Answers the live scripts as they now are, for the version. A
   * few statements however many scripts the draft changed. `publishedBy`: publisherOf's.
   */
  async function publish(appId, publishedBy, txOptions) {
    const drafts = await appScripts.lockWhere({ appId, draft: true }, txOptions);
    if (!drafts.length) return liveScripts(appId, txOptions);
    const live = await lockedLive(appId, txOptions);
    const removed = drafts.filter((draft) => draft.removed).map((draft) => live.get(draft.key)?.id).filter(Boolean);
    await appScripts.deleteWhere({ id: [...drafts.map((draft) => draft.id), ...removed] }, { ...txOptions, returning: "none" });
    const kept = drafts.filter((draft) => !draft.removed);
    const made = kept.map((draft) => ({ key: draft.key, content: { ...contentOf(draft), version: draft.version }, id: draft.id }));
    await makeLive(appId, made, live, publishedBy, txOptions);
    return liveScripts(appId, txOptions);
  }

  /** The app's live scripts, as a version keeps them: key and content. */
  async function liveScripts(appId, txOptions) {
    const live = await appScripts.queryAll({ filters: { appId, draft: false }, sort: ["key"] }, txOptions);
    return live.map((row) => ({ key: row.key, ...contentOf(row) }));
  }

  /**
   * A version's scripts made live again (restore, in its transaction): each one's content onto its live row, and the live
   * scripts it didn't have taken away. A version from before scripts had drafts (null) leaves them as they are.
   * `publishedBy`: publisherOf's.
   */
  async function restore(appId, scripts, publishedBy, txOptions) {
    if (!Array.isArray(scripts)) return liveScripts(appId, txOptions);
    const keep = new Set(scripts.map((script) => script.key));
    const live = await lockedLive(appId, txOptions);
    const gone = [...live.values()].filter((row) => !keep.has(row.key)).map((row) => row.id);
    if (gone.length) await appScripts.deleteWhere({ id: gone }, { ...txOptions, returning: "none" });
    await makeLive(appId, scripts.map((script) => ({ key: script.key, content: contentOf(script) })), live, publishedBy, txOptions);
    return liveScripts(appId, txOptions);
  }

  /**
   * The rules matching `filters` a save runs (`ctx`, the data gate's): the live ones; in a draft's preview, its app's
   * draft's rules in place of that app's live ones. In key order. Read once an operation (operationMemo.js).
   */
  function rules(ctx, filters) {
    return remembered(ctx.memo, `rules:${ctx.practice ? ctx.via?.appId ?? "" : ""}:${JSON.stringify(filters)}`, () => rulesNow(ctx, filters));
  }

  async function rulesNow(ctx, filters) {
    const live = await appScripts.queryAll({ filters: { ...filters, draft: false }, sort: ["key"] }, passedOn(ctx.options));
    const appId = ctx.practice ? ctx.via?.appId : null;
    if (!appId) return live;
    const drafted = await appScripts.queryAll({ filters: { ...filters, appId }, sort: ["key"] }, passedOn(ctx.options));
    return [...live.filter((row) => row.appId !== appId), ...asDrafted(drafted)].sort((a, b) => a.key.localeCompare(b.key));
  }

  return Object.freeze({
    ensureDraft,
    rules,
    save,
    saveAll,
    remove,
    publish,
    restore,
    liveScripts
  });
}
