// readable-check: allow no-transaction-reader - infrastructure: the overlap check takes its lock and reads the live records in the AnyAPI write's own transaction (the audit_events handle's), as the data gate writes
// readable-check: allow sql-literal - infrastructure: a write's groups are locked in one pg_advisory_xact_lock statement over their list (unnest), in their order, which no table resource sends; it reads no rows
import { noOverlapOf } from "../shared/noOverlap.js";
import { ownerFieldOf } from "../shared/tableAccess.js";
import { OBSOLETE } from "./anyapi.js";
import { homeIdOf } from "./callOptions.js";
import { zoneInUse } from "./homeZone.js";
import { GateError } from "./validate.js";

// A table that refuses overlapping time ranges within a group (D-334, shared/noOverlap.js), kept by the data gate on
// every write that makes, changes or brings back records, in the write's own transaction: the rows are first held
// against each other, then the table and each group they're in are locked (a transaction-level advisory lock, so a
// second save at once, on this server or another, waits until the first commits), then a live record whose range
// overlaps is looked for in the query, and only then is the write made. A row without a start, an end or a group is in
// no range and isn't held. On a personal table (D-145) each person's records are a group of their own.

// The rows one read looks for overlaps of, each its own part of the read's where.
const ROWS_A_READ = 100;
// The ids one part of a read's where leaves out (sqlPlan.js takes at most 100 in an `id in`).
const IDS_A_PART = 100;

const filled = (value) => value !== null && value !== undefined && value !== "";
/** A range's end as milliseconds: a date is its UTC midnight, as it's stored. */
const momentOf = (value) => (value instanceof Date ? value.getTime() : Date.parse(String(value)));
/** A moment as the query compares it with the field's slot: a date's day, or a date and time's instant. */
const slotValue = (field, moment) => (field.type === "date" ? new Date(moment).toISOString().slice(0, 10) : new Date(moment).toISOString());

