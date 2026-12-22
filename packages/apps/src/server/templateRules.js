import { TABLE_CHECKS_MAX, calculate, cleanTableChecks, failedCheck, formulaValue, isCalculated, tableChecksByNames } from "../shared/index.js";
import { cleanNoOverlap, noOverlapOf } from "../shared/noOverlap.js";
import { ownerFieldOf } from "../shared/tableAccess.js";
import { togetherWords, uniqueTogetherByIds, uniqueTogetherByNames } from "../shared/uniqueTogether.js";
import { homeIdOf } from "./callOptions.js";
import { whereFor } from "./scriptChecks.js";

// A template's table rules brought to a home's table that was there before them (D-169's amendment of 2026-12-22, the
// owner): an update adds each of its checks across fields, fields unique together and no-overlap only when the home's
// live records already keep it, and its repeat always, as it refuses nothing. A rule they don't keep is left out of
// that home, named in words in the update's answer, and the update goes on. A rule the home set otherwise stays its own.

// The records a check the database can't work out is read against, a page at a time, and at most.
const PAGE = 500;
const READ_MOST = 5000;

/** "2 of its records already break it": a count of the table's records, as the left-out words say it. */
const ofItsRecords = (count, verb) => `${count} of its records already ${count === 1 ? verb.one : verb.many}`;

/**
 * How many of `table`'s live records `check` (by ids, cleaned) refuses: worked out in the database, one statement,
 * when its `when` is a filter it can run (scriptChecks.js whereFor); else read a page at a time, up to READ_MOST
 * records, and null past them, as too many to tell.
 */
async function breaking({ anyapi }, api, table, check, named) {
  let where = null;
  try {
    where = whereFor(table, named.when, {});
  } catch {
    where = null; // a calculated field the database doesn't work out: read the records instead
  }
  if (where) return (await anyapi.liveCounts(api, [table], new Map([[table.id, where]]))).get(table.id) ?? 0;
  const one = { ...table, options: { ...table.options, checks: [check] } };
  let count = 0;
  let after = null;
  for (let read = 0; read < READ_MOST; read += PAGE) {
    const page = { size: PAGE, ...(after ? { after: `id:${after}` } : {}) };
    const { data, meta } = await api.resources[table.id].query({ queryParams: { sort: ["id"], page } }, {});
    for (const row of data) {
      const record = { id: String(row.id) };
      for (const field of table.fields.filter((each) => !each.obsolete && !isCalculated(each))) {
        record[field.key] = formulaValue(field, row[field.id] ?? null);
      }
      if (failedCheck(one, calculate(table, record, { asFormulas: true }))) count += 1;
    }
    if (!meta?.pagination?.hasMore || !data.length) return count;
    after = String(data.at(-1).id);
  }
  return null;
}

/** The checks of `wanted` the home's `table` lacks, each with the words of one left out, kept or not. */
async function checksKept(parts, api, wanted, table) {
  const have = tableChecksByNames(table);
  const same = (check) => have.some((own) => own.when.trim() === check.when.trim() && own.message.trim() === check.message.trim());
  const kept = [];
  const left = [];
  for (const check of (wanted.checks || []).filter((each) => !same(each))) {
    const { checks, problem } = cleanTableChecks(table, [check]);
    const full = have.length + kept.length >= TABLE_CHECKS_MAX;
    const count = problem || full ? null : await breaking(parts, api, table, checks[0], check);
    if (count === 0) {
      kept.push(check);
      continue;
    }
    const why = problem
      ? `as ${problem}`
      : full
        ? `as a table holds at most ${TABLE_CHECKS_MAX} checks`
        : count === null ? "as it has too many records to check them all" : `as ${ofItsRecords(count, { one: "breaks it", many: "break it" })}`;
    left.push(`the check "${check.message}" wasn't added, ${why}.`);
  }
  return { checks: kept.length ? [...have, ...kept] : null, left };
}

/**
 * Brings `wanted`'s table rules (a template's table) to the home's `table` (as the registry gives it, fields complete),
 * through the registry's own changes, each audited: its checks across fields (changeTableChecks), its fields unique
 * together (changeUniqueTogether), its no-overlap (changeNoOverlap) and its repeat (changeRepeat). Answers the words
 * of each rule left out, "Room bookings: the rule that …", for the update's answer.
 * @param {{ registry: object, anyapi: object }} parts
 * @param {{ actor: object, options: object }} ctx
 * @param {object} wanted the template's table
 * @param {object} table the home's
 */
export async function bringTableRules(parts, { actor, options }, wanted, table) {
  const { registry, anyapi } = parts;
  if (!wanted.checks?.length && !wanted.unique?.length && !wanted.noOverlap && !wanted.repeat) return [];
  const api = await anyapi.instanceFor(homeIdOf(options), await registry.loadTables(options));
  const left = [];
  const name = table.label || table.key;
  if (wanted.checks?.length) {
    const { checks, left: unkept } = await checksKept(parts, api, wanted, table);
    left.push(...unkept);
    if (checks) await registry.changeTableChecks(actor, table.id, checks, options);
  }
  if (wanted.unique?.length) left.push(...(await uniqueKept(registry, { actor, options }, wanted, table)));
  if (wanted.noOverlap && !noOverlapOf(table)) {
    const { noOverlap, problem } = cleanNoOverlap(table, wanted.noOverlap);
    const setting = noOverlap && noOverlapOf({ ...table, options: { ...table.options, noOverlap } });
    const count = setting ? await anyapi.overlapping(api, table, setting, { owner: ownerFieldOf(table)?.id ?? null }) : null;
    if (count === 0) await registry.changeNoOverlap(actor, table.id, wanted.noOverlap, options);
    else left.push(`the rule that its records don't overlap wasn't added, as ${problem || ofItsRecords(count, { one: "overlaps another", many: "overlap" })}.`);
  }
  if (wanted.repeat && !table.repeat) {
    await registry.changeRepeat(actor, table.id, wanted.repeat, options).catch((error) => {
      if (error?.code !== "apps_table_repeat_invalid") throw error;
      left.push(`its repeat wasn't added, as ${error.params.problem}`);
    });
  }
  return left.map((words) => `${name}: ${words}`);
}

/** The fields `wanted` makes unique together that the home's `table` doesn't, each added while no two records share them. */
async function uniqueKept(registry, { actor, options }, wanted, table) {
  const own = uniqueTogetherByNames(table) ?? [];
  const sameList = (one, other) => one.length === other.length && one.every((key) => other.includes(key));
  const left = [];
  let lists = own;
  for (const list of wanted.unique.filter((each) => !own.some((mine) => sameList(mine, each)))) {
    const { unique, problem } = uniqueTogetherByIds([list], table.fields);
    const words = unique ? togetherWords(unique[0].map((id) => table.fields.find((field) => field.id === id))) : list.join(", ");
    const refusal = problem
      ? { params: { count: null }, problem }
      : await registry.changeUniqueTogether(actor, table.id, [...lists, list], options).then(() => null, (error) => {
        if (error?.code !== "apps_unique_together_shared") throw error;
        return error;
      });
    if (!refusal) {
      lists = [...lists, list];
      continue;
    }
    const why = refusal.problem ? `as ${refusal.problem}` : `as ${ofItsRecords(refusal.params.count, { one: "shares them", many: "share them" })}`;
    left.push(`the rule that ${words} are unique together wasn't added, ${why}.`);
  }
  return left;
}
