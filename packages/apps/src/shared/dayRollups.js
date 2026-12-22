// Day roll-ups (D-334): a roll-up over a date field of the linked table that depends on today, so it is never stored. A
// streak (a number) is how many days in a row up to today, or up to yesterday while today has none yet, a linked record
// falls on; today (a yes/no) is whether one falls today. The data gate works them out as records are read, for the
// records read, over the linked records the reader reaches (dayRollups.js on the server), so on a personal table each
// person's own: a habit's streak of ticks, a lesson done today by me. Lists can't filter, sort or total by one.

/** The roll-up measures worked out for today as records are read, each with the type of field that holds it. */
export const DAY_MEASURES = Object.freeze({ streak: "number", today: "yesno" });

/** Whether a field is a day roll-up: a roll-up whose measure is a streak or today. */
export const isDayRollup = (field) => Object.hasOwn(DAY_MEASURES, String(field?.options?.rollup?.measure ?? ""));

/**
 * Why a day roll-up's settings can't be saved, in words after "A roll-up ", or null: its field's `type` is its measure's,
 * and the field it reads (`measured`, of the linked table `childKey`, as given in `given`) is a date.
 */
export function dayRollupProblem(type, measure, measured, { childKey, given }) {
  const words = measure === "streak" ? "how many days in a row" : "whether a linked record falls today";
  if (type !== DAY_MEASURES[measure]) return `${measure} is a ${DAY_MEASURES[measure]} field: it holds ${words}.`;
  if (measured?.type !== "date") return `${measure} counts the days of a date field of ${childKey} ("field"), and "${given ?? ""}" isn't one.`;
  return null;
}

/** The day before a day ("YYYY-MM-DD"). */
export function dayBefore(day) {
  const [year, month, date] = String(day).split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, date - 1)).toISOString().slice(0, 10);
}