/** A moment's day ("2027-03-01"), its words ("1 Mar") and its time ("10:00") in `zone`. */
function partsIn(moment, zone) {
  const at = new Date(moment);
  return {
    day: new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" }).format(at),
    words: new Intl.DateTimeFormat("en-GB", { timeZone: zone, day: "numeric", month: "short" }).format(at),
    time: new Intl.DateTimeFormat("en-GB", { timeZone: zone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(at)
  };
}

/**
 * A range taken as the person reads it: dates as their days ("1 Mar–4 Mar"); dates and times in the home's zone, by their
 * times alone when they're on the day the refused row starts ("10:00–11:00"), else with their days.
 */
function rangeWords(setting, taken, refusedStart) {
  const [from, to] = [taken.from, taken.to];
  if (setting.start.type === "date") return `${partsIn(from, "UTC").words}–${partsIn(to, "UTC").words}`;
  const zone = zoneInUse();
  const [start, end, asked] = [partsIn(from, zone), partsIn(to, zone), partsIn(refusedStart, zone)];
  if (start.day !== end.day) return `${start.words} ${start.time} – ${end.words} ${end.time}`;
  return start.day === asked.day ? `${start.time}–${end.time}` : `${start.words} ${start.time}–${end.time}`;
}

/**
 * @param {object} dependencies
 * @param {(tableIdOrKey: string, options: object) => Promise<{ tables: object[] }>} dependencies.tableFor the home's
 *   tables, for a link group's records' titles
 * @param {{ names: (ids: string[], options: object) => Promise<Map<string, string>> }} dependencies.people the home's
 *   members, for a person group's name
 */
export function createOverlapChecks({ tableFor, people }) {
  /** The words a group's value is read by: a linked record's title, a member's name, or the value itself. */
  async function groupName(ctx, api, table, field, value, txOptions) {
    if (field.type === "person") return (await people.names([String(value)], ctx.options)).get(String(value)) ?? "Someone";
    if (field.type !== "link") return String(value);
    const { tables } = await tableFor(table.id, ctx.options);
    const target = tables.find((entry) => entry.id === field.options?.target);
    const params = { id: String(value), transaction: txOptions.trx };
    const record = target ? await api.resources[target.id].get(params, { includeObsolete: true }).catch(() => null) : null;
    return String((target?.titleFieldId && record?.[target.titleFieldId]) || "That one");
  }

  /** The refusal of `row`, whose range overlaps `taken` ({ from, to, group }), naming the group and the range. */
  async function refusal(ctx, api, table, setting, taken, row, txOptions) {
    const range = rangeWords(setting, taken, row.from);
    const group = setting.within ? await groupName(ctx, api, table, setting.within, taken.group, txOptions) : null;
    const message = group ? `${group} is already booked ${range}.` : `That's already booked ${range}.`;
    return new GateError(409, message, { code: "apps_overlap_taken", params: { group: group ?? "", range } });
  }

  /** The first two of `ranged` in one group whose ranges overlap, as [taken, row], or null: by start, a group at a time. */
  function overlapAmong(ranged) {
    for (const group of Map.groupBy(ranged, (row) => row.key).values()) {
      let latest = null;
      for (const row of group.toSorted((first, second) => first.from - second.from)) {
        if (latest && row.from < latest.to) return [latest, row];
        if (!latest || row.to > latest.to) latest = row;
      }
    }
    return null;
  }

  /** A read's where: a live record of one of `rows`' groups whose range overlaps the row's, and none of `own`. */
  function overlapWhere(setting, owner, rows, own) {
    const { start, end, within } = setting;
    const variables = {};
    const values = {};
    const given = (name, value) => {
      variables[name] = "dyn";
      values[name] = value;
      return name;
    };
    const compare = (field, op, value) => ({ kind: "compare", op, field: { name: field.id, lower: false }, value });
    const parts = rows.map((row, index) => ({
      kind: "and",
      items: [
        compare(start, "<", given(`to${index}`, slotValue(end, row.to))),
        compare(end, ">", given(`from${index}`, slotValue(start, row.from))),
        ...(within ? [compare(within, "=", given(`group${index}`, String(row.group)))] : []),
        ...(owner ? [compare(owner, "=", given(`owner${index}`, String(row.owner)))] : [])
      ]
    }));
    const left = [];
    for (let first = 0; first < own.length; first += IDS_A_PART) {
      left.push({ kind: "not", item: { kind: "in", field: { name: "id", lower: false }, value: given(`own${first}`, own.slice(first, first + IDS_A_PART)) } });
    }
    return { plan: { kind: "and", items: [{ kind: "or", items: parts }, ...left] }, variables, values };
  }

  /**
   * Refuses (409 apps_overlap_taken) a write of `rows` (records' values by field id as they'll be, each with its `id` when
   * it changes one) to `table` that would give two live records of one group overlapping ranges, in `txOptions`' own
   * transaction, before the write: its groups locked, then one read per ROWS_A_READ rows. `before` holds the records as
   * stored, by index: a row that keeps its record's range and group, live, isn't looked at again.
   */
  return async function checkOverlaps(ctx, api, table, rows, txOptions, before = []) {
    const setting = noOverlapOf(table);
    if (!setting || !rows.length) return;
    const owner = ownerFieldOf(table);
    const fields = [setting.start, setting.end, setting.within, owner].filter(Boolean);
    const stays = (row, index) =>
      before[index] && !before[index][OBSOLETE] && fields.every((field) => String(before[index][field.id] ?? "") === String(row[field.id] ?? ""));
    const ranged = rows.flatMap((row, index) => {
      const [group, from, to] = [setting.within ? row[setting.within.id] : "", momentOf(row[setting.start.id]), momentOf(row[setting.end.id])];
      const unranged = !filled(row[setting.start.id]) || !filled(row[setting.end.id]) || Number.isNaN(from) || Number.isNaN(to);
      if (unranged || (setting.within && !filled(group))) return [];
      const ownerOf = owner ? String(row[owner.id] ?? "") : "";
      return [{ id: row.id, group, owner: ownerOf, from, to, key: JSON.stringify([String(group), ownerOf]), moved: !stays(row, index) }];
    });
    const among = overlapAmong(ranged);
    if (among) throw await refusal(ctx, api, table, setting, among[0], among[1], txOptions);
    const moved = ranged.filter((row) => row.moved);
    if (!moved.length) return;
    // Each group's lock, in one order on every path, so two writes of several groups never wait on each other.
    const scope = JSON.stringify(["apps-overlap", homeIdOf(ctx.options), ctx.practice?.id ?? "", table.id]);
    const keys = [...new Set(moved.map((row) => row.key))].sort();
    const lock = "select pg_advisory_xact_lock(hashtext(?), hashtext(held.key)) from unnest(?::text[]) with ordinality as held(key, n) order by n";
    await txOptions.trx.raw(lock, [scope, keys]);
    const own = [...new Set(ranged.filter((row) => filled(row.id)).map((row) => String(row.id)))];
    for (let first = 0; first < moved.length; first += ROWS_A_READ) {
      const chunk = moved.slice(first, first + ROWS_A_READ);
      const where = overlapWhere(setting, owner, chunk, own);
      const params = { queryParams: { page: { size: 1 } }, transaction: txOptions.trx };
      const { data: [found] } = await api.resources[table.id].query(params, { where });
      if (!found) continue;
      const group = setting.within ? found[setting.within.id] : "";
      const taken = { from: momentOf(found[setting.start.id]), to: momentOf(found[setting.end.id]), group };
      const overlapping = (entry) => String(entry.group) === String(taken.group) && entry.from < taken.to && entry.to > taken.from;
      const row = chunk.find(overlapping) ?? chunk[0];
      throw await refusal(ctx, api, table, setting, taken, row, txOptions);
    }
  };
}
