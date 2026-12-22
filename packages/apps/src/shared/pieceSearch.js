import { isObject } from "./definitions.js";
import { isRollup } from "./calculated.js";
import { fieldsOf } from "./library.js";

// A records piece's search and sorts (D-334). Its search box looks in the fields of words `searchIn` names, any of them
// holding what was typed, without case; without searchIn, in its title alone (D-177). Its `sorts` are the orders people
// choose between, each { "label", "sort" }, a sort menu above the records whose choice is a screen value the list query
// is sorted by, starting at the piece's own sort. Both run in the list query, in the database.

/** The stored fields of words a search box looks in (pieceParts' where): a link's is its record's id, never words. */
export const SEARCHED_WORDS = new Set(["text", "longtext", "email", "phone", "url", "choice", "sequence", "address"]);
const MOST_SEARCHED = 6;
const SORTS = Object.freeze({ fewest: 2, most: 6 });
const SORT_LABEL = /^[^=\s].{0,39}$/su;
const SORTS_WORDS = 'is 2 to 6 orders people choose between, each { "label": "Newest", "sort": "-joined" }: a field of the table, "-" before it for the largest or latest first.';

/** Whether a field's stored words can be searched: a field of words the table keeps, not one worked out. */
const searchable = (field) => SEARCHED_WORDS.has(field?.type) && !field.options?.formula && !isRollup(field);

/** The save check of a piece's `searchIn`: 1 to MOST_SEARCHED fields of words of its table, with its search box. */
export function checkPieceSearchIn(at, node, table, refuse) {
  if (node.searchIn === undefined) return;
  if (node.search === undefined) return refuse(`${at}.searchIn`, 'is the fields its search box looks in, so it needs the box: give the piece its "search" label.');
  const words = fieldsOf(table).filter(searchable).map((field) => field.key);
  const shape = `is the fields of words its search box looks in, 1 to ${MOST_SEARCHED} of ${words.join(", ") || "none"}`;
  const names = Array.isArray(node.searchIn) ? node.searchIn : [];
  if (!names.length || names.length > MOST_SEARCHED || !names.every((name) => typeof name === "string")) return refuse(`${at}.searchIn`, `${shape}.`);
  // A field it hasn't is the names check's to say.
  const unfit = names.find((name) => {
    const field = fieldsOf(table).find((entry) => entry.key === name);
    return field && !searchable(field);
  });
  if (unfit) refuse(`${at}.searchIn`, `${shape}: "${unfit}" isn't one.`);
}

/** The fields a piece's search box looks in: those searchIn names, else its title's field; none when it has neither. */
export function searchedFields(node, table, titleField) {
  if (!Array.isArray(node.searchIn)) return titleField ? [titleField] : [];
  return node.searchIn.filter((name) => searchable(fieldsOf(table).find((field) => field.key === name)));
}

/** The save check of a piece's `sorts`: 2 to 6, each a label and a field of its table that orders records, once. */
export function checkPieceSorts(at, node, table, refuse) {
  if (node.sorts === undefined || node.rows !== undefined) return;
  if (["board", "calendar", "timeline"].includes(node.kind)) return refuse(`${at}.sorts`, `a ${node.kind} lays its records out itself: leave sorts out.`);
  const sorts = node.sorts;
  const shaped = Array.isArray(sorts) && sorts.length >= SORTS.fewest && sorts.length <= SORTS.most &&
    sorts.every((entry) => isObject(entry) && Object.keys(entry).every((key) => ["label", "sort"].includes(key)) && typeof entry.sort === "string" && typeof entry.label === "string" && SORT_LABEL.test(entry.label));
  if (!shaped) return refuse(`${at}.sorts`, SORTS_WORDS);
  const seen = new Set();
  sorts.forEach((entry, index) => {
    const key = entry.sort.replace(/^-/u, "");
    const field = fieldsOf(table).find((candidate) => candidate.key === key);
    // A field it hasn't is the names check's to say; a calculated one orders only when it is a number worked out in the
    // database (the runtime's orderOf, D-140).
    if (field && field.options?.formula && !["number", "money"].includes(field.type)) {
      refuse(`${at}.sorts[${index}].sort`, `"${key}" is worked out by its formula, so the database can't order records by it: sort by a field the table keeps.`);
    }
    if (seen.has(key)) refuse(`${at}.sorts[${index}].sort`, `"${key}" is already another sort's: each sort once.`);
    seen.add(key);
  });
}

/**
 * A piece's sort menu: `{ sort, parts }`, `sort` the list query's (a formula of the sort picked, the piece's own `sort`
 * when none is) and `parts` the choice box picking it; the piece's own `sort` and nothing for a piece without sorts.
 * @param {object} node the piece, by names
 * @param {string | undefined} sort the list query's sort without a menu
 * @param {{ state: object, free: (name: string) => string }} screen
 */
export function sortParts(node, sort, { state, free }) {
  if (!Array.isArray(node.sorts) || node.rows !== undefined || !node.sorts.every((entry) => isObject(entry) && typeof entry.sort === "string")) return { sort, parts: [] };
  const offered = node.sorts.map((entry) => entry.sort);
  const start = offered.includes(sort) ? sort : offered[0];
  const picked = free(`${node.from}_sort`);
  state[picked] = { type: "string", default: start };
  return {
    // A cleared menu is the piece's own order again.
    sort: `=state.${picked} == "" ? ${JSON.stringify(start)} : state.${picked}`,
    parts: [{ type: "input", inputType: "choice", bind: `state.${picked}`, label: "Sort by", options: node.sorts.map((entry) => ({ value: entry.sort, label: entry.label })) }]
  };
}
