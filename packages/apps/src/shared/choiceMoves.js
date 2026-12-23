// A choice field's moves (D-334): the values a record's choice may go to from each of its values, as a stage moves on
// ("New" to "Won" or "Lost", never back). Its `moves` option lists them by the value moved from: "" for where a record
// starts (made new, or its choice empty), "*" for any value, the empty one too. Its `by` names who may make the moves
// to a value (owners, admins or members), and its `stamp` a date field set to today when a record reaches a value (a
// date-and-time field to the moment), stored by field id, so renames never touch it. A field without moves, as every
// one stored before them, takes any of its choices. The data gate keeps them on every save (server/choiceMoves.js).

/** The kinds of field a move may stamp: a date (today) or a date and time (the moment). */
export const STAMPED_TYPES = Object.freeze(["date", "datetime"]);
/** The roles a move may be kept to, as a home's members have them. */
export const MOVE_ROLES = Object.freeze(["owner", "admin", "member"]);
// The settings beside the moves, each an object of the values they're for: a choice's moves are always a list.
const SETTINGS = new Set(["by", "stamp"]);

/** The values a field's moves let a record go to from `from` ("" for none), "*"'s too; null when it lists none. */
export function movesFrom(moves, from) {
  const listed = (key) => (Array.isArray(moves?.[key]) ? moves[key] : null);
  const own = listed(from);
  const any = listed("*");
  return own || any ? [...(own || []), ...(any || [])] : null;
}

/**
 * The words of a list of roles: "owners and admins".
 * @param {string[]} roles
 */
export function roleWords(roles) {
  const words = roles.map((role) => `${role}s`);
  return words.length > 1 ? `${words.slice(0, -1).join(", ")} and ${words.at(-1)}` : words[0];
}

/**
 * A field's `moves` as given, cleaned: its values its own choices ("" too, for where a record starts or a choice emptied),
 * `by` only the home's roles and `stamp` naming a field each (by key or id: `stampsByIds` checks it against the table).
 * Answers `{ moves }`, or `{ problem }` in words.
 * @param {unknown} moves
 * @param {string[]} choices the field's choices
 */
export function cleanMoves(moves, choices) {
  const plain = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);
  if (!plain(moves)) return { problem: "they are an object of the values each value may go to." };
  const known = new Set(choices);
  const choice = (value) => {
    const text = String(value ?? "").trim();
    return text === "" || known.has(text) ? { text } : { problem: `"${text}" isn't one of its choices.` };
  };
  const out = {};
  for (const [from, to] of Object.entries(moves)) {
    if (SETTINGS.has(from) && plain(to)) continue;
    const start = from === "*" ? { text: "*" } : choice(from);
    if (start.problem) return start;
    if (!Array.isArray(to)) return { problem: `the moves from ${from || "where a record starts"} are a list of values.` };
    const listed = [];
    for (const value of to) {
      const target = choice(value);
      if (target.problem) return target;
      if (!listed.includes(target.text)) listed.push(target.text);
    }
    out[start.text] = listed;
  }
  for (const setting of ["by", "stamp"]) {
    if (moves[setting] === undefined || moves[setting] === null || Array.isArray(moves[setting])) continue; // a list: a choice's moves
    if (!plain(moves[setting])) return { problem: `${setting} is an object of the values it's for.` };
    const kept = {};
    for (const [value, given] of Object.entries(moves[setting])) {
      if (!known.has(value)) return { problem: `"${value}" isn't one of its choices.` };
      if (setting === "by") {
        const roles = Array.isArray(given) ? [...new Set(given.map(String))] : [];
        const wrong = roles.find((role) => !MOVE_ROLES.includes(role));
        if (!roles.length || wrong) return { problem: `who may move it to ${value} is a list of roles: ${MOVE_ROLES.join(", ")}.` };
        kept[value] = roles;
      } else {
        if (typeof given !== "string" || !given.trim()) return { problem: `the stamp for ${value} names a date field.` };
        kept[value] = given.trim();
      }
    }
    if (Object.keys(kept).length) out[setting] = kept;
  }
  return { moves: out };
}

/**
 * Cleaned moves (cleanMoves) with each stamp's field by id, among the table's `fields` (with ids and keys): the stamp
 * names a live date field by key or id. Answers `{ moves }`, or `{ problem }` in words.
 * @param {object} moves
 * @param {object[]} fields
 */
export function stampsByIds(moves, fields) {
  if (!moves.stamp) return { moves };
  const stamp = {};
  for (const [value, named] of Object.entries(moves.stamp)) {
    const field = fields.find((entry) => !entry.obsolete && (entry.id === named || entry.key === named));
    if (!STAMPED_TYPES.includes(field?.type)) return { problem: `the stamp for ${value} must be a date or date-and-time field of the table, and ${named} isn't.` };
    stamp[value] = field.id;
  }
  return { moves: { ...moves, stamp } };
}

/** A field's moves as people and the Builder read them: each stamp's field by its key. */
export function movesByNames(table, field) {
  const moves = field.options?.moves;
  if (!moves?.stamp) return moves;
  const keyOf = (id) => table.fields.find((entry) => entry.id === id)?.key ?? id;
  return { ...moves, stamp: Object.fromEntries(Object.entries(moves.stamp).map(([value, id]) => [value, keyOf(id)])) };
}
