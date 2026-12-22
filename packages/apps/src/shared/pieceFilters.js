import { fieldsOf } from "./library.js";

// A records piece's filters (D-196, D-334): `filter` names a field of its table, or lists several, and each is a row of
// chips narrowing the records in the list query, the values in use counted by the database, one statement a field. A
// choice, text, link or tags field has a chip for each value in use ("Done · 3", a tag's "kitchen · 2"), a person field
// one "Mine" chip (the records whose person is the one using it), and a yes/no field one chip named by the field (the
// records saying Yes). A tap picks a chip, a second tap shows every record again; the chips of several fields narrow
// together. More values than chips hold side by side are drawn as a select named by the field (D-283).

/** The fields a piece's filter chips narrow it by. */
const FILTERABLE = new Set(["choice", "text", "link", "person", "yesno", "tags"]);
/** The most fields one piece filters by: each is a row of chips above its records. */
const MOST_FILTERS = 4;
const REFUSAL = 'is the field its filter chips narrow the records by, or a list of them, each a choice, text, link, person, yes/no or tags field of its table, such as "status" or ["status", "owner"].';

/** The field names a piece's `filter` gives, one or a list, as written. */
export const filterNames = (filter) => (typeof filter === "string" ? [filter] : Array.isArray(filter) ? filter : []);

/** The save check of a piece's `filter`: one field, or a list of 1 to MOST_FILTERS, each once and one chips can show. */
export function checkPieceFilter(at, node, table, refuse) {
  if (node.filter === undefined) return;
  const names = filterNames(node.filter);
  const listed = typeof node.filter === "string" || (Array.isArray(node.filter) && names.length >= 1 && names.length <= MOST_FILTERS && names.every((name) => typeof name === "string"));
  const fields = names.map((name) => fieldsOf(table).find((field) => field.key === name) || null);
  // A field it hasn't is the names check's to say; one it has must be stored, of a kind chips show.
  const unfit = fields.some((field, index) => (field ? !FILTERABLE.has(field.type) || Boolean(field.options?.formula) : typeof names[index] !== "string"));
  if (node.rows !== undefined || !listed || unfit || (typeof node.filter === "string" && !fields[0])) return refuse(`${at}.filter`, REFUSAL);
  const twice = names.find((name, index) => names.indexOf(name) !== index);
  if (twice) refuse(`${at}.filter`, `names ${twice} twice: each field's chips once.`);
}

/** `where` and `more` both holding, as one formula; either may be missing. */
const both = (where, more) => (where ? `=(${where.slice(1)}) && (${more})` : `=${more}`);

/**
 * Each filter field's chips and what they keep, for a piece's list query: `{ where, chips }`, `where` the query's with
 * every field's narrowing added, `chips` the chips parts in the fields' order. The values each field's chips offer are a
 * grouped query of the screen (`data`), its picked chip a screen value (`state`), each named `free` (a name not taken).
 * @param {object} node the piece, by names
 * @param {object} table its table
 * @param {{ data: object, state: object, free: (name: string) => string, where: string | undefined }} screen
 */
export function filterChips(node, table, { data, state, free, where }) {
  const chips = [];
  for (const name of filterNames(node.filter)) {
    const field = fieldsOf(table).find((entry) => entry.key === name);
    if (!field || !FILTERABLE.has(field.type)) continue;
    const picked = free(`${node.from}_${name}`);
    const values = free(`${node.from}_${name}_values`);
    state[picked] = { type: "string", default: "" };
    const made = chipsOf(field, { picked, values, where: node.where });
    data[values] = { from: node.from, ...(made.valuesWhere ? { where: made.valuesWhere } : {}), groupBy: name };
    where = both(where, `state.${picked} == "" || ${made.keeps}`);
    chips.push(made.chips);
  }
  return { where, chips };
}

/**
 * One field's chips: `keeps`, the records a picked chip keeps (beside nothing picked); `valuesWhere`, which records its
 * values are counted over; and the chips part.
 */
