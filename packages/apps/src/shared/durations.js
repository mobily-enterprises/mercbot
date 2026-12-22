// Duration and time-of-day fields (D-334), typed and shown as people say them. A duration is a length of time stored in
// whole minutes, so lists sort and filter by it and formulas add it up: typed "90", "1:30", "1h30", "1 h 30 m" or
// "1 hour 30 minutes", and shown "1 h 30 m". A time is a time of day stored as "HH:MM", which sorts and compares as
// text in the order of the day: typed "14:30", "9:05", "9.05", "9" or "2:30 pm", and shown as stored, "14:30".

const HOURS_MINUTES = /^(\d+):([0-5]\d)$/u;
// "1h30", "1h30m", "2h", "45m", with the words for hours and minutes made "h" and "m" first.
const IN_UNITS = /^(?:(\d+)h)?(?:(\d+)m?)?$/u;
const HOUR_WORDS = /hours?|hrs?/gu;
const MINUTE_WORDS = /minutes?|mins?/gu;
// "14:30", "9.05", "14:30:00" (a time input's seconds, dropped), "9", and each with am or pm.
const CLOCK = /^(\d{1,2})(?:[:.]([0-5]\d)(?::[0-5]\d)?)?(am|pm)?$/u;

const pad = (number) => String(number).padStart(2, "0");

/**
 * A duration as minutes, from a number of minutes or the words someone typed ("1h30", "90", "1:30", "1 h 30 m"), or
 * null when it isn't one: a part of a minute, below 0, or other words.
 * @param {unknown} value
 */
export function durationMinutes(value) {
  if (typeof value === "number") return Number.isSafeInteger(value) && value >= 0 ? value + 0 : null;
  const text = String(value ?? "").toLowerCase().replace(HOUR_WORDS, "h").replace(MINUTE_WORDS, "m").replace(/\s+/gu, "");
  if (!text) return null;
  let minutes = null;
  if (/^\d+$/u.test(text)) minutes = Number(text);
  const clock = HOURS_MINUTES.exec(text);
  if (clock) minutes = Number(clock[1]) * 60 + Number(clock[2]);
  const units = minutes === null && /[hm]/u.test(text) ? IN_UNITS.exec(text) : null;
  // A bare number after hours is minutes ("1h30"); without hours it needs its "m" ("45m"), else it is plain minutes.
  if (units && (units[1] !== undefined || text.endsWith("m"))) minutes = Number(units[1] ?? 0) * 60 + Number(units[2] ?? 0);
  return minutes !== null && Number.isSafeInteger(minutes) ? minutes : null;
}

/** A duration's minutes as people say them: "1 h 30 m", "45 m", "2 h", "0 m". */
export function durationText(minutes) {
  const whole = Math.max(0, Math.round(Number(minutes) || 0));
  const hours = Math.floor(whole / 60);
  const rest = whole % 60;
  if (!hours) return `${rest} m`;
  return rest ? `${hours} h ${rest} m` : `${hours} h`;
}

/**
 * A time of day as "HH:MM", from what someone typed ("14:30", "9:05", "9.05", "9", "2:30 pm", "12 am") or a time
 * input's "14:30:00", or null when it isn't one.
 * @param {unknown} value
 */
export function timeOfDay(value) {
  const match = CLOCK.exec(String(value ?? "").toLowerCase().replace(/\s+/gu, "").replace(/([ap])\.?m\.?$/u, "$1m"));
  if (!match) return null;
  let hours = Number(match[1]);
  const minutes = Number(match[2] ?? 0);
  if (match[3]) {
    if (hours < 1 || hours > 12) return null;
    hours = (hours % 12) + (match[3] === "pm" ? 12 : 0);
  }
  return hours < 24 ? `${pad(hours)}:${pad(minutes)}` : null;
}

/** Why a typed duration or time can't be kept, as a form says it under the field, or "" when it can (or is empty). */
export function typedTimeProblem(field, value) {
  if (value === null || value === undefined || value === "") return "";
  if (field?.type === "duration" && durationMinutes(value) === null) return "Enter a duration like 1h30, 90 or 1:30";
  if (field?.type === "time" && timeOfDay(value) === null) return "Enter a time like 14:30";
  return "";
}
