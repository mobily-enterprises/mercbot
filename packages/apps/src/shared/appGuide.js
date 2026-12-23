import { formFieldKey, isFormHeading, openedDialog } from "./definitions.js";
import { runningScreen } from "./library.js";
import { stepWords } from "./appTests.js";
import { CARD_BUTTONS_MOST, checkboxUndo } from "./listParts.js";
import { barPlaces } from "./screenShape.js";
import { REPEAT_UNITS, repeatByNames } from "./repeats.js";
import { accessOf } from "./tableAccess.js";
import { togetherWords, uniqueTogetherOf } from "./uniqueTogether.js";

// The app guide (D-147): everything about an app, in plain labelled text, written by Mercbot the same way for every app,
// so the app's bot knows it fully. Pure: the same app gives the same text byte for byte (no AI, no clock; every object's
// keys sorted, as the database keeps them in its own order). Made once per version as it's saved or published, and read
// in the cached start of the bot's prompt (apps.js, botAgent.js), never per turn.

/**
 * The longest guide; past it the screens' details go first, then the end is cut, saying so. 48,000 since the guide
 * names cards, galleries, feeds and a record page's parts (D-147, amended 2026-12-22): Learn to program's, the longest
 * template's, stays whole.
 */
export const GUIDE_LIMIT = 48000;
// The longest a formula or a text is quoted in the guide.
const QUOTE = 160;

const sortedKeys = (object) => Object.keys(object && typeof object === "object" ? object : {}).sort();
// A value with its objects' keys in order, so a guide reads the same however the database returns them.
const ordered = (value) => {
  if (Array.isArray(value)) return value.map(ordered);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(sortedKeys(value).map((key) => [key, ordered(value[key])]));
};
const said = (value) => {
  const text = typeof value === "string" ? value : JSON.stringify(ordered(value ?? ""));
  return text.length > QUOTE ? `${text.slice(0, QUOTE)}…` : text;
};
const words = (key) => String(key).replace(/[_-]+/gu, " ");

/** A screen's title as people see it: its navigation label, else its key in words. */
function screenTitle(definition, key) {
  const item = (definition.navigation?.items || []).find((entry) => entry.screen === key);
  return item?.label || words(key);
}

/** The screens in a stable order: the first screen, then the navigation's, then the rest by key. */
function screenOrder(definition) {
  const keys = sortedKeys(definition.screens);
  const first = [definition.home, ...(definition.navigation?.items || []).map((item) => item.screen)].filter((key) => keys.includes(key));
  return [...new Set([...first, ...keys])];
}

/** A table by key or id, as the registry has it. */
const tableFinder = (tables) => (name) => tables.find((table) => !table.obsolete && (table.key === name || table.id === name)) || null;

/**
 * Whether a table's records are private to some people (D-138): the guide, one text for everyone the app's bot talks
 * with, never describes its fields, choices or formulas.
 */
const isHidden = (table) => Boolean(table) && accessOf(table).read !== "everyone";

/** A table named in words: "Lessons (prog_lessons)". */
const tableWords = (table, name) => (table ? `${table.label || words(table.key)} (${table.key})` : `${name}`);

/** What one query reads, in words. */
function queryLine(name, query, tableOf) {
  if (query?.script) return `- ${name}: what the script ${query.script} answers${query.input ? `, given ${said(query.input)}` : ""}`;
  if (query?.of !== undefined) return `- ${name}: the list ${said(query.pick)} of what ${said(query.of)} answers`;
  const table = tableOf(query?.record || query?.from);
  const what = query?.record ? `one record of ${tableWords(table, query.record)}${query.id ? ` (the one ${said(query.id)})` : ""}` : `records of ${tableWords(table, query?.from)}`;
  const details = [
    query?.where ? `where ${said(query.where)}` : "",
    query?.groupBy ? `totals by ${[].concat(query.groupBy).join(", ")}${query.by ? ` (${query.by})` : ""}` : "",
    query?.sum ? `adding up ${[].concat(query.sum).join(", ")}` : "",
    query?.avg ? `averaging ${[].concat(query.avg).join(", ")}` : "",
    query?.grandTotal ? "with a grand total" : "",
    // How often each group runs out (D-164).
    query?.every ? `how often, by ${query.every.date}${query.every.amount ? ` and ${query.every.amount}` : ""} (last, perDay, usualDays, lastsDays, dueOn)` : "",
    query?.sort ? `sorted by ${[].concat(query.sort).join(", ")}` : "",
    query?.limit ? `at most ${query.limit}` : ""
  ].filter(Boolean);
  return `- ${name}: ${what}${details.length ? `, ${details.join(", ")}` : ""}`;
}

