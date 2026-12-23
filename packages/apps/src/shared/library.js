import { formFieldKey, isObject } from "./definitions.js";
import { isCalculated, isRollup, isSequence } from "./calculated.js";
import { isFormula } from "./formulas.js";
import { expandLines } from "./lines.js";
import { EMPTY_WORDS, fromScript } from "./listParts.js";
import { checkPieceFilter, checkPiecePeriod, filterChips, periodParts } from "./pieceFilters.js";
import { SEARCHED_WORDS, checkPieceSearchIn, checkPieceSorts, searchedFields, sortParts } from "./pieceSearch.js";
import { checkPieceMoves, moveButtons, mostMovesAtOnce, movesField, refuseMovePairs } from "./pieceMoves.js";
import { checkPieceOrder } from "./pieceOrder.js";
import { refuseScreenBodges } from "./bodges.js";
import { BAR_MOVES, BAR_UNDOES, UNDONE_REMOVES } from "./screenShape.js";

// The library of ready-made pieces (D-177): an app's screens are composed freely of parts, and a ready-made piece does a
// whole job from a few settings, drawn the same way in every app. The first piece shows a table's records in one of
// nine kinds:
//   { "type": "records", "kind": "list", "from": "plants", "name": "plant", "title": "=row.name",
//     "supporting": "=row.room", "tick": "watered", "empty": "No plants yet." }
// fetches its rows, opens a record in a dialog (or its own screen), adds through a dialog (or a quick add), ticks with
// Undo, removes with Undo in the snackbar (D-232), and says something when empty. Every screen that runs it, on the server and in the
// browser, works with what it stands for: the parts screens already have, as a lines part does (lines.js). Each kind
// fits some tables and not others (a calendar needs a date), and the save check says which kind fits instead.

/** The kinds, each with the settings it takes besides the shared ones, and what it fits. */
export const KINDS = Object.freeze({
  list: ["overline", "image", "colour", "tick", "life", "chip", "switch", "iconTone", "moves", "order", "select"],
  cards: ["overline", "image", "actions", "onCard", "chip", "moves", "order"],
  gallery: ["image", "chip"],
  table: ["columns"],
  board: ["column", "chip"],
  calendar: ["date", "end", "span"],
  timeline: ["start", "end", "lane"],
  map: ["place"],
  feed: ["time", "by", "text", "image"]
});
const SHARED = ["kind", "from", "rows", "where", "sort", "sorts", "search", "searchIn", "filter", "period", "icon", "preset", "name", "label", "title", "supporting", "groupBy", "open", "add", "fields", "remove", "empty"];
/** The settings that name a field of the piece's table, and those that are formulas of its row. */
export const PIECE_FIELDS = ["tick", "switch", "column", "date", "end", "start", "lane", "place", "time", "sort", "filter", "period", "moves", "order"];
// A list's `icon` is a formula of the row too when it is one (D-334): each row's own icon, toned by `iconTone`.
export const PIECE_ROW_FORMULAS = ["title", "supporting", "overline", "image", "colour", "groupBy", "by", "text", "icon", "iconTone"];
/** Kinds that show every record at once, laid out by a field, with no words when empty; they add as a list does. */
const LAID_OUT = new Set(["board", "calendar", "timeline"]);
const DATED = new Set(["date", "datetime"]);
const ROW_FIELD = /^=row\.([A-Za-z_]\w*)$/u;

/** The parts a records piece of those kinds stands for (the save check's catalog): cards, picture tiles and a feed. */
// Cards and tiles may show a status chip (D-334), `chip`, as a list row does.
export const SHOWN_PARTS = Object.freeze({
  cards: ["rows", "title", "supporting", "overline", "image", "chip", "onOpen", "groupBy", "actions", "onCard", "order", "empty"],
  gallery: ["rows", "title", "supporting", "image", "chip", "onOpen", "groupBy", "empty"],
  feed: ["rows", "time", "by", "title", "text", "image", "onOpen", "empty"]
});

/** A record page's own parts (D-177): its head, its one focal value, and a notice. */
export const LOOK_PARTS = Object.freeze({
  header: ["title", "subtitle", "image"],
  focus: ["value", "label", "tone"],
  notice: ["tone", "title", "text"]
});
/** Every part a library piece stands for that a free screen may also hold. */
export const LIBRARY_PARTS = Object.freeze({ ...SHOWN_PARTS, ...LOOK_PARTS });

/** A head's, focal value's or notice's own words, past their catalog's (their formulas and tones are checked as any part's). */
export function checkLookPart(path, node, report) {
  const needs = { header: ["title"], focus: ["value", "label"], notice: ["text"] }[node.type];
  for (const key of needs) if (node[key] === undefined || node[key] === "") report(`${path}.${key}`, `a ${node.type} needs its ${key}: words, or a formula.`);
}

/** Where a piece's expanded parts came from (the piece's path) and its settings under their part names. */
export const PIECE_ORIGINS = new WeakMap();
const RENAMED = { subtitle: "supporting", groupBy: "column", onClick: "open", onRowClick: "open", onOpen: "open", rows: "from", "leading.checkbox": "tick", "leading.icon": "icon", "leading.tone": "iconTone", life: "life", "trailing.chip": "chip", "trailing.switch": "switch", "trailing.menu": "moves" };

// "a" or "an" as a name sounds: a vowel that sounds "you" or "w" takes "a" (a unit, a user, a euro, a one-off), and an h
// that isn't said takes "an" (an hour, an honest).
const YOU_OR_W = /^(?:uni|use|usu|uti|ute|ura|ure|uri|uro|uku|eu|ewe|one\b|one-|once)/iu;
const SILENT_H = /^(?:hour|honest|honou?r|heir)/iu;
const article = (name) => ((/^[aeiou]/iu.test(name) && !YOU_OR_W.test(name)) || SILENT_H.test(name) ? "an" : "a");
/** A table's live fields. */
export const fieldsOf = (table) => (table?.fields || []).filter((field) => !field.obsolete);
const typed = (table, name) => fieldsOf(table).find((field) => field.key === name) || null;
const firstText = (table) => fieldsOf(table).find((field) => ["text", "longtext"].includes(field.type) && !field.options?.formula)?.key || null;
/** The fields people type in a table's form: every field but those worked out (calculated, roll-ups and sequences). */
const typing = (table) =>
  fieldsOf(table).filter((field) => !field.options?.formula && !isRollup(field) && !isSequence(field)).map((field) => field.key);

/** Whether a screen holds a records piece anywhere in its parts. */
export const hasPieces = (screen) => Boolean(screen) && /"type":"records?"/u.test(JSON.stringify(screen.content || []));

/**
 * The save check of each records piece of a screen, by names, before it's expanded: its kind and settings, its name,
 * and whether its kind fits its table. Its formulas and steps are checked as the parts it stands for, at its own path.
 * Returns whether every piece is whole, so it can be expanded.
 */
