import { Cron } from "croner";

// A routine's schedule is a five-field cron pattern in the person's time zone.
export const MIN_INTERVAL_MINUTES = 10;

export function validTimeZone(value) {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: value });
    return Boolean(value);
  } catch {
    return false;
  }
}

/** Returns a reason the schedule can't be used, or "" when it's fine. */
export function scheduleProblem(cron, timeZone) {
  if (String(cron).trim().split(/\s+/u).length !== 5) return "The cron pattern needs exactly five fields: minute hour day month weekday.";
  if (!validTimeZone(timeZone)) return `"${timeZone}" isn't a time zone name like Europe/London or UTC.`;
  let runs;
  try {
    runs = new Cron(cron, { timezone: timeZone }).nextRuns(4);
  } catch (error) {
    return `That cron pattern doesn't work: ${error.message}`;
  }
  if (!runs.length) return "That schedule never runs.";
  for (let index = 1; index < runs.length; index += 1) {
    if (runs[index] - runs[index - 1] < MIN_INTERVAL_MINUTES * 60000) return `Routines can run at most every ${MIN_INTERVAL_MINUTES} minutes.`;
  }
  // Then every run of its next CHECKED_DAYS, so two close runs anywhere in its week are found, whenever it's checked (a
  // pattern's first few runs can be ten minutes apart and its later ones one): at most the runs a ten-minute schedule
  // has in that time, past which some are closer than ten minutes anyway. Read in the server's own time zone, which
  // croner steps through some twenty times faster than a named one; the gaps between runs are the pattern's in any zone.
  const pattern = new Cron(cron);
  const first = pattern.nextRun();
  if (!first) return "";
  const until = first.getTime() + CHECKED_DAYS * 86400000;
  let previous = first;
  for (let count = 0; count < (CHECKED_DAYS * 1440) / MIN_INTERVAL_MINUTES + 1; count += 1) {
    const next = pattern.nextRun(previous);
    if (!next || next.getTime() > until) return "";
    if (next - previous < MIN_INTERVAL_MINUTES * 60000) return `Routines can run at most every ${MIN_INTERVAL_MINUTES} minutes.`;
    previous = next;
  }
  return `Routines can run at most every ${MIN_INTERVAL_MINUTES} minutes.`;
}

// How far ahead a schedule's runs are checked: a week and a day, so a weekly pattern's every run is.
const CHECKED_DAYS = 8;

/** The next run as the ISO time a routine stores, or null when the schedule has none. */
export function nextRunAt(cron, timeZone, after = new Date()) {
  return new Cron(cron, { timezone: timeZone }).nextRun(after)?.toISOString() ?? null;
}

/** The next run as a clock time with its time zone, e.g. "Monday, October 27 at 9:00 AM UTC". */
export function describeRun(date, timeZone) {
  // British English, as Mercbot writes (help/WRITING.md): "Saturday 24 October at 16:40 UTC".
  return new Intl.DateTimeFormat("en-GB", {
    timeZone,
    weekday: "long",
    month: "long",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short"
  }).format(new Date(date));
}
