import { isFormula } from "./formulas.js";

// A timer part (D-334): it counts up from a moment (`from`, such as "=row.started") or down to one (`to`, such as
// "=row.ends"), and holds still at `stop` once that has a moment. The screen ticks it once a second while it is shown
// (AppTimer.vue), asking the server nothing; a tryout tells what it shows at the moment it's tried (trial.js). Start and
// Stop are the app's own buttons, setting the record's moments with now().

/** A timer's settings, as the save check's catalogue lists them. */
export const TIMER_SETTINGS = Object.freeze(["from", "to", "stop", "label"]);

// A moment written out, as a datetime field keeps one: a date, then its time.
const WRITTEN_MOMENT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/u;
const EXAMPLES = { from: "=row.started", to: "=row.ends", stop: "=row.stopped" };

/** A moment a timer reads (an ISO date and time, as a datetime field keeps it) in milliseconds, or null when it has none. */
function momentOf(value) {
  if (typeof value !== "string" || !value) return null;
  const moment = Date.parse(value);
  return Number.isNaN(moment) ? null : moment;
}

/**
 * What a timer shows at `now` (milliseconds), from its moments as they work out: whether it counts up or down, its
 * whole seconds, and its state: "running" while it still counts, "stopped" at its stop, "not started" with no moment
 * to count from or to yet, and "done" for a countdown that has reached its moment.
 * @param {{ from?: unknown, to?: unknown, stop?: unknown, down: boolean }} moments
 * @param {number} now
 */
export function timerReading({ from, to, stop, down }, now) {
  const counts = down ? "down" : "up";
  const start = momentOf(down ? to : from);
  if (start === null) return { counts, seconds: 0, state: "not started" };
  const stopped = momentOf(stop);
  const end = stopped ?? now;
  const seconds = down ? Math.max(0, Math.ceil((start - end) / 1000)) : Math.max(0, Math.floor((end - start) / 1000));
  if (stopped !== null) return { counts, seconds, state: "stopped" };
  return { counts, seconds, state: down && seconds === 0 ? "done" : "running" };
}

/** A timer's seconds as a clock writes them: "1:05" under an hour, "1:02:03" past one. */
export function timerWords(seconds) {
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const rest = String(seconds % 60).padStart(2, "0");
  return hours ? `${hours}:${String(minutes).padStart(2, "0")}:${rest}` : `${minutes}:${rest}`;
}

/** A timer counts up from one moment or down to one, each a formula or a moment written out; its stop alike. */
export function checkTimer(path, node, report) {
  if (node.from === undefined && node.to === undefined) {
    report(path, 'a timer counts up from a moment or down to one: { "type": "timer", "from": "=row.started" } or { "type": "timer", "to": "=row.ends" }.');
  }
  if (node.from !== undefined && node.to !== undefined) report(path, "a timer counts up from a moment or down to one, not both: give it from or to.");
  for (const key of ["from", "to", "stop"]) {
    const value = node[key];
    if (value === undefined || isFormula(value) || (typeof value === "string" && WRITTEN_MOMENT.test(value) && momentOf(value) !== null)) continue;
    report(`${path}.${key}`, `is a moment: a formula giving one, such as "${EXAMPLES[key]}", or a date and time written as 2026-12-24T18:00:00Z.`);
  }
}