export function checkPieces(base, screen, { screens = {}, tableNamed, report, named = new Set() }) {
  let whole = true;
  const refuse = (path, message) => {
    whole = false;
    report(path, message);
  };
  const walk = (path, list) => (Array.isArray(list) ? list : []).forEach((node, index) => {
    const at = `${path}[${index}]`;
    walk(`${at}.content`, node?.content);
    (Array.isArray(node?.tabs) ? node.tabs : []).forEach((tab, tabIndex) => walk(`${at}.tabs[${tabIndex}].content`, tab?.content));
    if (node?.type !== "records" && node?.type !== "record") return;
    // A piece naming a table or field that isn't there is reported by the names check, and not expanded.
    if ([...named].some((place) => place === at || place.startsWith(`${at}.`))) whole = false;
    (node.type === "record" ? checkRecordPiece : checkPiece)(at, node, { screen, screens, tableNamed, refuse });
  });
  walk(`${base}.content`, screen?.content);
  return whole;
}

function checkPiece(at, node, { screen, screens, tableNamed, refuse }) {
  const kinds = Object.keys(KINDS);
  if (!kinds.includes(node.kind)) return refuse(`${at}.kind`, `is how the records show, one of: ${kinds.join(", ")}.`);
  const own = KINDS[node.kind];
  for (const key of Object.keys(node)) {
    if (["type", "showIf", "class"].includes(key) || SHARED.includes(key) || own.includes(key)) continue;
    const others = kinds.filter((kind) => KINDS[kind].includes(key));
    refuse(`${at}.${key}`, others.length ? `the ${node.kind} kind doesn't take ${key}; ${others.join(", ")} ${others.length === 1 ? "does" : "do"}.` : `isn't a setting of records. Settings: ${[...SHARED, ...own].join(", ")}.`);
  }
  if (screen.public === true) return refuse(at, "records are for the home's people: a public screen can't show them; use a form.");
  const table = tableNamed(node.from);
  if (!table) return refuse(`${at}.from`, "names the table whose records it shows.");
  const field = (key, wanted, words, { optional = false } = {}) => {
    if (node[key] === undefined) return optional ? null : refuse(`${at}.${key}`, words);
    const found = typed(table, node[key]);
    if (!found) return null; // an unknown field: the names check says which it may be
    if (!wanted(found)) refuse(`${at}.${key}`, words);
    return found;
  };
  const named = (types) => fieldsOf(table).filter((entry) => types.includes(entry.type)).map((entry) => entry.key);
  const fits = (types) => named(types).length ? `: ${table.key} has ${named(types).join(", ")}` : `, and ${table.key} has none`;
  const instead = "use a list";
  switch (node.kind) {
    case "calendar":
      field("date", (entry) => DATED.has(entry.type), `is the date field a calendar places each record on${fits(["date", "datetime"])}${named(["date", "datetime"]).length ? "" : `: ${instead}`}.`);
      field("end", (entry) => DATED.has(entry.type), "is the date field it ends on, for records that last several days.", { optional: true });
      break;
    case "timeline":
      field("start", (entry) => DATED.has(entry.type), `is the date field each bar starts on${fits(["date", "datetime"])}.`);
      field("end", (entry) => DATED.has(entry.type), `is the date field each bar ends on${fits(["date", "datetime"])}: a timeline shows things that last from one date to another; with one date, use a calendar.`);
      field("lane", (entry) => ["choice", "link", "person", "text"].includes(entry.type), "is the field whose values are the timeline's lanes.", { optional: true });
      break;
    case "board":
      field("column", (entry) => entry.type === "choice", `is the choice field whose choices are the board's columns${fits(["choice"])}${named(["choice"]).length ? "" : `: ${instead}`}.`);
      break;
    case "map":
      refuse(`${at}.kind`, "a map needs a place field and a map service, and this Mercbot has neither yet: use a list or cards.");
      break;
    case "feed":
      field("time", (entry) => DATED.has(entry.type), `is the date or time field each entry was written at, newest first${fits(["date", "datetime"])}.`);
      if (node.text === undefined) refuse(`${at}.text`, 'is each entry\'s words: a formula of the row such as "=row.notes".');
      break;
    case "gallery":
      if (node.image === undefined) refuse(`${at}.image`, `is each tile's picture, such as "=row.photo"${fits(["image", "file"])}; without pictures, use a list or cards.`);
      break;
    case "table":
      if (!Array.isArray(node.columns) || node.columns.length < 3) refuse(`${at}.columns`, 'is a table\'s columns, at least three with a figure among them, each { "label": "Cost", "value": "=row.cost" }: a table compares figures across columns; for things to open or tick, use a list.');
      break;
    default:
  }
  // Rows a script works out (D-177, amended): still the table's records, each with its id, plus what the script adds.
  if (node.rows !== undefined) {
    if (!isObject(node.rows) || typeof node.rows.script !== "string" || (node.rows.input !== undefined && !isObject(node.rows.input))) {
      refuse(`${at}.rows`, 'is { "script": "<a source script>", "input": { … } }: a script whose rows are records of the piece\'s table, each with its "id", and the values it works out.');
    }
    for (const key of ["where", "sort", "sorts", "search"]) if (node[key] !== undefined) refuse(`${at}.${key}`, `a script's rows come as the script filters and sorts them: leave ${key} out, or give the script an input for it.`);
    if (LAID_OUT.has(node.kind)) refuse(`${at}.rows`, `a ${node.kind} moves a field of its table's own records: give it no rows from a script.`);
  }
  const steps = (list) => Array.isArray(list) && list.length > 0;
  const tickSteps = isObject(node.tick) && isFormula(node.tick.checked) && steps(node.tick.do) && steps(node.tick.undo);
  if (typeof node.tick === "string") {
    field("tick", (entry) => entry.type === "yesno", `is the yes/no field a tick sets${fits(["yesno"])}.`);
  } else if (node.tick !== undefined && !tickSteps) {
    refuse(`${at}.tick`, 'is a yes/no field a tick sets, or { "checked": "=row.done_today", "do": [steps], "undo": [steps] }: what says it\'s ticked, what ticking does, and how Undo takes it back (always given).');
  }
  // An on/off setting at each row's end (Material 3's switch): a stored yes/no field of the table's own records, flipped
  // at once with Undo. A calculated field is worked out, never set, and a script's rows are changed only by a script.
  if (node.switch !== undefined) {
    const settable = fieldsOf(table).filter((entry) => entry.type === "yesno" && !isCalculated(entry)).map((entry) => entry.key);
    const fitsSwitch = settable.length ? `: ${table.key} has ${settable.join(", ")}` : `, and ${table.key} has none`;
    const words = `is the yes/no field the row's switch turns on and off${fitsSwitch}.`;
    const flipped = typeof node.switch === "string" ? field("switch", (entry) => entry.type === "yesno", words) : refuse(`${at}.switch`, words);
    if (flipped?.type === "yesno" && isCalculated(flipped)) refuse(`${at}.switch`, `${flipped.key} is worked out by its formula, so a switch can't flip it: name a yes/no field people set${fitsSwitch}.`);
    if (node.rows !== undefined) {
      refuse(`${at}.switch`, 'a script\'s rows can\'t flip a field: leave the switch out, or show them with a list part whose { "trailing": { "switch": … } } flips each with a script, as { "runScript": { "script": "<action>", "input": { "id": "=row.id" } } }.');
    }
    if (node.chip !== undefined) refuse(`${at}.switch`, "a row's end holds one thing: put the chip's words in the supporting line, or leave the switch out.");
  }
  // A choice field's moves (D-334, pieceMoves.js): a list's are its rows' ⋮ menu, at the row's end, as a chip or switch is.
  checkPieceMoves(at, node, table, refuse);
  // Its own order (D-334, pieceOrder.js): sorted by a number field, each row dragged or moved from its ⋮ menu.
  checkPieceOrder(at, node, table, refuse);
  for (const end of ["chip", "switch"]) {
    if (node.moves !== undefined && node.kind === "list" && node[end] !== undefined) refuse(`${at}.moves`, `a row's end holds one thing, and its moves are its ⋮ menu: put the ${end}'s words in the supporting line, or leave the moves out.`);
  }
  if (node.tick !== undefined && node.life !== undefined) refuse(`${at}.life`, "a life ring is the item's leading part, as a tick's checkbox is: keep the tick, and put the ring's words in its supporting line.");
  checkRowIcon(at, node, refuse);
  if (node.title === undefined && !firstText(table)) refuse(`${at}.title`, 'is each record\'s first line, such as "=row.name".');
  if (!LAID_OUT.has(node.kind) && (typeof node.empty !== "string" || !EMPTY_WORDS.test(node.empty))) {
    refuse(`${at}.empty`, 'is what it says when there are no records, in plain words (at most 120 characters), such as "No plants yet."');
  }
  if (node.open !== undefined && node.open !== false && node.open !== "dialog" && !(typeof node.open === "string" && isObject(screens[node.open]))) {
    refuse(`${at}.open`, 'is what a tap on a record opens: "dialog" (its form, the default), the key of a screen showing one record by "params.id", or false.');
  }
  if (node.add !== undefined && ![false, "button", "quick"].includes(node.add)) refuse(`${at}.add`, 'is how people add a record here: "button" (a floating button opening a form, the default), "quick" (a box that adds on Enter), or false.');
  if (node.add === "quick" && !ROW_FIELD.test(String(node.title ?? `=row.${firstText(table)}`))) refuse(`${at}.add`, 'a quick add types each record\'s title: its title is "=row.<a text field>".');
  if (node.search !== undefined && (LAID_OUT.has(node.kind) || typeof node.search !== "string" || !/^[^=\s].{0,39}$/su.test(node.search))) {
    refuse(`${at}.search`, LAID_OUT.has(node.kind) ? `a ${node.kind} shows every record: leave search out.` : 'is the search box\'s label, such as "Find a plant": it finds records by their title.');
  } else if (node.searchIn !== undefined) {
    // It looks in the fields it names (pieceSearch.js), whatever its title.
    checkPieceSearchIn(at, node, table, refuse);
  } else if (node.search !== undefined && !ROW_FIELD.test(String(node.title ?? `=row.${firstText(table)}`))) {
    refuse(`${at}.search`, 'a search finds records by their title: its title is "=row.<a text field>".');
  } else if (node.search !== undefined && table) {
    // The box looks in the title's stored words (pieceParts' where): a link's title is its record's id there, and a
    // calculated field isn't stored, so a search over either would never find anything.
    const name = ROW_FIELD.exec(String(node.title ?? `=row.${firstText(table)}`))[1];
    const titled = typed(table, name);
    if (titled && (!SEARCHED_WORDS.has(titled.type) || titled.options?.formula || isRollup(titled))) {
      refuse(`${at}.search`, `a search looks in the words of each record's title, so its title is "=row.<a text field>": "${name}" isn't one, so the box would never find anything. Title the records by a text field, or leave search out.`);
    }
  }
  // Its filter chips, a row for each field it names (pieceFilters.js).
  checkPieceFilter(at, node, table, refuse);
  // Its period choice, over a date field (pieceFilters.js), and its sort menu (pieceSearch.js).
  checkPiecePeriod(at, node, table, refuse);
  checkPieceSorts(at, node, table, refuse);
  const presetFields = isObject(node.preset) ? Object.keys(node.preset) : [];
  if (node.preset !== undefined && !(presetFields.length && presetFields.every((key) => typed(table, key)))) {
    refuse(`${at}.preset`, 'is what every record added here is given, by field: { "<link field>": "=params.id" } on a record\'s page, so a new one belongs to it.');
  }
  if (node.remove !== undefined && typeof node.remove !== "boolean") refuse(`${at}.remove`, "is true to offer Remove in a record's form (with Undo after it).");
  if (node.where !== undefined && !isFormula(node.where)) refuse(`${at}.where`, 'is a formula of the record\'s fields keeping some records, such as "=done != true".');
  const adds = node.add !== false;
  const opensDialog = node.open === undefined || node.open === "dialog";
  if ((adds || opensDialog) && (typeof node.name !== "string" || !/^[a-z][^=]{0,29}$/u.test(node.name))) {
    refuse(`${at}.name`, 'is one record in lowercase words, such as "plant", for its buttons and forms ("Add a plant", "Remove this plant?").');
  }
  if (node.fields !== undefined && (!Array.isArray(node.fields) || !node.fields.length)) refuse(`${at}.fields`, "lists the fields its form shows, each a field name or { \"field\", \"label\"?, \"hint\"?, \"suffix\"? }.");
}