/** The row's fields a script is given, in words (" with the row's item, qty"), or "": a script's row's steps hand them on (D-166). */
function rowFieldsWords(input) {
  const fields = Object.values(input || {}).flatMap((value) => [...String(value).matchAll(/\brow\.(\w+)/gu)].map((found) => found[1]));
  return fields.length ? ` with the row's ${[...new Set(fields)].join(", ")}` : "";
}

/** What a button's steps do, in words. */
function stepsWords(steps, scriptOf) {
  return [].concat(steps || []).map((step) => {
    const [kind] = sortedKeys(step);
    const value = step?.[kind];
    if (kind === "go") return `opens the screen ${value?.screen}${value?.params ? ` with ${said(value.params)}` : ""}`;
    if (kind === "create") {
      const fields = typeof value?.values === "string" ? said(value.values) : sortedKeys(value?.values).join(", ");
      return `adds a record to ${value?.table}${fields ? ` (${fields})` : ""}`;
    }
    if (kind === "update") {
      const fields = typeof value?.set === "string" ? said(value.set) : sortedKeys(value?.set).join(", ");
      return `changes ${said(value?.record ?? "the record")}${fields ? ` (${fields})` : ""}`;
    }
    if (kind === "markObsolete") return `puts away ${said(value?.record)}`;
    if (kind === "notify") return `says ${said(value)}`;
    if (kind === "celebrate") return `celebrates with ${said(value)}`;
    if (kind === "open") return `opens ${said(value)}`;
    if (kind === "copy") return `copies ${said(value)}`;
    if (kind === "share") return `shares ${said(value?.text ?? "")}${value?.url ? ` with ${said(value.url)}` : ""}`;
    if (kind === "openDialog") return `opens the dialog ${openedDialog(value)}${value?.row ? " with its row" : ""}`; // with the row it is on (D-334)
    if (kind === "closeDialog") return `closes the dialog ${value}`;
    if (kind === "askBot") return `asks the bot ${value?.bot ?? "the main bot"} to ${said(value?.task ?? value?.prompt ?? "")}`;
    if (kind === "runScript") return `runs the script ${value?.script}${rowFieldsWords(value?.input)}${scriptOf(value?.script) ? "" : " (not saved yet)"}`;
    if (kind === "set") return `sets ${value?.state} to ${said(value?.value)}`;
    if (kind === "if") return `if ${said(value?.when)}: ${stepsWords(value?.then, scriptOf) || "nothing"}${value?.else ? `; else ${stepsWords(value.else, scriptOf)}` : ""}`;
    return kind ? `${kind}` : "";
  }).filter(Boolean).join(", then ");
}

const shownWhen = (node) => (node?.showIf ? ` (shown when ${said(node.showIf)})` : "");

/** One button, in words. */
function buttonLine(button, scriptOf) {
  const confirm = button?.confirm ? `asks first (${said(button.confirm)}), then ` : "";
  return `button ${said(button?.label ?? "")}: ${confirm}${stepsWords(button?.do, scriptOf) || "does nothing"}${shownWhen(button)}`;
}

/** A text field's suffix (its unit) and helper text (D-170 amended), as words after its name. */
const helperWords = (item) => `${item?.suffix ? `, in ${item.suffix}` : ""}${item?.hint ? `, its hint: ${item.hint}` : ""}`;

