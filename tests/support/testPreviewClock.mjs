import pg from "pg";
import { moduleClock } from "./moduleClock.mjs";

// A clock the browser tests move, for the timers one module of the Test Preview's server sets itself (moduleClock.mjs):
// its own pause, such as a move of a home's files waiting for saves still on their way through other servers' mounts
// (fileMoves.js, SETTLE_MS), passes in one step at its real length when a spec says so, never waited out in real time
// and never shortened by an option the product takes only for its tests. A spec says so on the Test Preview's own
// database (passTestPreviewTimeout), which it and the spec share; every other timer of the server runs as usual.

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