/**
 * A list piece's own icon on each row (D-334): `icon` a formula of the row giving an icon's name, toned by `iconTone`
 * (its formulas are checked as the list's leading icon's). It leads the item, as a tick's checkbox, a life ring and a
 * picture do, so it is one of them; a plain `icon` stays the piece's label's.
 */
function checkRowIcon(at, node, refuse) {
  const rowIcon = isFormula(node.icon);
  if (rowIcon && node.kind !== "list") return refuse(`${at}.icon`, "a row's own icon leads a list's item: use the list kind, or show its status with a chip.");
  if (rowIcon && ["tick", "life", "image"].some((key) => node[key] !== undefined)) {
    refuse(`${at}.icon`, "a row's icon is the item's leading part, as a tick's checkbox and a picture are: keep one of them.");
  }
  if (node.iconTone !== undefined && !rowIcon) refuse(`${at}.iconTone`, 'is the tone of each row\'s icon: give "icon" as a formula of the row too, such as "=row.done ? \\"check\\" : \\"clock\\"".');
}

/**
 * A screen with each records piece replaced by what it stands for: its list query, the part for its kind, its quick add
 * or floating button, and its add and edit dialogs, and the screen values these read; a screen without one comes back
 * as it is. Each made part is remembered with the piece's path (PIECE_ORIGINS), so the save check names the piece.
 * @param {object | undefined} screen by names
 * @param {Array<object>} tables the home's tables (fields by key)
 * @param {string} [base] the screen's path, "screens.<key>"
 */