/** A form's fields, by label and key, with each one's unit and hint, and its section headings in their places. */
const formFields = (fields) => [].concat(fields || []).map((field) => {
  if (isFormHeading(field)) return `heading "${field.heading}"`;
  const key = formFieldKey(field);
  const label = typeof field === "object" && field?.label ? `${field.label} ` : "";
  return `${label}(${key}${typeof field === "object" ? helperWords(field) : ""})`;
}).join(", ");

/**
 * The lines of one screen's parts, indented by depth; `brief` keeps only what acts (forms, buttons, lists) when the
 * guide is too long.
 */
function partLines(nodes, depth, { scriptOf, brief, data = {} }) {
  const lines = [];
  const pad = "  ".repeat(depth);
  const add = (text) => lines.push(`${pad}- ${text}`);
  const inner = (children, deeper = 0) => lines.push(...partLines(children, depth + deeper, { scriptOf, brief, data }));
  for (const node of [].concat(nodes || [])) {
    const type = node && typeof node === "object" ? node.type : "";
    if (type === "row" || type === "grid") {
      inner(node.content);
    } else if (type === "callout" && node.content !== undefined) {
      // A callout around parts (D-334): its parts, a button among them kept in a shortened guide.
      if (!brief) add(`${node.tone || "primary"} callout:${shownWhen(node)}`);
      inner(node.content, brief ? 0 : 1);
    } else if (SHOWS[type]) {
      if (!brief) add(`${SHOWS[type](node)}${shownWhen(node)}`);
    } else if (ACTS[type]) {
      const [line, ...under] = [].concat(ACTS[type](node, scriptOf, data));
      add(line);
      lines.push(...under.map((each) => `${pad}  - ${each}`));
    } else if (type === "tabs" || type === "dialog") {
      const sections = type === "tabs" ? [].concat(node.tabs || []) : [node];
      for (const section of sections) {
        add(type === "tabs" ? `tab ${said(section?.title ?? section?.label ?? "")}` : `dialog ${said(node.title ?? node.key)} (${node.key})`);
        inner(section?.content, 1);
      }
    } else if (type === "supporting") {
      // The screen's supporting pane (D-170), drawn beside the screen on a wide window; on a narrower one under it only
      // when it says so, else not at all (it repeats what the screen shows).
      add(`the supporting pane${node.label ? ` ${said(node.label)}` : ""} (beside the screen on a wide window, ${node.narrow === "below" ? "under it on a narrower one" : "not shown on a narrower one"}):`);
      inner(node.content, 1);
    } else if (type === "actions") {
      // The screen's top bar's actions (D-170), each where the bar draws it, so the bot can say where to press.
      add("the top bar's actions (on a phone only the first icon stays an icon, the rest in its ⋮ menu):");
      for (const { button, place } of barPlaces(node.content)) lines.push(`${pad}  - ${place === "icon" ? "as an icon" : "in its ⋮ menu"}, ${buttonLine(button, scriptOf)}${button.undo ? `; its Undo ${stepsWords(button.undo, scriptOf)}` : ""}`);
    }
  }
  return lines;
}