function chipsOf(field, { picked, values, where }) {
  const name = field.key;
  const label = field.label || name;
  // One chip turned on and off: a person field's "Mine", a yes/no field's own name. Its query has one group at most, the
  // records it keeps, so it shows while some are there to keep, or it is on, so it can be turned off (D-198).
  const toggle = (words, keeps) => ({
    keeps,
    valuesWhere: both(where, keeps),
    chips: {
      type: "chips",
      rows: `=data.${values}`,
      label: `=${JSON.stringify(`${words} · `)} + string(row.count)`,
      selected: `=state.${picked} != ""`,
      do: [{ set: { state: picked, value: `=state.${picked} == "" ? ${JSON.stringify(field.type === "person" ? "mine" : "yes")} : ""` } }],
      showIf: `=size(data.${values}) > 0 || state.${picked} != ""`
    }
  });
  if (field.type === "person") return toggle("Mine", `${name} == me.id`);
  if (field.type === "yesno") return toggle(label, `${name} == true`);
  // A chip for each value in use, saying how many records hold it ("Done · 3"); a tags field's, each tag. The records
  // with no value say None ("None · 2"), never a bare count; a link's chips say its records' titles.
  const shownValue = field.type === "link" ? "row.label" : "row.key";
  return {
    keeps: field.type === "tags" ? `state.${picked} in ${name}` : `${name} == state.${picked}`,
    valuesWhere: where,
    chips: {
      type: "chips",
      rows: `=data.${values}`,
      label: `=(${shownValue} == null || ${shownValue} == "" ? "None" : ${shownValue}) + " · " + string(row.count)`,
      selected: `=state.${picked} == row.key`,
      do: [{ set: { state: picked, value: `=state.${picked} == row.key ? "" : row.key` } }],
      // They show while there are two values to choose between, or one is picked (D-198).
      showIf: `=size(data.${values}) > 1 || state.${picked} != ""`,
      // More values than chips hold side by side are drawn as a select named by the field (D-283): one line, never a wall.
      menu: label
    }
  };
}

// A piece's period (D-334): `period` names a date field of its table, and a choice above the records picks the days
// they're kept for, the home's today's week (Monday to Sunday) or month, the month before it, or some days from and to a
// day the person picks (either may be left empty), each kept in a screen value the list query reads; nothing picked
// keeps every record. A date and time field isn't one: its moments fall on the home's days, which the database's
// comparison of its moment with a day wouldn't follow.
const PERIODS = Object.freeze([
  { value: "week", label: "This week" },
  { value: "month", label: "This month" },
  { value: "last_month", label: "Last month" },
  { value: "days", label: "Some days" }
]);
const PERIOD_WORDS = PERIODS.map((period) => period.label).join(", ");

/** The save check of a piece's `period`: a date field of its table, on a piece whose records aren't laid out by days. */
export function checkPiecePeriod(at, node, table, refuse) {
  if (node.period === undefined) return;
  if (["calendar", "timeline"].includes(node.kind)) return refuse(`${at}.period`, `a ${node.kind} shows its own days: leave period out.`);
  const dates = fieldsOf(table).filter((field) => field.type === "date" && !field.options?.formula).map((field) => field.key);
  const named = typeof node.period === "string" ? fieldsOf(table).find((field) => field.key === node.period) : null;
  // A field it hasn't is the names check's to say.
  if (typeof node.period === "string" && !named) return;
  if (node.rows !== undefined || !dates.includes(named?.key)) {
    refuse(`${at}.period`, `is the date field whose days its period choice narrows the records by (${PERIOD_WORDS}): ${dates.length ? `${table.key} has ${dates.join(", ")}` : `${table.key} has none`}.`);
  }
}

/**
 * A piece's period choice and what it keeps: `{ where, parts }`, `where` the list query's with the period's narrowing
 * added, `parts` the choice and, shown for Some days, its first and last day's date boxes; nothing for a piece without
 * a period over a date field.
 * @param {object} node the piece, by names
 * @param {object} table its table
 * @param {{ state: object, free: (name: string) => string, where: string | undefined }} screen
 */
export function periodParts(node, table, { state, free, where }) {
  const field = typeof node.period === "string" ? fieldsOf(table).find((entry) => entry.key === node.period && entry.type === "date") : null;
  if (!field || node.rows !== undefined) return { where, parts: [] };
  const picked = free(`${node.from}_period`);
  const first = free(`${node.from}_period_from`);
  const last = free(`${node.from}_period_to`);
  state[picked] = { type: "string", default: "" };
  state[first] = { type: "date", default: "" };
  state[last] = { type: "date", default: "" };
  const day = field.key;
  const between = (from, to) => `${day} >= ${from} && ${day} < ${to}`;
  const keeps = [
    `state.${picked} == ""`,
    `(state.${picked} == "week" && ${between("startOfWeek(today())", "addDays(startOfWeek(today()), 7)")})`,
    `(state.${picked} == "month" && ${between("startOfMonth(today())", "addMonths(startOfMonth(today()), 1)")})`,
    `(state.${picked} == "last_month" && ${between("addMonths(startOfMonth(today()), -1)", "startOfMonth(today())")})`,
    `(state.${picked} == "days" && (state.${first} == "" || ${day} >= state.${first}) && (state.${last} == "" || ${day} <= state.${last}))`
  ].join(" || ");
  const someDays = `=state.${picked} == "days"`;
  return {
    where: both(where, keeps),
    parts: [
      { type: "input", inputType: "choice", bind: `state.${picked}`, label: field.label || day, icon: "calendar", options: PERIODS.map((period) => ({ ...period })) },
      { type: "input", inputType: "date", bind: `state.${first}`, label: "From", showIf: someDays },
      { type: "input", inputType: "date", bind: `state.${last}`, label: "To", showIf: someDays }
    ]
  };
}
