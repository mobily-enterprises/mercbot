import { dayStart, zoneInUse } from "./homeZone.js";
import { GateError, pageBefore } from "./validate.js";
import { refuse } from "./visitorAccess.js";

// The Activity filter's actors: every person, bot and script of a home that changed something, the first 1,000 of them
// (the audit_events handle's page limit, tableResources.js queryMaxLimit).
const ACTORS_MAX = 1000;

/** A stored id as a string, or null for none (or an object, which no id is). */
const plain = (value) => (value && typeof value !== "object" ? String(value) : null);

/**
 * A home's audit trail as the Data tab's Activity reads it: entries by table, app, person and day, and everyone who
 * changed something. A visitor's ctx is refused, as for every read of the trail.
 * @param {object} dependencies
 * @param {import("@jskit-ai/resource-runtime/server/types").ResourceHandle} dependencies.auditEvents
 * @param {import("@jskit-ai/resource-runtime/server/types").ResourceHandle} dependencies.apps the home's apps, whose
 *   names say which app a script's change came through
 * @param {{ latestActors: (actorIds: string[], options: object) => Promise<object[]> }} dependencies.repository
 * @param {(ctx: object, entries: object[]) => Promise<object[]>} [dependencies.masked] the entries as the reader may see them
 * @param {{ activeIds: Function, names: Function }} dependencies.people the home's members and their names, as a page's
 *   person fields read back (recordChecks.js labelPeople)
 * @param {{ loadTables: (options: object) => Promise<object[]> }} dependencies.registry the home's tables: which fields
 *   hold people
 */
export function createAuditReads({
  auditEvents,
  apps,
  repository,
  people,
  registry,
  masked = async (_ctx, entries) => entries
}) {
  /** The newest audit entries the filters select, up to `limit`: one page. */
  async function newestAudits(filters, limit, options) {
    return (await auditEvents.query({ filters, sort: ["-id"], page: { size: limit } }, options)).records;
  }

  /** The person a bot's or script's change was made for (auditRow's via.person), or null. */
  const actingFor = (entry) => plain(entry.via?.person);
  /** The app a script's change came through, or null. */
  const scriptApp = (entry) => (entry.actor?.type === "script" ? plain(entry.via?.appId) : null);

  /**
   * The entries with who a bot's or script's change was for and the app a script's came through named on its `via`
   * (`personName`, "Someone" for a name not found; `appName`, null for an app not found), so a line says "Pat added it
   * (through Shopping)" rather than the script. `named` holds the people's names, read with the page's others; the
   * apps' are read here, in one read, only when a script made one.
   */
  async function namedVias(entries, named, options) {
    const appIds = [...new Set(entries.map(scriptApp).filter(Boolean))];
    const found = appIds.length ? await apps.queryAll({ filters: { id: appIds }, fields: ["name"] }, options) : [];
    const appNames = new Map(found.map((app) => [String(app.id), app.name]));
    return entries.map((entry) => {
      const person = actingFor(entry);
      const app = scriptApp(entry);
      if (!person && !app) return entry;
      const via = { ...entry.via, ...(person ? { personName: named.get(person) ?? "Someone" } : {}), ...(app ? { appName: appNames.get(app) ?? null } : {}) };
      return { ...entry, via };
    });
  }

  /** A record's history page, its bots' and scripts' changes named as namedVias says: one read of names at most. */
  async function nameHistory(ctx, entries) {
    const ids = [...new Set(entries.map(actingFor).filter(Boolean))];
    return namedVias(entries, ids.length ? await people.names(ids, ctx.options) : new Map(), ctx.options);
  }

  /**
   * The Activity tab's entries with each person field's values in their changes as { id, label }, as a page reads them
   * back (recordChecks.js labelPeople), and its bots' and scripts' changes named (namedVias): one read of names, and
   * one of who's in the home when a change holds a person, whatever the entries. The home's tables (cached) say which
   * fields hold people, removed ones too.
   */
  async function nameActivity(ctx, entries) {
    const tables = await registry.loadTables(ctx.options);
    const personIds = (table) => table.fields.filter((field) => field.type === "person").map((field) => field.id);
    const personFields = new Map(tables.map((table) => [table.id, new Set(personIds(table))]));
    const personChanges = (entry) =>
      Object.entries(entry.changes || {}).filter(([fieldId]) => personFields.get(entry.tableId)?.has(fieldId));
    // A field holding several (D-334) changes from one list of ids to another.
    const values = entries.flatMap((entry) => personChanges(entry).flatMap(([, pair]) => [pair].flat(2).map(plain))).filter(Boolean);
    const ids = [...new Set([...values, ...entries.map(actingFor).filter(Boolean)])];
    const named = ids.length ? await people.names(ids, ctx.options) : new Map();
    const vias = await namedVias(entries, named, ctx.options);
    if (!values.length) return vias;
    const current = new Set((await people.activeIds(ctx.options)).map(String));
    const label = (value) => {
      if (Array.isArray(value)) return value.map(label);
      const id = plain(value);
      if (!id) return value;
      return { id, label: current.has(id) ? (named.get(id) ?? "Someone") : "Former member" };
    };
    return vias.map((entry) => {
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
   * Everyone and every bot that has changed something in this home, for the Activity filter: one entry per actor id,
   * with the type and name of their latest entry.
   */
  async function actors(ctx) {
    return (await actorsListed(ctx)).actors;
  }

  /**
   * As actors() reads them, with `more` when there were more than ACTORS_MAX: the filter lists the first ones and says
   * so. Two statements however many actors: the handle's distinctValues lists the home's actor ids, ascending, in one
   * (each step a jump along ix_audit_events_actor_id), and their latest entries are read for their type and name in
   * another (repository.latestActors), each one step down ix_audit_events_actor, so neither grows with the home's history.
   */
  async function actorsListed(ctx) {
    refuse(ctx);
    const { values, more } = await auditEvents.distinctValues({ field: "actorId", limit: ACTORS_MAX }, ctx.options);
    const latest = new Map((await repository.latestActors(values, ctx.options)).map((actor) => [String(actor.id), actor]));
    const found = values.map((id) => ({ id, type: latest.get(id)?.type ?? null, name: latest.get(id)?.name ?? null }));
    return { actors: found, more };
  }

  return Object.freeze({
    newestAudits,
    nameHistory,
    activity,
    actors,
    actorsListed
  });
}