// What a part that only shows says (left out of a shortened guide).
const SHOWS = {
  text: (node) => `${node.tone === "muted" ? "muted " : ""}text${node.format === "markdown" ? " in Markdown" : ""}: ${said(node.value)}`,
  callout: (node) => `${node.tone || "primary"} callout: ${said(node.value)}`,
  code: (node) => `code${node.language ? ` in ${node.language}` : ""}, with Copy: ${said(node.value)}`,
  chip: (node) => `chip: ${said(node.value)}`,
  field: (node) => `${said(node.label ?? "")}: ${said(node.value)}`,
  totals: (node) => `totals ${said(node.label ?? "")} of ${said(node.rows)}`,
  chart: (node) => `${node.kind || "bar"} chart ${said(node.label ?? "")} of ${said(node.rows)}`,
  progress: (node) => `progress bar ${said(node.label ?? "")}: ${said(node.value)} of ${said(node.max ?? 100)}`,
  // A timer (D-334): the moment it counts up from or down to, and its stop.
  timer: (node) => `timer ${said(node.label ?? "")}: ${node.to === undefined ? `counts up from ${said(node.from)}` : `counts down to ${said(node.to)}`}${node.stop === undefined ? "" : `, stops at ${said(node.stop)}`}`,
  // A record page's head, focal value and notices (D-177, library.js recordParts).
  header: (node) => `header: ${said(node.title ?? "")}${node.subtitle === undefined ? "" : `, under it ${said(node.subtitle)}`}`,
  focus: (node) => `focal value ${said(node.label ?? "")}: ${said(node.value)}`,
  notice: (node) => `${typeof node.tone === "string" && !node.tone.startsWith("=") ? node.tone : "primary"} notice${node.title === undefined ? "" : ` ${said(node.title)}`}: ${said(node.text)}`
};
const columnName = (column) => (typeof column === "string" ? column : column?.label || column?.field || column?.value);
const cards = (node) => `${node.type} of ${said(node.rows)}${node.groupBy ? ` by ${node.groupBy}` : ""}${node.move ? ", cards move their records" : ""}`;
/**
 * Cards, a gallery or a feed (D-177): each record's lines, what tapping one does, and a card's buttons (D-328), the
 * first `onCard` of them (all, up to five, when it doesn't say) on the card and the rest in its ⋮ menu.
 */