export function expandPieces(screen, tables, base = "") {
  if (!hasPieces(screen)) return screen;
  const data = { ...(screen.data || {}) };
  const state = { ...(screen.state || {}) };
  const tail = [];
  const titles = [];
  let count = 0;
  const free = (name) => {
    let key = name;
    for (let more = 2; data[key] || state[key]; more += 1) key = `${name}_${more}`;
    return key;
  };
  const remember = (node, path, renames = {}) => {
    PIECE_ORIGINS.set(node, { path, renames });
    return node;
  };
  const expand = (list, path) => (Array.isArray(list) ? list : []).flatMap((node, index) => {
    const at = `${path}[${index}]`;
    if (!isObject(node)) return [node];
    if (node.type === "record") {
      const table = (tables || []).find((entry) => !entry.obsolete && entry.key === node.from);
      if (!table) return [remember({ ...node }, at)];
      count += 1;
      return recordParts(node, at, { table, screen, data, tail, free, remember, titles });
    }
    if (node.type !== "records") {
      const out = { ...node };
      if (Array.isArray(node.content)) out.content = expand(node.content, `${at}.content`);
      if (Array.isArray(node.tabs)) out.tabs = node.tabs.map((tab, tabIndex) => ({ ...tab, content: expand(tab?.content, `${at}.tabs[${tabIndex}].content`) }));
      return [remember(out, at)];
    }
    const table = (tables || []).find((entry) => !entry.obsolete && entry.key === node.from);
    if (!table || !KINDS[node.kind] || node.kind === "map") return [remember({ ...node }, at)];
    count += 1;
    return pieceParts(node, at, { table, data, state, tail, free, remember });
  });
  const content = expand(screen.content, `${base}.content`);
  if (!count) return screen;
  return { ...screen, ...(titles.length ? { title: titles[0] } : {}), data, state, content: [...content, ...tail] };
}

