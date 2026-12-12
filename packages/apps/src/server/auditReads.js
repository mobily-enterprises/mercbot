import { dayStart, zoneInUse } from "./homeZone.js";
import { GateError, pageBefore } from "./validate.js";
import { refuse } from "./visitorAccess.js";

// The Activity filter's actors: every person, bot and script of a home that changed something.
const ACTORS_MAX = 1000;

/**
 * A home's audit trail as the Data tab's Activity reads it: entries by table, app, person and day, and everyone who
 * changed something. A visitor's ctx is refused, as for every read of the trail.
 * @param {object} dependencies
 * @param {import("@jskit-ai/resource-runtime/server/types").ResourceHandle} dependencies.auditEvents
 * @param {{ nextActor: (afterId: string | null, options: object) => Promise<object | null> }} dependencies.repository
 * @param {(ctx: object, entries: object[]) => Promise<object[]>} [dependencies.masked] the entries as the reader may see them
 * @param {{ activeIds: Function, names: Function }} dependencies.people the home's members and their names, as a page's
 *   person fields read back (recordChecks.js labelPeople)
 * @param {{ loadTables: (options: object) => Promise<object[]> }} dependencies.registry the home's tables: which fields
 *   hold people
 */
export function createAuditReads({
  auditEvents,
  repository,
  people,
  registry,
  masked = async (_ctx, entries) => entries
}) {
  /** The newest audit entries the filters select, up to `limit`: one page. */
  async function newestAudits(filters, limit, options) {
    return (await auditEvents.query({ filters, sort: ["-id"], page: { size: limit } }, options)).records;
  }

  /**
   * The Activity tab's entries with each person field's values in their changes as { id, label }, as a page reads them
   * back (recordChecks.js labelPeople): one read of names and one of who's in the home, whatever the entries, none when
   * no change holds a person. The home's tables (cached) say which fields hold people, removed ones too.
   */
  async function nameActivity(ctx, entries) {
    const tables = await registry.loadTables(ctx.options);
    const personIds = (table) => table.fields.filter((field) => field.type === "person").map((field) => field.id);
    const personFields = new Map(tables.map((table) => [table.id, new Set(personIds(table))]));
    const personChanges = (entry) =>
      Object.entries(entry.changes || {}).filter(([fieldId]) => personFields.get(entry.tableId)?.has(fieldId));
    const plain = (value) => (value && typeof value !== "object" ? String(value) : null);
    const values = entries.flatMap((entry) => personChanges(entry).flatMap(([, pair]) => [pair].flat().map(plain)));
    const ids = [...new Set(values.filter(Boolean))];
    if (!ids.length) return entries;
    const named = await people.names(ids, ctx.options);
    const current = new Set((await people.activeIds(ctx.options)).map(String));
    const label = (value) => {
      const id = plain(value);
      if (!id) return value;
      return { id, label: current.has(id) ? (named.get(id) ?? "Someone") : "Former member" };
    };
    return entries.map((entry) => {
      const changed = personChanges(entry);
      if (!changed.length) return entry;
      const labelled = changed.map(([fieldId, pair]) => [fieldId, Array.isArray(pair) ? pair.map(label) : label(pair)]);
      return { ...entry, changes: { ...entry.changes, ...Object.fromEntries(labelled) } };
    });
  }

  /** The day after a "YYYY-MM-DD" day. */
  const nextDay = (day) => new Date(Date.parse(`${day}T00:00:00Z`) + 86400000).toISOString().slice(0, 10);

  /**
   * The audit trail of a home, newest first, by table, app or person; `before` pages by id. From and To are whole days
   * in the home's time zone (D-140), the one the call runs in: the runtime runs the Activity read in its home's zone
   * (appsRuntime.js zoned). To runs to its next midnight there.
   */
  async function activity(ctx, { table = null, app = null, actor = null, from = null, to = null, before = null, limit = 50 } = {}) {
    refuse(ctx);
    const older = pageBefore(before, "a change");
    for (const day of [from, to].filter(Boolean)) {
      if (!/^\d{4}-\d{2}-\d{2}$/u.test(String(day)) || Number.isNaN(Date.parse(`${day}T00:00:00Z`))) {
        throw new GateError(400, `"${day}" isn't a day such as 2026-12-01.`, { code: "apps_activity_day_invalid", params: { day: String(day) } });
      }
    }
    const zone = zoneInUse();
    const filters = {
      ...(table ? { tableId: table } : {}),
      ...(app ? { viaApp: String(app) } : {}),
      ...(actor ? { actorId: String(actor) } : {}),
      ...(from ? { atFrom: dayStart(from, zone).toISOString() } : {}),
      ...(to ? { atBefore: dayStart(nextDay(to), zone).toISOString() } : {}),
      ...(older ? { beforeId: older } : {})
    };
    const entries = (await newestAudits(filters, Math.min(Number(limit) || 50, 200), ctx.options)).map((entry) => ({
      id: String(entry.id),
      at: entry.at,
      actor: entry.actor,
      via: entry.via,
      tableId: entry.tableId,
      recordId: entry.recordId,
      action: entry.action,
      changes: entry.changes
    }));
    return nameActivity(ctx, await masked(ctx, entries));
  }

  /**
   * Everyone and every bot that has changed something in this home, for the Activity filter: one
   * entry per actor id, with the type and name of their latest entry. A loose index scan over
   * ix_audit_events_actor (workspace_id, actor id, id desc): each step reads the first entry past the
   * previous actor in the index's own order, which is the next actor's latest, so the cost grows with
   * the number of actors, not with the home's history. Asking for "the latest entry of actor X" apart
   * instead lets the planner walk the home's entries newest first until it meets X, which for someone
   * who changed something long ago is the whole history.
   */
  async function actors(ctx) {
    return (await actorsListed(ctx)).actors;
  }

  /**
   * As actors() reads them, with `more` when there were more than ACTORS_MAX: the filter lists the first ones and says so
   * (its step past the last one listed finds another).
   */
  async function actorsListed(ctx) {
    refuse(ctx);
    const found = [];
    // One statement per actor, the loose index scan's steps (nextActor).
    let actor = await repository.nextActor(null, ctx.options);
    for (; actor && found.length < ACTORS_MAX; actor = await repository.nextActor(String(actor.id), ctx.options)) {
      found.push({ id: String(actor.id), type: actor.type ?? null, name: actor.name ?? null });
    }
    return { actors: found, more: Boolean(actor) };
  }

  return Object.freeze({
    newestAudits,
    activity,
    actors,
    actorsListed
  });
}