const shownRecords = (node, scriptOf) => {
  const actions = [].concat(node.actions || []).filter((action) => action && typeof action === "object");
  const onCard = Number.isInteger(node.onCard) ? node.onCard : Math.min(actions.length, CARD_BUTTONS_MOST);
  const undo = (action) => (action.undo ? `; its Undo ${stepsWords(action.undo, scriptOf)}` : "");
  return [
    `${node.type} of ${said(node.rows)}, each ${said(node.title ?? "")}${node.supporting ? ` over ${said(node.supporting)}` : ""}${node.type === "feed" ? `, newest first by ${node.time}, its words ${said(node.text ?? "")}` : ""}${node.groupBy ? `, under headings by ${said(node.groupBy)}` : ""}${shownWhen(node)}`,
    ...(node.onOpen ? [`tapping one ${stepsWords(node.onOpen, scriptOf)}`] : []),
    ...actions.map((action, index) => `${index < onCard ? "on each card" : "in each card's menu"}, ${buttonLine(action, scriptOf)}${undo(action)}`)
  ];
};
// What a part that acts or lists says, kept in a shortened guide, then the lines under it.
const ACTS = {
  button: (node, scriptOf) => buttonLine(node, scriptOf),
  input: (node, scriptOf) => [
    `${node.onSave ? `box ${said(node.label ?? "")} showing ${said(node.value ?? "")}` : node.bind ? `box ${said(node.label ?? "")} for the screen's ${node.bind}` : `quick-add box ${said(node.label ?? "")}`}${helperWords(node)}`,
    ...(node.onEnter ? [`pressing Enter in it ${stepsWords(node.onEnter, scriptOf)}, with what was typed as input.value`] : []),
    ...(node.onSave ? [`pressing Enter in it, or leaving it changed, ${stepsWords(node.onSave, scriptOf)}, with what was typed as input.value`] : []),
    ...(node.suggest ? [`suggests the titles of ${said(node.suggest)} as you type`] : [])
  ],
  table: (node, scriptOf) => {
    const columns = [].concat(node.columns || []).map(columnName).join(", ");
    return [
      `list of ${said(node.rows)}${columns ? `, columns ${columns}` : ""}${node.search ? ", searchable" : ""}${node.groupBy ? `, under headings by ${said(node.groupBy)}` : ""}${shownWhen(node)}`,
      ...(node.onRowClick ? [`clicking a row ${stepsWords(node.onRowClick, scriptOf)}`] : []),
      ...(node.swipe?.do ? [`swiping a row left (or its ${said(node.swipe.label)} button) ${stepsWords(node.swipe.do, scriptOf)}${node.swipe.undo ? `; its Undo ${stepsWords(node.swipe.undo, scriptOf)}` : ""}`] : []),
      ...[].concat(node.rowActions || []).map((action) => `on each row, ${buttonLine(action, scriptOf)}`)
    ];
  },
  form: (node, scriptOf) => [
    `form ${node.record ? `on ${said(node.record)}` : `adding to ${node.table}`}: ${formFields(node.fields)}${shownWhen(node)}`,
    ...[].concat(node.buttons || []).map((button) => buttonLine(button, scriptOf)),
    ...(node.onSubmit ? ["after it's added, sends what onSubmit says"] : [])
  ],
  // Material 3's list, filter chips and FAB (D-167): what a tap on each does.
  list: (node, scriptOf, data = {}) => {
    const checkbox = node.leading?.checkbox;
    // Unticking is its own undo, else setting back what its tick set (D-173), which the platform does by itself.
    const untick = checkbox ? checkboxUndo(checkbox) : null;
    const trailing = node.trailing || {};
    // A list query's records come a page at a time (its limit, else 100), with Show more at the list's end.
    const query = data[/^=data\.(\w+)$/u.exec(String(node.rows ?? ""))?.[1]];
    const paged = query?.from && !query.groupBy ? ", a page at a time with Show more at its end" : "";
    return [
      `list of ${said(node.rows)}, each item ${said(node.title ?? "")}${node.supporting ? ` over ${said(node.supporting)}` : ""}${node.groupBy ? `, under headings by ${said(node.groupBy)}` : ""}${paged}${shownWhen(node)}`,
      ...(node.onOpen ? [`tapping an item ${stepsWords(node.onOpen, scriptOf)}`] : []),
      ...(checkbox ? [`its checkbox, ticked when ${said(checkbox.checked)}: ticking it ${stepsWords(checkbox.do, scriptOf)}${untick ? `; unticking it ${stepsWords(untick, scriptOf)}` : ""}`] : []),
      // An item's life indicator (D-171), and a trailing button the snackbar's Undo undoes.
      // Its colour follows its days left when it has them, else the share used (appLife.js lifeBand).
      ...(node.life ? [`its life indicator: ${said(node.life.used ?? "")} of its life used (its arc), coloured by ${node.life.days !== undefined ? `its days left ${said(node.life.days)} (green, amber from 3 days, red on the last 2, a red disc past it)` : "the share of its life used (green under half, amber from half, red from three quarters, a red disc once all of it is used)"}, with its words ${said(node.life.label ?? "")}`] : []),
      ...(trailing.button ? [`on each item, ${buttonLine(trailing.button, scriptOf)}${trailing.button.undo ? `; its Undo ${stepsWords(trailing.button.undo, scriptOf)}` : ""}`] : []),
      ...[].concat(trailing.menu || []).map((item) => `in each item's menu, ${buttonLine(item, scriptOf)}`),
      // An on/off setting at each item's end, saved at once with Undo.
      ...(trailing.switch ? [`on each item, a switch${trailing.switch.label ? ` ${said(trailing.switch.label)}` : ""}, on when ${said(trailing.switch.checked ?? "")}: flipping it ${stepsWords(trailing.switch.do, scriptOf)}; its Undo ${stepsWords(trailing.switch.undo, scriptOf)}`] : []),
      ...(node.swipe?.do ? [`swiping an item left (or its ${said(node.swipe.label)} button) ${stepsWords(node.swipe.do, scriptOf)}${node.swipe.undo ? `; its Undo ${stepsWords(node.swipe.undo, scriptOf)}` : ""}`] : [])
    ];
  },
  chips: (node, scriptOf) => `filter chips of ${said(node.rows)}, each ${said(node.label ?? "")}, picked when ${said(node.selected ?? "")}; tapping one ${stepsWords(node.do, scriptOf) || "does nothing"}${shownWhen(node)}`,
  select: (node) => `a select ${said(node.label ?? "")} of ${said(node.rows)}, each ${said(node.option ?? "")}, picking ${node.multiple ? "several (a list)" : "one"} into ${node.bind} (nothing picked: all)${shownWhen(node)}`,
  segmented: (node) => `a segmented button ${said(node.label ?? "")} choosing one of ${[].concat(node.options || []).map((option) => said(option?.label ?? "")).join(", ")} into ${node.bind}${shownWhen(node)}`,
  fab: (node, scriptOf) => `floating button ${said(node.label ?? "")}: ${stepsWords(node.do, scriptOf) || "does nothing"}${shownWhen(node)}`,
  view: (node) => `the view ${node.view}${node.copy ? " (the app's own copy)" : ""}`,
  board: cards,
  calendar: cards,
  timeline: cards,
  cards: shownRecords,
  gallery: shownRecords,
  feed: shownRecords
};