function pieceParts(node, at, { table, data, state, tail, free, remember }) {
  const title = node.title ?? `=row.${firstText(table)}`;
  const titleField = ROW_FIELD.exec(String(title))?.[1] || null;
  const name = node.name || "record";
  const rows = free(`${node.from}_shown`);
  const sort = node.order ?? node.sort ?? (node.kind === "feed" ? `-${node.time}` : node.kind === "calendar" ? node.date : node.kind === "timeline" ? node.start : titleField);
  // A search box finds records by their title, or by any field its searchIn names (pieceSearch.js), as the person types
  // (a screen value the list query reads).
  let where = node.where;
  let searchBox = null;
  const looked = searchedFields(node, table, titleField);
  if (node.search !== undefined && looked.length && !LAID_OUT.has(node.kind)) {
    const typed = free(`${node.from}_search`);
    state[typed] = { type: "string", default: "" };
    const finds = [`state.${typed} == ""`, ...looked.map((key) => `${key}.lowerAscii().contains(state.${typed}.lowerAscii())`)].join(" || ");
    where = node.where ? `=(${node.where.slice(1)}) && (${finds})` : `=${finds}`;
    searchBox = { type: "input", bind: `state.${typed}`, label: node.search, icon: "search" };
  }
  // Filter chips (D-196, D-334): a row of them for each field the piece filters by, narrowing its records in the query
  // (pieceFilters.js); a script's rows are the script's own.
  const filtered = node.rows ? { where, chips: [] } : filterChips(node, table, { data, state, free, where });
  where = filtered.where;
  // A period of a date field (D-334): a choice of days above the records, narrowing them in the query (pieceFilters.js).
  const period = periodParts(node, table, { state, free, where });
  where = period.where;
  // A sort menu (D-334): the order picked is a screen value the list query is sorted by (pieceSearch.js).
  const sorting = sortParts(node, sort, { state, free });
  data[rows] = remember(node.rows
    ? { script: node.rows.script, input: node.rows.input || {} }
    : { from: node.from, ...(where ? { where } : {}), ...(sorting.sort ? { sort: sorting.sort } : {}) }, at);
  // What every record added here is given (a link to the record whose page this is: "=params.id"), never asked for.
  const presets = isObject(node.preset) ? { preset: node.preset } : {};
  const fields = Array.isArray(node.fields) ? node.fields : typing(table).filter((key) => !Object.hasOwn(node.preset || {}, key));
  const show = (key) => (node[key] === undefined ? {} : { [key]: node[key] });
  const parts = [];
  const rowIcon = isFormula(node.icon);
  if (node.label) parts.push(remember({ type: "text", value: node.label, size: "title", ...(node.icon && !rowIcon ? { icon: node.icon } : {}) }, `${at}.label`));
  if (searchBox) parts.push(remember(searchBox, `${at}.search`));
  for (const part of period.parts) parts.push(remember(part, `${at}.period`));
  for (const part of sorting.parts) parts.push(remember(part, `${at}.sorts`));
  for (const chips of filtered.chips) parts.push(remember(chips, `${at}.filter`));

  // Opening a record: its edit form in a dialog, with Remove when the piece offers it; or its own screen.
  let onOpen;
  if (node.open === undefined || node.open === "dialog") {
    const picked = free(`${node.from}_open`);
    const dialog = free(`edit_${node.from}`);
    state[picked] = { type: "string", default: "" };
    data[picked] = { record: node.from, id: `=state.${picked}` };
    onOpen = [{ set: { state: picked, value: "=row.id" } }, { openDialog: dialog }];
    const record = `=data.${picked}`;
    tail.push(remember({
      type: "dialog",
      key: dialog,
      title: titleField ? `=data.${picked}.${titleField}` : `Edit ${name}`,
      content: [remember({
        type: "form",
        record,
        fields,
        buttons: [
          { type: "button", label: "Save", icon: "save", emphasis: "primary", disabled: "=!form.valid || !form.changed", do: [{ update: { record, set: "=form.values" } }, { closeDialog: dialog }, { notify: "Saved." }] },
          // Remove asks nothing: the record can be brought back, so the snackbar says "Removed." with Undo (D-232).
          ...(node.remove ? [{ type: "button", label: "Remove", icon: "close", emphasis: "subtle", do: [{ markObsolete: { record } }, { closeDialog: dialog }, { notify: "Removed." }] }] : [])
        ]
      }, at)]
    }, at));
  } else if (typeof node.open === "string") {
    onOpen = [{ go: { screen: node.open, params: { id: "=row.id" } } }];
  }

  // Adding: a box that adds on Enter, above the records; or the screen's floating button opening a form.
  if (node.add === "quick" && titleField) {
    parts.push(remember({ type: "input", label: `Add ${article(name)} ${name}`, icon: "add", onEnter: [{ create: { table: node.from, values: { [titleField]: "=input.value" }, ...presets } }] }, `${at}.add`));
  } else if (node.add !== false) {
    const adding = free(`add_${node.from}`);
    tail.push(remember({ type: "fab", label: `Add ${article(name)} ${name}`, icon: "add", do: [{ openDialog: adding }] }, `${at}.add`));
    tail.push(remember({
      type: "dialog",
      key: adding,
      title: `Add ${article(name)} ${name}`,
      content: [remember({
        type: "form",
        table: node.from,
        fields,
        // Never disabled while the form is wrong: pressed then, it shows each field's problem and adds nothing (AppForm.vue).
        buttons: [{ type: "button", label: "Add", icon: "add", emphasis: "primary", do: [{ create: { table: node.from, values: "=form.values", ...presets } }, { closeDialog: adding }, { notify: "Added." }] }]
      }, at)]
    }, at));
  }

  // The moves a row's value allows (D-334): a list's ⋮ menu, a card's buttons after its own.
  const movedBy = node.rows ? null : movesField(table, node.moves);
  const moves = movedBy ? moveButtons(movedBy) : [];
  // A list or cards in their own order (D-334) keep the field each move renumbers.
  const ordered = node.rows || typeof node.order !== "string" ? {} : { order: node.order };
  const shared = { rows: `=data.${rows}`, ...(node.showIf === undefined ? {} : { showIf: node.showIf }), ...(node.class === undefined ? {} : { class: node.class }) };
  const open = onOpen ? { onOpen } : {};
  let part;
  switch (node.kind) {
    case "table":
      part = { type: "table", ...shared, columns: node.columns, ...(onOpen ? { onRowClick: onOpen } : {}), ...show("groupBy"), empty: node.empty };
      break;
    case "board":
      part = { type: "board", ...shared, groupBy: node.column, title, ...(node.supporting === undefined ? {} : { subtitle: node.supporting }), ...show("chip"), ...(onOpen ? { onClick: onOpen } : {}) };
      break;
    case "calendar":
      part = { type: "calendar", ...shared, date: node.date, ...show("end"), ...show("span"), title, ...(node.supporting === undefined ? {} : { subtitle: node.supporting }), ...(onOpen ? { onClick: onOpen } : {}) };
      break;
    case "timeline":
      part = { type: "timeline", ...shared, start: node.start, end: node.end, ...(node.lane === undefined ? {} : { groupBy: node.lane }), title, ...(node.supporting === undefined ? {} : { subtitle: node.supporting }), ...(onOpen ? { onClick: onOpen } : {}) };
      break;
    case "cards":
    case "gallery":
      part = { type: node.kind, ...shared, title, ...show("supporting"), ...show("overline"), ...show("image"), ...show("chip"), ...show("groupBy"), ...(moves.length ? { actions: [...(Array.isArray(node.actions) ? node.actions : []), ...moves] } : show("actions")), ...show("onCard"), ...(node.kind === "cards" ? ordered : {}), ...open, empty: node.empty };
      break;
    case "feed":
      part = { type: "feed", ...shared, time: node.time, ...show("by"), title, text: node.text, ...show("image"), ...open, empty: node.empty };
      break;
    default: {
      const ticks = typeof node.tick === "string"
        ? { checked: `=row.${node.tick}`, do: [{ update: { record: "=row", set: { [node.tick]: true } } }] }
        : node.tick;
      // A record of a list has a face (D-177): its picture, else its title's initials.
      const avatar = node.life !== undefined ? {} : { leading: { avatar: node.image ?? title } };
      // Or its own icon, worked out from the row with its tone (D-334).
      const icon = rowIcon ? { leading: { icon: node.icon, ...(node.iconTone === undefined ? {} : { tone: node.iconTone }) } } : avatar;
      const leading = ticks ? { leading: { checkbox: ticks } } : icon;
      const chip = isObject(node.chip) ? { trailing: { chip: node.chip } } : {};
      // A switch flips its field, reading the row for which way (an empty field is off), and its Undo flips it back.
      const flip = typeof node.switch === "string" ? [{ update: { record: "=row", set: { [node.switch]: `=row.${node.switch} != true` } } }] : null;
      const toggle = flip ? { trailing: { switch: { checked: `=row.${node.switch}`, do: flip, undo: flip } } } : moves.length ? { trailing: { menu: moves } } : {};
      const colour = node.colour === undefined ? {} : { colour: node.colour };
      // Its rows picked together (D-334, selectMany.js): the list's own select, checked and run as the list's.
      part = { type: "list", ...shared, title, ...show("supporting"), ...show("overline"), ...leading, ...colour, ...show("life"), ...chip, ...toggle, ...show("groupBy"), ...ordered, ...open, ...show("select"), empty: node.empty };
    }
  }
  // A board's groupBy is the piece's column and a timeline's its lane; every other kind's keeps its name.
  const { groupBy, ...others } = RENAMED;
  parts.push(remember(part, at, part.type === "board" ? RENAMED : part.type === "timeline" ? { ...others, groupBy: "lane" } : others));
  return parts;
}

/** A record's page's own actions in its bar, at most: with Edit and Remove, the bar's MOST_BAR_ACTIONS (6). */
const RECORD_ACTIONS = 4;
const RECORD_SETTINGS = ["type", "from", "name", "title", "subtitle", "image", "focus", "fields", "chips", "notices", "actions", "moves", "edit", "remove", "showIf", "class"];

