import os from "node:os";
import { claimJob, hourOf } from "./jobs.js";

// The re-seal upkeep of the sealed values (sealedValues.js): every value of every sealed column its owners added
// (sealedColumns.js) sealed again as the keeper in use seals now, so values sealed before (under MERCBOT_VAULT_KEY,
// unbound) are bound to their rows, values another keeper locked move to the keeper in use (OpenBao, once given), and
// values locked under an older version of its key (rotated since) are locked again under the newest. A pass walks the
// columns in turn, a batch of rows at a time (one read, and one write of the values that change), at most BATCHES batches
// an hour on the one web server that claims the hour (usage_jobs), each hour going on where the last stopped, on
// whichever server ran it (D-15). Once a pass has walked every column it isn't walked again until the keeper in use, its
// newest version, or the columns change, so an upkeep with nothing to do reads one row. A value that doesn't open on its
// row is left as it is, named in the log by its column and row alone; the keeper's own failure stops the upkeep where
// it was, until the next hour. Values already current are only read, so stopping and starting again is always safe.

/** Rows one batch reads, and the batches one hour's upkeep runs at most. */
const BATCH = 100;
const BATCHES = 20;
/** The upkeep's job in usage_jobs, claimed for each hour ("YYYYMMDDHH"), and how long a claim's row is kept. */
const UPKEEP_JOB = "sealed-values";
const CLAIMS_KEPT_MS = 24 * 60 * 60 * 1000;

/**
 * Where a pass is: the column and the last row it read there (null between passes), what the values were being sealed
 * under when it started (`passFor`), and what the last whole pass sealed them under (`doneFor`).
 * @typedef {{ position: { column: string, after: string | null } | null, passFor: string | null, doneFor: string | null }} PassState
 */

/** A pass's state as kept with a claim's details, anything else read as none. */
function stateOf(details) {
  const kept = details && typeof details === "object" ? details : {};
  const position = kept.position && typeof kept.position.column === "string"
    ? { column: kept.position.column, after: kept.position.after == null ? null : String(kept.position.after) }
    : null;
  const text = (value) => (typeof value === "string" ? value : null);
  return { position, passFor: text(kept.passFor), doneFor: text(kept.doneFor) };
}

/**
 * @param {object} dependencies
 * @param {Omit<import("./types.js").SealedValues, "addColumn">} dependencies.sealedValues
 * @param {any} dependencies.usageJobs the account's usage_jobs handle
 * @param {(reason: string) => any} dependencies.systemContext
 * @param {() => number} [dependencies.now]
 * @param {string} [dependencies.server] who this server is, in the upkeep's claim
 */
export function createSealedUpkeep({ sealedValues, usageJobs, systemContext, now = Date.now, server = `${os.hostname()}:${process.pid}`.slice(0, 120) }) {
  /** @type {Array<import("./types.js").SealedColumn>} */
  const columns = [];

  /** A sealed column to keep sealed as the keeper in use seals now: the owner's, made with sealedColumn. */
  function addColumn(column) {
    if (columns.some((known) => known.name === column.name)) throw new Error(`The sealed column ${column.name} is already added.`);
    columns.push(column);
  }

  /**
   * One run of a pass, from `position` (null: the first column's first row), at most BATCHES batches. Answers how many
   * values it sealed again and left, where it stopped (null once it walked the last column to its end), and whether the
   * keeper answered throughout.
   * @param {PassState["position"]} position
   */
  async function walk(position) {
    const done = { resealed: 0, left: 0, position, reached: true };
    const from = Math.max(0, columns.findIndex((column) => column.name === position?.column));
    let batches = 0;
    for (const column of columns.slice(from)) {
      let after = column.name === position?.column ? position.after : null;
      for (;;) {
        if (batches === BATCHES) {
          done.position = { column: column.name, after };
          return done;
        }
        batches += 1;
        const rows = await column.read(after, BATCH);
        const changes = [];
        for (const row of rows) {
          if (!row.sealed) continue;
          try {
            const sealed = await sealedValues.reseal(row.sealed, row.place, row.row);
            if (sealed) changes.push({ id: row.id, was: row.sealed, sealed });
          } catch (error) {
            if (error?.unreachable) {
              console.warn(`The key keeper isn't reachable (${error.message}); sealing values again stops here and tries again next time.`);
              done.position = { column: column.name, after };
              done.reached = false;
              done.resealed += await column.write(changes);
              return done;
            }
            console.warn(`A sealed value (${column.name}, row ${row.id}) can't be sealed again: ${error?.message || error} It's left as it is.`);
            done.left += 1;
          }
        }
        done.resealed += await column.write(changes);
        if (rows.length < BATCH) break;
        after = rows.at(-1).id;
      }
    }
    done.position = null;
    return done;
  }

  /** The last claim's pass state before `period`, on whichever web server ran it (D-15): one read of one row. */
  async function lastState(period, options) {
    const { records } = await usageJobs.query(
      { filters: { job: UPKEEP_JOB, periodBefore: period }, sort: ["-period"], page: { size: 1 }, fields: ["details"] },
      options
    );
    return stateOf(records[0]?.details);
  }

  /**
   * The hourly upkeep: claimed for its hour, so of the web servers whose upkeep comes in one hour one runs it and the
   * others skip (null). Goes on with the pass where the last hour's stopped, or starts one when what values are sealed
   * under (the keeper in use, its newest version, the columns) isn't what the last whole pass sealed them under. Answers
   * how many values it sealed again and left, or null without a keeper, a column or the hour.
   */
  async function upkeep() {
    if (!sealedValues.ready || !columns.length) return null;
    const at = new Date(now());
    const period = hourOf(at);
    const options = { context: systemContext("claim this hour's sealing again of the sealed values") };
    if (!(await claimJob({ jobs: usageJobs, job: UPKEEP_JOB, period, server, at, options }))) return null;
    await usageJobs.deleteWhere({ job: UPKEEP_JOB, claimedBefore: new Date(at.getTime() - CLAIMS_KEPT_MS).toISOString() }, { ...options, returning: "count" });
    const state = await lastState(period, options);
    const done = { resealed: 0, left: 0 };
    try {
      let target;
      try {
        target = `${await sealedValues.current()} ${columns.map((column) => column.name).join(",")}`;
      } catch (error) {
        console.warn(`The key keeper isn't reachable (${error?.message || error}); sealing values again tries again next time.`);
        return done;
      }
      if (!state.position && state.doneFor === target) return done;
      if (!state.position) state.passFor = target;
      const run = await walk(state.position);
      Object.assign(done, { resealed: run.resealed, left: run.left });
      state.position = run.position;
      if (!run.position) state.doneFor = state.passFor;
      return done;
    } finally {
      await usageJobs.patchWhere({ job: UPKEEP_JOB, period }, { details: state }, { ...options, returning: "count" });
    }
  }

  return Object.freeze({
    addColumn,
    upkeep
  });
}