/** One screen: its title and key, how it opens, what it reads and what it shows. */
function screenSection(definition, key, { tableOf, scriptOf, brief, tables }) {
  const screen = runningScreen(definition.screens[key], tables) || {};
  const params = sortedKeys(screen.params);
  const lines = [`### ${screenTitle(definition, key)} (screen ${key})${screen.public === true ? ", public: visitors open it" : ""}`];
  if (params.length) lines.push(`Opened with: ${params.join(", ")}`);
  // Below the top level, the app's bar shows its title after the shell's Up (D-167); its parent says where it sits.
  if (screen.title !== undefined) lines.push(`Its title: ${said(screen.title)}`);
  if (screen.parent) lines.push(`It sits under the screen ${screen.parent}`);
  const state = sortedKeys(screen.state);
  if (state.length && !brief) lines.push(`Its own values: ${state.join(", ")}`);
  const data = sortedKeys(screen.data);
  if (data.length) lines.push("Reads:", ...data.map((name) => queryLine(name, screen.data[name], tableOf)));
  const shown = partLines(screen.content, 0, { scriptOf, brief, data: screen.data || {} });
  if (shown.length) lines.push("Shows:", ...shown);
  return lines.join("\n");
}

/** One field of a table, in words: its label, key, type and what it holds. */
function fieldLine(field, tableOf, fieldOf) {
  const options = field.options || {};
  const bits = [field.type];
  if (options.required) bits.push("required");
  if (options.owner) bits.push("whose record it is: each person sees only their own");
  if (options.choices?.length) bits.push(`one of ${options.choices.join(", ")}`);
  if (field.type === "link") bits.push(`links to ${tableWords(tableOf(options.target), options.target)}${options.unique ? ", one record each" : ""}`);
  if (options.multiple) bits.push("holds several");
  if (options.formula) bits.push(`calculated: ${said(options.formula)}`);
  if (options.rollup) {
    const { measure, from, link, field: added, where } = options.rollup;
    const source = tableOf(from);
    // A private table's own fields aren't named (isHidden): only what the roll-up adds up.
    if (isHidden(source)) {
      bits.push(`roll-up: the ${measure} of ${tableWords(source, from)}, a private table`);
      return `- ${field.label || words(field.key)} (${field.key}): ${bits.join(", ")}`;
    }
    const of = added ? ` of ${fieldOf(source, added)?.key ?? added}` : "";
    // Its filter keeps its fields by id: they're named here.
    const filter = where ? String(where).replace(/\bf_[0-9a-z]{16}\b/gu, (id) => fieldOf(source, id)?.key ?? id) : "";
    const by = `${tableWords(source, from)} by ${fieldOf(source, link)?.key ?? link}${filter ? ` where ${said(filter)}` : ""}`;
    // A streak or today (D-334) is worked out for today as records are read, so lists can't filter or sort by it.
    const on = fieldOf(source, added)?.key ?? added;
    const day = { streak: `days in a row, up to today, with a record of ${by} on its ${on}`, today: `whether a record of ${by} has today as its ${on}` }[measure];
    bits.push(day ? `roll-up: ${day}, worked out as records are read (no filter or sort)` : `roll-up: the ${measure}${of} of ${by}`);
  }
  for (const check of ["min", "max", "pattern"]) if (options[check] !== undefined) bits.push(`${check} ${said(options[check])}`);
  if (options.unique && field.type !== "link") bits.push("unique");
  return `- ${field.label || words(field.key)} (${field.key}): ${bits.join(", ")}`;
}

/**
 * The tables an app uses: those its screens and scripts name, with the tables they link to, by key. A private table
 * (isHidden) is among them only when the app names it, and its links lead nowhere further.
 */