/** The save check of a record page piece (D-177): its table, its screen's id, its fields, focal value, chips and notices. */
function checkRecordPiece(at, node, { screen, tableNamed, refuse }) {
  for (const key of Object.keys(node)) {
    if (node[key] !== undefined && !RECORD_SETTINGS.includes(key)) refuse(`${at}.${key}`, `isn't a setting of record. Settings: ${RECORD_SETTINGS.slice(1, -2).join(", ")}.`);
  }
  const table = tableNamed(node.from);
  if (!table) return refuse(`${at}.from`, "names the table whose record the page shows.");
  if (screen.params?.id?.type !== "string") refuse(at, 'a record page shows the record its screen opens with: give the screen "params": { "id": { "type": "string" } }.');
  if (node.title === undefined && !firstText(table)) refuse(`${at}.title`, 'is the record\'s name, such as "=row.name".');
  const entry = (item) => typeof item === "string" || (isObject(item) && (typeof item.field === "string" || isFormula(item.value)) && (item.value === undefined || typeof item.label === "string") && (item.always === undefined || typeof item.always === "boolean"));
  if (node.fields !== undefined && (!Array.isArray(node.fields) || !node.fields.length || !node.fields.every(entry))) {
    refuse(`${at}.fields`, 'lists what the page shows, each a field\'s name, { "field", "label"?, "icon"? }, or { "value": "=row.…", "label", "icon"? }.');
  }
  if (node.focus !== undefined && !(isObject(node.focus) && node.focus.value !== undefined && typeof node.focus.label === "string")) {
    refuse(`${at}.focus`, 'is the page\'s one focal value: { "value": "=row.left", "label": "Left", "tone": "primary" | "warning" | "danger" | "neutral" or a formula }.');
  }
  for (const [key, words] of [["chips", '{ "value", "tone"?, "showIf"? }'], ["notices", '{ "text", "title"?, "tone"?, "showIf"? }']]) {
    const needed = key === "chips" ? "value" : "text";
    if (node[key] !== undefined && !(Array.isArray(node[key]) && node[key].every((item) => isObject(item) && item[needed] !== undefined))) refuse(`${at}.${key}`, `is a list, each ${words}.`);
  }
  if ((node.edit !== false || node.remove) && (typeof node.name !== "string" || !/^[a-z][^=]{0,29}$/u.test(node.name))) {
    refuse(`${at}.name`, 'is one record in lowercase words, such as "plant", for its Edit and Remove ("Edit plant", "Remove this plant?").');
  }
  // Each may ask first (`confirm`, words or a formula of the record) and offer Undo (`undo`, its steps), as a list row's
  // menu item asks and its trailing button offers Undo (D-334).
  const asks = (item) => item.confirm === undefined || (typeof item.confirm === "string" && Boolean(item.confirm.trim()));
  const undoes = (item) => item.undo === undefined || (Array.isArray(item.undo) && item.undo.length > 0);
  const action = (item) => isObject(item) && typeof item.label === "string" && Array.isArray(item.do) && item.do.length && asks(item) && undoes(item) && Object.keys(item).every((key) => ["label", "icon", "do", "confirm", "undo", "showIf"].includes(key));
  // With Edit and Remove, the bar's six (MOST_BAR_ACTIONS): two as icons, the rest in its overflow menu.
  if (node.actions !== undefined && !(Array.isArray(node.actions) && node.actions.length <= RECORD_ACTIONS && node.actions.every(action))) {
    refuse(`${at}.actions`, `is the record's own actions in the top bar, at most ${RECORD_ACTIONS}, each { "label": "Watered", "icon": "done", "do": [steps], "showIf"?: "=row.…", "confirm"?: "Mark it watered?", "undo"?: [steps] }: what a person does to this record (Edit and Remove come by themselves).`);
  }
  // Its choice field's moves (D-334) are actions of its own in the bar, so they count among them: as many as its record
  // offers at once, since it shows only the moves its value allows.
  checkPieceMoves(at, node, table, refuse);
  const moved = movesField(table, node.moves);
  const atOnce = moved ? mostMovesAtOnce(moved) : 0;
  const own = (Array.isArray(node.actions) ? node.actions.length : 0) + atOnce;
  if (moved && own > RECORD_ACTIONS) refuse(`${at}.moves`, `offer up to ${atOnce} actions at once in the top bar, and the record's own actions are at most ${RECORD_ACTIONS} with them: leave some actions out, or show the moves in a list's ⋮ menu.`);
  const formEntry = (item) => typeof item === "string" || (isObject(item) && typeof item.field === "string");
  if (node.edit !== undefined && typeof node.edit !== "boolean" && !(Array.isArray(node.edit) && node.edit.length && node.edit.every(formEntry))) {
    refuse(`${at}.edit`, 'is false for no Edit, or the fields its Edit form asks for, each a name or { "field", "label"?, "hint"?, "suffix"? } (by default the table fields the page shows).');
  }
  if (node.remove && typeof screen.parent !== "string") refuse(`${at}.remove`, 'Remove goes back to the screen listing the records: give the screen its "parent".');
}

