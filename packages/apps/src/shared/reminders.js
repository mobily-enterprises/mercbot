// A date-and-time field's reminder (D-334): its `remind` option, { who, before, text? }, says who is reminded ("members",
// everyone in the home, or a person field of the record, stored by its id and shown by its key) and how long before the
// field's moment ("15m", "1h", "1d": a number of minutes, hours or days, at most REMIND_MOST_DAYS days), with words of
// the app's own for the notice if it gives them. The platform sends it once (server/reminders.js).

/** Who a reminder reaches when it isn't a person field of the record: everyone in the home. */
export const REMIND_MEMBERS = "members";
/** The longest lead, in days, and the longest words of a reminder's own. */
export const REMIND_MOST_DAYS = 30;
export const REMIND_TEXT_MAX = 200;

const LEAD = /^(\d{1,5})([mhd])$/u;
const UNIT_MS = Object.freeze({ m: 60_000, h: 3_600_000, d: 86_400_000 });
const UNIT_WORDS = Object.freeze({ m: "minute", h: "hour", d: "day" });

/** A reminder's lead ("1h") in milliseconds, or null when it isn't one a field may have. */
export function remindLead(before) {
  const [, count, unit] = LEAD.exec(String(before ?? "")) || [];
  if (!unit) return null;
  const ms = Number(count) * UNIT_MS[unit];
  return ms <= REMIND_MOST_DAYS * UNIT_MS.d ? ms : null;
}

/**
 * A reminder as given, cleaned: `{ remind }`, its `who` as given (the registry stores a person field by id), or
 * `{ problem }` in words for the field's refusal.
 * @param {unknown} given
 */
export function cleanRemind(given) {
  if (!given || typeof given !== "object" || Array.isArray(given)) {
    return { problem: "has a reminder that is { \"who\", \"before\", \"text\"? }." };
  }
  const who = String(given.who ?? "").trim();
  if (!who) return { problem: "has a reminder that says who it reminds: \"members\" or a person field of the table." };
  const before = String(given.before ?? "").trim();
  if (remindLead(before) === null) {
    return { problem: `reminds a number of minutes, hours or days before ("15m", "1h", "1d"), at most ${REMIND_MOST_DAYS} days.` };
  }
  const text = String(given.text ?? "").trim();
  if (text.length > REMIND_TEXT_MAX) return { problem: `has a reminder's words of at most ${REMIND_TEXT_MAX} characters.` };
  return { remind: { who, before, ...(text ? { text } : {}) } };
}

/** A table's live date-and-time fields that remind. */
export const remindingFields = (table) =>
  (table?.fields || []).filter((field) => !field.obsolete && field.type === "datetime" && field.options?.remind);

/** A stored reminder with its person field by key, as a browser or a bot reads it; "members" as it is. */
export function remindByNames(table, remind) {
  if (!remind || remind.who === REMIND_MEMBERS) return remind;
  const person = (table?.fields || []).find((field) => field.id === remind.who);
  return { ...remind, who: person?.key ?? remind.who };
}

/**
 * A reminder in words, its person field (by key or id among `table`'s) named by `naming`, its key unless a screen names
 * it by its label: "reminds host 1 hour before".
 */
export function remindWords(table, remind, naming = (field) => field.key) {
  const [, count, unit] = LEAD.exec(String(remind?.before ?? "")) || [];
  if (!unit) return "";
  const person = (table?.fields || []).find((field) => field.id === remind.who || field.key === remind.who);
  const who = remind.who === REMIND_MEMBERS ? "everyone in the home" : person ? naming(person) : remind.who;
  return `reminds ${who} ${count} ${UNIT_WORDS[unit]}${Number(count) === 1 ? "" : "s"} before`;
}