function tablesUsed(definition, scripts, tableOf) {
  const names = new Set();
  const walk = (value) => {
    if (Array.isArray(value)) return value.forEach(walk);
    if (!value || typeof value !== "object") return;
    for (const key of ["from", "record", "table"]) if (typeof value[key] === "string" && tableOf(value[key])) names.add(tableOf(value[key]).key);
    Object.values(value).forEach(walk);
  };
  walk(definition.screens);
  for (const script of scripts) {
    for (const name of [script.settings?.table, script.settings?.watch?.table]) if (tableOf(name)) names.add(tableOf(name).key);
  }
  for (const name of [...names].filter((key) => !isHidden(tableOf(key)))) {
    for (const field of tableOf(name).fields.filter((entry) => !entry.obsolete && entry.type === "link")) {
      const target = tableOf(field.options?.target);
      if (target && !isHidden(target)) names.add(target.key);
    }
  }
  return [...names].sort().map(tableOf);
}

/** A repeating table's repeat in words (D-334), after its name; nothing for a table that doesn't repeat. */
function repeatWords(table) {
  const repeat = repeatByNames(table);
  if (!repeat) return "";
  const unit = REPEAT_UNITS.includes(repeat.unit) ? `${repeat.unit}s` : `units its ${repeat.unit} says`;
  return `, repeating: a record turning done (${repeat.done}) makes the next one, its ${repeat.date} moved on ${repeat.every} ${unit}, linked by previous; undone, that one goes`;
}

/** A table's fields unique together in words (D-334), after its name; nothing for a table without them. */
const togetherSentence = (table) =>
  uniqueTogetherOf(table).map(({ fields }) => `, no two records with the same ${togetherWords(fields)} together`).join("");

/** One table: its name, whose its records are, and each live field; a private one, its name alone. */
function tableSection(table, tableOf) {
  if (isHidden(table)) return `### ${tableWords(table)}, private: only some people may see it, so its fields aren't described here`;
  const fieldOf = (source, idOrKey) => source?.fields.find((field) => field.id === idOrKey || field.key === idOrKey) || null;
  const live = table.fields.filter((field) => !field.obsolete);
  const personal = live.some((field) => field.options?.owner);
  // Not hidden, so everyone reads it; a table only some people change says so (D-138).
  const kept = personal
    ? ", each person's own: everyone sees and changes only their own records"
    : accessOf(table).change !== "everyone" ? ", everyone sees it, and only some people may change it" : "";
  const heading = `### ${tableWords(table)}${kept}${repeatWords(table)}${togetherSentence(table)}`;
  return [heading, ...live.map((field) => fieldLine(field, tableOf, fieldOf))].join("\n");
}

/**
 * When a script runs, in words. A version's scripts keep their table by id (scripts.js): it is named by its key, as the
 * Builder writes it.
 */
function scriptWhen(script, tableOf) {
  const settings = script.settings || {};
  const tableKey = (name) => tableOf(name)?.key ?? name;
  if (script.kind === "action") return "a button runs it";
  if (script.kind === "source") return "a screen reads what it answers";
  if (script.kind === "function") return `formulas call it${settings.params?.length ? ` with ${settings.params.join(", ")}` : ""}`;
  if (script.kind === "rule") {
    // A rule on markObsolete runs as a record is put away (D-301), which saves nothing.
    const on = [].concat(settings.on || ["any change"]);
    const saved = on.filter((action) => action !== "markObsolete");
    const table = tableKey(settings.table);
    return [
      ...(saved.length ? [`before ${saved.join(" and ")} of ${table} records are saved`] : []),
      ...(on.includes("markObsolete") ? [`before a ${table} record is put away`] : [])
    ].join(", and ");
  }
  if (settings.watch) {
    const on = [].concat(settings.watch.on || "any").join(" and ");
    return `when ${tableKey(settings.watch.table)} records change (${on})${settings.watch.condition ? `, if ${said(settings.watch.condition)}` : ""}`;
  }
  return settings.every ? `every ${said(settings.every)}${settings.at ? ` at ${settings.at}` : ""}${settings.timeZone ? ` (${settings.timeZone})` : ""}` : "on a schedule";
}