/** A record page piece's parts: its query, head, focal value, notices, chips, fields as icon rows, and Edit and Remove. */
function recordParts(node, at, { table, screen, data, tail, free, remember, titles }) {
  // The screen's own query of this record, when it has one, so the page reads it once; else one of the piece's.
  const own = Object.keys(data).find((name) => isObject(data[name]) && data[name].record === node.from && data[name].id === "=params.id" && Object.keys(data[name]).length === 2);
  const query = own ?? free(`${node.from}_record`);
  data[query] = { record: node.from, id: "=params.id" };
  const record = `=data.${query}`;
  const read = (value) => (typeof value === "string" && value.startsWith("=") ? value.replace(/\brow\./gu, `data.${query}.`) : value);
  const label = (key) => fieldsOf(table).find((field) => field.key === key)?.label || key;
  // The page's top bar names the record, unless the screen names it itself.
  if (screen.title === undefined) titles.push(read(node.title ?? `=row.${firstText(table)}`));
  const parts = [remember({ type: "header", title: read(node.title ?? `=row.${firstText(table)}`), ...(node.subtitle === undefined ? {} : { subtitle: read(node.subtitle) }), ...(node.image === undefined ? {} : { image: read(node.image) }) }, at)];
  if (node.focus) parts.push(remember({ type: "focus", value: read(node.focus.value), label: read(node.focus.label), tone: read(node.focus.tone ?? "primary") }, `${at}.focus`));
  // Each list keeps only the entries of its shape: the save check reports the rest (checkRecordPiece).
  const listed = (value) => (Array.isArray(value) ? value : []);
  listed(node.notices).forEach((notice, index) => isObject(notice) && parts.push(remember({ type: "notice", tone: read(notice.tone ?? "primary"), text: read(notice.text), ...(notice.title === undefined ? {} : { title: read(notice.title) }), ...(notice.showIf === undefined ? {} : { showIf: read(notice.showIf) }) }, `${at}.notices[${index}]`)));
  if (listed(node.chips).some(isObject)) parts.push(remember({ type: "row", content: listed(node.chips).flatMap((chip, index) => !isObject(chip) ? [] : remember({ type: "chip", value: read(chip.value), tone: read(chip.tone ?? "neutral"), ...(chip.showIf === undefined ? {} : { showIf: read(chip.showIf) }) }, `${at}.chips[${index}]`)) }, `${at}.chips`));
  // Every row has an icon, so its words line up: its type's (the platform picks it), else one that fits what it holds.
  const iconOf = (entry) => entry.icon ?? (entry.field ? { text: "notes", number: "tag", link: "box" }[typed(table, entry.field)?.type] : "tag");
  const rows = listed(node.fields).flatMap((item, index) => {
    if (typeof item !== "string" && !isObject(item)) return [];
    const entry = typeof item === "string" ? { field: item } : item;
    const shown = entry.field ? { label: entry.label ?? label(entry.field), value: `=data.${query}.${entry.field}` } : { label: entry.label, value: read(entry.value) };
    const icon = iconOf(entry);
    // A row with nothing in it is left out, unless the page says it always shows ("always": true).
    return remember({ type: "field", ...shown, ...(icon === undefined ? {} : { icon }), ...(entry.always ? {} : { hideEmpty: true }) }, `${at}.fields[${index}]`);
  });
  if (rows.length) parts.push(remember({ type: "grid", columns: 2, content: rows }, `${at}.fields`));
  const shownFields = listed(node.fields).map(formFieldKey).filter((key) => key && typing(table).includes(key));
  const editable = Array.isArray(node.edit) ? node.edit : shownFields;
  // Its own actions first, in the bar, their formulas over the shown record; then Edit and Remove.
  const over = (value) => (value === "=row" ? record : read(value));
  const deep = (value) => {
    if (Array.isArray(value)) return value.map(deep);
    return isObject(value) ? Object.fromEntries(Object.entries(value).map(([key, inner]) => [key, deep(inner)])) : over(value);
  };
  // Each named at the action the piece wrote, as the save check names what it finds in one; its question and its Undo
  // (D-334) over the shown record too, the Undo kept to the buttons a record page makes (BAR_UNDOES).
  const button = (item, place) => {
    const made = remember({
      type: "button",
      label: item.label,
      ...(item.icon ? { icon: item.icon } : {}),
      do: deep(item.do),
      ...(item.confirm === undefined ? {} : { confirm: over(item.confirm) }),
      ...(item.undo === undefined ? {} : { undo: deep(item.undo) }),
      ...(item.showIf === undefined ? {} : { showIf: over(item.showIf) })
    }, place);
    if (made.undo !== undefined) BAR_UNDOES.add(made);
    return made;
  };
  const buttons = listed(node.actions).flatMap((item, index) => (!isObject(item) ? [] : [button(item, `${at}.actions[${index}]`)]));
  // Then the moves its value allows (D-334), each shown while the record may make it.
  const moved = movesField(table, node.moves);
  // The bar counts them as many as one record offers at once (BAR_MOVES).
  if (moved) {
    const group = { most: mostMovesAtOnce(moved) };
    buttons.push(...moveButtons(moved).map((item) => {
      const made = button(item, `${at}.moves`);
      BAR_MOVES.set(made, group);
      return made;
    }));
  }
  if (node.edit !== false && editable.length) {
    const dialog = free(`edit_${node.from}_record`);
    buttons.push({ type: "button", label: "Edit", icon: "edit", do: [{ openDialog: dialog }] });
    tail.push(remember({
      type: "dialog",
      key: dialog,
      title: `Edit ${node.name}`,
      content: [remember({
        type: "form",
        record,
        fields: editable,
        buttons: [{ type: "button", label: "Save", icon: "save", emphasis: "primary", disabled: "=!form.valid || !form.changed", do: [{ update: { record, set: "=form.values" } }, { closeDialog: dialog }, { notify: "Saved." }] }]
      }, at)]
    }, at));
  }
  // Remove asks nothing: the record can be brought back, so the snackbar says "Removed." with Undo (D-232).
  if (node.remove) {
    const remove = { type: "button", label: "Remove", icon: "close", do: [{ markObsolete: { record } }, { notify: "Removed." }, { go: { screen: screen.parent } }] };
    UNDONE_REMOVES.add(remove);
    buttons.push(remove);
  }
  if (buttons.length) parts.push(remember({ type: "actions", content: buttons }, at));
  return parts;
}

/** A screen as it runs (by names): its records pieces and line items as the parts they stand for. */
export const runningScreen = (screen, tables, base = "") => expandLines(expandPieces(screen, tables, base));

/** Each screen of a definition (by names) with its records pieces expanded; the definition itself when it has none. */
export function expandApp(definition, tables) {
  const screens = isObject(definition?.screens) ? definition.screens : null;
  if (!screens || !Object.values(screens).some(hasPieces)) return definition;
  return { ...definition, screens: Object.fromEntries(Object.entries(screens).map(([key, screen]) => [key, expandPieces(screen, tables, `screens.${key}`)])) };
}

/**
 * A free part showing a table's records that a records piece would do (D-177): the piece written out for it, or null
 * when the part does something a piece can't (rows from a script or totals, its own steps beyond opening a record).
 * The save check refuses a Builder's free part that has one, showing it.
 */
export function pieceFor(node, screen) {
  const kindOf = { list: "list", table: "table", board: "board", calendar: "calendar", timeline: "timeline" }[node?.type];
  if (!kindOf) return null;
  const query = screen?.data?.[/^=data\.(\w+)$/u.exec(String(node.rows || ""))?.[1]];
  if (!isObject(query) || typeof query.from !== "string" || Object.keys(query).some((key) => !["from", "where", "sort"].includes(key))) return null;
  const steps = node.onOpen ?? node.onRowClick ?? node.onClick;
  const go = Array.isArray(steps) && steps.length === 1 && isObject(steps[0]?.go) ? steps[0].go : null;
  const opensRecord = go && typeof go.screen === "string" && isObject(go.params) && Object.keys(go.params).length === 1 && go.params.id === "=row.id";
  // A tap that keeps the record's id and opens a dialog (its edit form) is what a piece's "open": "dialog" does.
  const opensDialog = Array.isArray(steps) && steps.length === 2 && steps[0]?.set?.value === "=row.id" && typeof steps[1]?.openDialog === "string";
  if (steps !== undefined && !opensRecord && !opensDialog) return null;
  if (["trailing", "swipe", "rowActions", "life", "search"].some((key) => node[key] !== undefined)) return null;
  const tick = node.leading?.checkbox;
  const tickField = tick ? ROW_FIELD.exec(String(tick.checked || ""))?.[1] : null;
  if (tick && !(tickField && tick.undo === undefined && Array.isArray(tick.do) && tick.do.length === 1 && tick.do[0]?.update?.record === "=row" && tick.do[0].update.set?.[tickField] === true)) return null;
  const rowIcon = isFormula(node.leading?.icon) ? node.leading : null;
  if (node.leading !== undefined && !tick && !node.leading.avatar && !rowIcon) return null;
  const piece = { type: "records", kind: kindOf, from: query.from, ...(query.where ? { where: query.where } : {}), ...(query.sort ? { sort: query.sort } : {}) };
  // Each free part's own words, under the piece's names for them.
  const words = {
    board: { groupBy: "column", subtitle: "supporting" },
    timeline: { start: "start", end: "end", groupBy: "lane", subtitle: "supporting" },
    calendar: { date: "date", end: "end", span: "span", subtitle: "supporting" },
    table: { columns: "columns", groupBy: "groupBy" },
    list: { supporting: "supporting", overline: "overline", groupBy: "groupBy" }
  }[kindOf];
  for (const [from, to] of Object.entries(words)) if (node[from] !== undefined) piece[to] = node[from];
  if (node.leading?.avatar) piece.image = node.leading.avatar;
  if (rowIcon) Object.assign(piece, { icon: rowIcon.icon }, rowIcon.tone === undefined ? {} : { iconTone: rowIcon.tone });
  if (node.title !== undefined) piece.title = node.title;
  if (tickField) piece.tick = tickField;
  piece.open = opensRecord ? go.screen : opensDialog ? "dialog" : false;
  piece.add = false;
  if (node.empty !== undefined) piece.empty = node.empty;
  return piece;
}

