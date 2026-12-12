import pg from "pg";
import { moduleClock } from "./moduleClock.mjs";

// A clock the browser tests move, for the timers one module of the Test Preview's server sets itself (moduleClock.mjs):
// its own pause, such as a move of a home's files waiting for saves still on their way through other servers' mounts
// (fileMoves.js, SETTLE_MS), passes in one step at its real length when a spec says so, never waited out in real time
// and never shortened by an option the product takes only for its tests. A spec says so on the Test Preview's own
// database (passTestPreviewTimeout), which it and the spec share; every other timer of the server runs as usual. The
// time a few files read is held the same way (setTestPreviewTime, below).

/** The Test Preview's channel for its clock, on its database. */
export const CLOCK_CHANNEL = "mercbot_test_clock";
/** The files' moves (packages/files/src/server/fileMoves.js), whose timers the Test Preview holds. */
export const FILE_MOVES = "files/src/server/fileMoves.js";

// moduleClock mocks through a test's context; the Test Preview's lasts as long as its process.
const forLife = { mock: { method: (object, name, implementation) => { object[name] = implementation; } } };

/**
 * In the Test Preview, before its server loads: holds `file`'s timers on a clock moved by what passTestPreviewTimeout
 * sends on `connection`'s database. The listening connection keeps nothing alive, so the server still drains and stops.
 * @param {string} file
 * @param {import("pg").ClientConfig} connection
 */
export async function holdTestPreviewTimers(file, connection) {
  const clock = moduleClock(forLife, file);
  const client = new pg.Client(connection);
  await client.connect();
  client.on("error", (error) => console.warn("The Test Preview's clock lost its database connection.", error?.message));
  client.on("notification", ({ payload }) => {
    const asked = JSON.parse(String(payload || "{}"));
    if (asked.file !== file) return;
    clock.passTimeout(Number(asked.ms)).catch((error) => console.warn(`The Test Preview's clock couldn't pass ${asked.ms} ms of ${file}.`, error?.message));
  });
  await client.query(`LISTEN ${CLOCK_CHANNEL}`);
  // Unreferenced once listening: before, nothing else may keep the process waiting for it (the server loads after).
  client.connection.stream.unref();
  return clock;
}

/**
 * From a spec: the Test Preview whose database `knex` is waits for `file`'s next pause to start, if none is waiting, then
 * moves its clock `ms` on, which ends a pause of that length.
 * @param {import("knex").Knex} knex
 * @param {string} file
 * @param {number} ms
 */
export async function passTestPreviewTimeout(knex, file, ms) {
  await knex.raw("select pg_notify(?, ?)", [CLOCK_CHANNEL, JSON.stringify({ file, ms })]);
}

// The time the Test Preview's server reads where a page shows it, held still at a moment a spec sets: the time since a
// chat's computer's start began (computerStarts.js, its `now`), and a home's apps' today (homeZone.js, a script's
// today(); formulas.js, today() and now() in formulas and filters). So a spec checks the exact "0:40" or an event on a
// fixed day, never a range around the real time. Only those files' own Date.now() and new Date() read it, and only
// while a spec holds it; every other reading of the time, theirs too otherwise, is the real one.

/** The files whose own reading of the time the Test Preview holds while a spec sets it. */
export const SERVER_TIME = Object.freeze(["computer/src/server/computerStarts.js", "apps/src/server/homeZone.js", "apps/src/shared/formulas.js"]);
const HELPER = import.meta.filename;
const RealDate = Date;
const realNow = Date.now;

/**
 * Before the server loads: `files`' own Date.now() and new Date() (the end of their paths, as a stack names them) read
 * `set(ms)`'s moment until `set(null)`. Date.now answers through this from now on (a module may keep it, as
 * computerStarts.js's `clock` does); the global Date is the stand-in only while a moment is held, so otherwise the
 * server meets Node's own.
 * @param {string[]} files
 */
export function heldTime(files) {
  let held = null;
  // The file that called: the first frame past this helper's own and Node's.
  const own = () => {
    const limit = Error.stackTraceLimit;
    Error.stackTraceLimit = 10;
    try {
      const first = String(new Error().stack).split("\n").slice(1).find((line) => !line.includes(HELPER) && !line.includes("node:") && !line.includes("<anonymous>"));
      return Boolean(first) && files.some((file) => first.includes(file));
    } finally {
      Error.stackTraceLimit = limit;
    }
  };
  const stand = new Proxy(RealDate, {
    construct(target, args, newTarget) {
      return Reflect.construct(target, !args.length && held !== null && own() ? [held] : args, newTarget === stand ? target : newTarget);
    }
  });
  RealDate.now = function now() {
    return held !== null && own() ? held : realNow();
  };
  return {
    /** Holds `files`' time at `ms` (milliseconds since 1970), or gives them the real time again (null). */
    set(ms) {
      held = ms === null ? null : Number(ms);
      globalThis.Date = held === null ? RealDate : stand;
    }
  };
}

/**
 * In the Test Preview, before its server loads: holds `files`' time (heldTime) at the moment setTestPreviewTime sends on
 * `connection`'s database. The listening connection keeps nothing alive, as holdTestPreviewTimers's.
 * @param {string[]} files
 * @param {import("pg").ClientConfig} connection
 */
export async function holdTestPreviewTime(files, connection) {
  const time = heldTime(files);
  const client = new pg.Client(connection);
  await client.connect();
  client.on("error", (error) => console.warn("The Test Preview's time lost its database connection.", error?.message));
  client.on("notification", ({ payload }) => {
    const asked = JSON.parse(String(payload || "{}"));
    if (!("time" in asked)) return;
    time.set(asked.time);
  });
  await client.query(`LISTEN ${CLOCK_CHANNEL}`);
  client.connection.stream.unref();
  return time;
}

/**
 * From a spec: the Test Preview whose database `knex` is reads `at` as the time where SERVER_TIME's files read it, or the
 * real time again (null), once its server hears the notice: within milliseconds, before a page the spec opens next
 * asks it anything.
 * @param {import("knex").Knex} knex
 * @param {Date | null} at
 */
export async function setTestPreviewTime(knex, at) {
  await knex.raw("select pg_notify(?, ?)", [CLOCK_CHANNEL, JSON.stringify({ time: at === null ? null : at.getTime() })]);
}