/**
 * The app's functions its bot calls (D-164): each source or action script with a `tool`, what it does, whether it
 * changes records, and its inputs with their types.
 */
function toolsSection(scripts) {
  const tools = scripts.filter((script) => script.settings?.tool);
  if (!tools.length) return "";
  const line = ({ key, settings: { tool } }) => {
    const inputs = sortedKeys(tool.input).map((name) => `${name} (${tool.input[name]})`).join(", ");
    return `- ${key}${tool.writes ? " (changes records)" : ""}: ${said(tool.description || "").replace(/\.$/u, "")}. Input: ${inputs || "none"}`;
  };
  return ["## Tools", 'Call them with app_call { app: "<this app\'s slug>", tool, input }.', ...tools.map(line)].join("\n");
}

/** The app's own tests (D-175), a line each: what they are for, and that the Builder keeps them. */
function testsSection(tests) {
  const list = (Array.isArray(tests) ? tests : []).filter((test) => test && typeof test.name === "string");
  if (!list.length) return "";
  return [
    "## Tests",
    "Its tests replay what a person does and see what they get, on their own practice data, with each save and before Publish; the Builder keeps them with app_test_save and app_test_run.",
    ...list.map((test) => `- ${said(test.name)} (${stepWords(test)})`)
  ].join("\n");
}

/**
 * The guide of one app version. `app` is { name, description, definition (by names, as the Builder writes it), tables
 * (the home's, as the registry has them), scripts ([{ key, kind, summary, settings }], the version's) }.
 * @returns {string}
 */
export function appGuide({ name = "", description = "", definition, tables = [], scripts = [] }) {
  const app = definition && typeof definition === "object" ? definition : {};
  const tableOf = tableFinder(tables);
  const ordered = [...scripts].sort((a, b) => String(a.key).localeCompare(String(b.key)));
  const scriptOf = (key) => ordered.find((script) => script.key === key) || null;
  const keys = app.screens ? screenOrder(app) : [];
  const head = [
    `# The app guide of "${name}"`,
    "Written by Mercbot from the app itself: its screens, tables and scripts as they are in this version.",
    ...(description ? [`What it's for: ${description}`] : []),
    ...(keys.length ? [`It opens on ${screenTitle(app, app.home)} (screen ${app.home}).`] : []),
    ...(app.navigation?.items?.length
      // The platform draws it, by the window (D-168): an older definition's `style` changes nothing.
      ? [`Its navigation (a bottom bar on a phone, a rail wider): ${app.navigation.items.map((item) => `${item.label} (${item.screen}${item.settings === true ? ", under Settings" : ""})`).join(", ")}.`]
      : [])
  ].join("\n");
  const rest = (brief) => [
    keys.length ? ["## Screens", ...keys.map((key) => screenSection(app, key, { tableOf, scriptOf, brief, tables }))].join("\n\n") : "",
    ...(app.public?.home ? [`## What visitors reach\nA public app: visitors start on the screen ${app.public.home} and reach only its public screens.`] : []),
    ["## Tables", ...tablesUsed(app, ordered, tableOf).map((table) => tableSection(table, tableOf))].join("\n\n"),
    toolsSection(ordered),
    testsSection(app.tests),
    ordered.length ? ["## Scripts", ...ordered.map((script) => `- ${script.key} (${script.kind}, ${scriptWhen(script, tableOf)}): ${said(script.summary || "")}`)].join("\n") : ""
  ].filter(Boolean).join("\n\n");
  let text = `${head}\n\n${rest(false)}`;
  if (text.length > GUIDE_LIMIT) text = `${head}\n(The screens are shortened: only what acts on them is listed, as the whole guide is long.)\n\n${rest(true)}`;
  const cut = "\n(The rest of this guide is left out: it's longer than Mercbot keeps.)";
  return text.length > GUIDE_LIMIT ? `${text.slice(0, GUIDE_LIMIT - cut.length)}${cut}` : text;
}