/** The path the save check names a part at: the piece's, for a part a piece stands for, noting its renamed settings. */
export function pieceAt(node, path, pieceNames) {
  const origin = PIECE_ORIGINS.get(node);
  if (origin && Object.keys(origin.renames).length) pieceNames?.push(origin);
  return origin?.path ?? path;
}

/** A path inside the part a piece stands for, under the piece's own name for the setting ("subtitle" is "supporting"). */
export function pieceNamed(path, pieceNames) {
  for (const { path: at, renames } of pieceNames) {
    const rest = path.startsWith(`${at}.`) ? path.slice(at.length + 1) : null;
    // The longest of the part's names first ("leading.checkbox" before "leading").
    const key = rest && Object.keys(renames).sort((a, b) => b.length - a.length).find((name) => rest === name || /^[.[]/u.test(rest.slice(name.length)) && rest.startsWith(name));
    if (key) return `${at}.${renames[key]}${rest.slice(key.length)}`;
  }
  return path;
}

/** Each free list, table, board, calendar or timeline of a screen that a records piece would do, refused with it. */
function refuseFreeRecords(base, screen, report) {
  const walk = (path, list) => (Array.isArray(list) ? list : []).forEach((node, index) => {
    const at = `${path}[${index}]`;
    walk(`${at}.content`, node?.content);
    (Array.isArray(node?.tabs) ? node.tabs : []).forEach((tab, tabIndex) => walk(`${at}.tabs[${tabIndex}].content`, tab?.content));
    // A row's button that does something and Undo takes back, on a script's rows, is a tick (D-177): a records piece's.
    const button = node?.type === "list" && !node.leading?.checkbox ? node.trailing?.button : null;
    if (isObject(button) && Array.isArray(button.undo) && fromScript(screen.data?.[/^=data\.(\w+)$/u.exec(String(node.rows || ""))?.[1]])) {
      report(`${at}.trailing.button`, `does something to each row that Undo takes back: that's ticking it off, a checkbox, never a button (D-177). Show these rows with a records piece over the script's rows and its tick: { "type": "records", "kind": "list", "from": "<the table its rows are records of>", "rows": { "script": "…", "input": { … } }, "title": "…", "tick": { "checked": "=row.<done today, true or false>", "do": ${JSON.stringify(button.do)}, "undo": ${JSON.stringify(button.undo)} }, "empty": "…" }.`);
    }
    const piece = pieceFor(node, screen);
    if (piece) {
      report(at, `shows a table's records, which a ready-made records piece does, with its form, Add and Undo (D-177): write ${JSON.stringify(piece)}, then say how a tap opens a record ("open") and how people add one ("add", with "name").`);
    }
  });
  walk(`${base}.content`, screen.content);
}

/** The records a screen shows first: its first part showing records, by the table or script they come from. */
function recordsOf(screen) {
  let found = null;
  const walk = (list) => (Array.isArray(list) ? list : []).some((node) => {
    if (!isObject(node)) return false;
    if (node.type === "records" && typeof node.from === "string") found = isObject(node.rows) ? `the script ${node.rows.script}` : `the table ${node.from}`;
    const query = screen.data?.[/^=data\.(\w+)$/u.exec(String(node.rows || ""))?.[1]];
    if (!found && ["list", "table", "board", "calendar", "timeline", ...Object.keys(SHOWN_PARTS)].includes(node.type) && isObject(query)) {
      found = typeof query.from === "string" && !query.groupBy ? `the table ${query.from}` : typeof query.script === "string" ? `the script ${query.script}`
        : typeof screen.data?.[query.of]?.script === "string" ? `the script ${screen.data[query.of].script}` : null;
    }
    return Boolean(found) || walk(node.content);
  });
  walk(screen?.content);
  return found;
}

/**
 * The Builder's main screens each show their own records (D-177): a second main screen over the records another shows
 * (the same table, or the same script's rows filtered or sorted another way) is refused, saying it's the first screen's
 * supporting pane or its headings, unless neither screen changed in the draft.
 */
export function refuseOverlappingScreens(definition, before, report) {
  const seen = new Map();
  for (const item of Array.isArray(definition?.navigation?.items) ? definition.navigation.items : []) {
    const screen = definition.screens?.[item?.screen];
    if (!isObject(screen) || item.settings === true) continue;
    const records = recordsOf(screen);
    if (!records) continue;
    const first = seen.get(records);
    const changed = (key) => JSON.stringify(definition.screens[key]) !== JSON.stringify(before?.screens?.[key]);
    if (first && (changed(first) || changed(item.screen))) {
      report(`screens.${item.screen}`, `shows ${records} again, as the main screen ${first} does: one main screen shows them, a second view of the same records (what's due, the same grouped another way) is that screen's supporting pane ({ "type": "supporting", ... }) or its headings ("groupBy"), never a second main screen in the navigation.`);
    } else if (!first) {
      seen.set(records, item.screen);
    }
  }
}

/**
 * A screen of the save check as it runs (D-177): its pieces checked, then expanded once they're whole. The Builder shows
 * a table's records with a piece: when `before` is given (its draft's screen as it was, null for a new one) and the
 * screen changed, a free part a piece would do is refused with the piece written out. Templates keep theirs.
 */
export function piecedScreen(base, screen, { screens, tableNamed, report, named, tables, before }) {
  const changed = before !== undefined && isObject(screen) && JSON.stringify(screen) !== JSON.stringify(before);
  if (changed) {
    refuseFreeRecords(base, screen, report);
    refuseMovePairs(base, screen, { tableNamed, report });
    // What the Builder improvised before its part did it (D-334), past a free part refused for its piece.
    refuseScreenBodges(base, screen, { tableNamed, report, freed: (node) => Boolean(pieceFor(node, screen)) });
  }
  return checkPieces(base, screen, { screens, tableNamed, report, named }) ? expandPieces(screen, tables, base) : screen;
}
