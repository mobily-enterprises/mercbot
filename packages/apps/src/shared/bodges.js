import { isObject } from "./definitions.js";
import { CHIP_TONES, fromScript } from "./listParts.js";

// What Builders improvised before the apps had a part for the job (D-334), refused in the save check's own words, each
// pointing to the part or setting that does it: a named formula giving a choice's tone, colour or icon (the choice
// values' looks), a date's words or band worked out against today() (dateWords, dateBand), a screen value holding a
// row's id for a dialog (openDialog with its row), two buttons adding and taking away a fixed amount (a saving box's
// step), two buttons or chips shown by opposite showIfs over one value (one control: a checkbox, a switch, a form's
// yes/no, one button or chip whose words are a formula), a style boxing a text (a callout) and a rule copying a linked
// record's field (a lookup). Button pairs setting a choice field are pieceMoves.js's. Each holds only what the Builder
// changes, so an app or a template stored with the older shape loads and saves as it did.

const LITERAL = /"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)'/gu;
/** The words a formula writes out in quotes. */
const literalsOf = (formula) => [...String(formula).matchAll(LITERAL)].map(([, double, single]) => double ?? single);

const TODAY = /\btoday\(\s*\)/u;
// A date's words as Builders wrote them, and the bands they grouped dates into.
const DAY_WORDS = /\b(?:today|tomorrow|yesterday|overdue|late|ago)\b/iu;
const BAND_WORDS = /^(?:this week|next week|this month|later|soon|upcoming|no date)$/iu;
const WORDS = 'works out a date\'s words against today() by hand: use dateWords(<date>), which says "Today", "Tomorrow", "Yesterday", "In 5 days", "3 days late" or "on 16 Mar", counting from the home\'s today.';
const BAND = 'sorts dates into bands against today() by hand: use dateBand(<date>), which is "Overdue", "Today", "This week", "Later" or "No date", and a groupBy of it heads the rows in the bands\' order.';

/**
 * A formula with every value it compares to taken out (`x == "overdue"`, `"a" != x`, `x in ["a", "b"]`): what a screen
 * value or a field holds, never words a person reads.
 */
const withoutCompared = (formula) => String(formula)
  .replace(/(?:==|!=)\s*(?:"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')/gu, " ")
  .replace(/(?:"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')\s*(?:==|!=)/gu, " ")
  .replace(/\bin\s*\[[^\]]*\]/gu, " ");

/**
 * Why a formula is a date's words or band worked out by hand (it compares to today() and writes a day's or a band's
 * words), or null: a grouping of it, or one writing a band's words, is dateBand's. The words it only compares (a filter
 * chip's "overdue") are none it writes.
 */
export function handMadeDates(formula, { grouping = false } = {}) {
  if (typeof formula !== "string" || !formula.startsWith("=") || !TODAY.test(formula)) return null;
  const words = literalsOf(withoutCompared(formula));
  const band = words.some((word) => BAND_WORDS.test(word.trim()));
  if (!band && !words.some((word) => DAY_WORDS.test(word))) return null;
  return grouping || band ? BAND : WORDS;
}

/** A table's name as its owner: "tasks' status", "stock's level". */
const whose = (key) => (key.endsWith("s") ? `${key}'` : `${key}'s`);

/**
 * A named formula mapping a choice field's values to looks: it compares to two or more of one choice field's values
 * and gives two or more tones, colours or icons. Answers the refusal, or null.
 * @param {object} entry the named formula, { params, formula }
 * @param {object[]} tables the home's live tables
 * @param {readonly string[]} icons the icons a look may have
 */
export function handMadeLooks(entry, tables, icons) {
  if (!isObject(entry) || typeof entry.formula !== "string") return null;
  const words = literalsOf(entry.formula);
  for (const table of tables) {
    for (const field of table.fields.filter((each) => !each.obsolete && each.type === "choice")) {
      const choices = (Array.isArray(field.options?.choices) ? field.options.choices : []).map(String);
      const compared = choices.filter((choice) => words.includes(choice));
      if (compared.length < 2) continue;
      const looks = words.filter((word) => !choices.includes(word));
      const tones = looks.filter((word) => CHIP_TONES.includes(word));
      const shown = looks.filter((word) => icons.includes(word));
      if (tones.length < 2 && shown.length < 2) continue;
      const kinds = tones.length >= 2 ? "tones" : "icons";
      return `maps ${field.key}'s values to ${kinds} by hand: give the choice values their looks instead, with field_checks' "looks" on ${whose(table.key)} ${field.key} ({ "${compared.at(-1)}": { "tone": "success", "icon": "done" } }), which its chips, avatars, board columns and filter chips take with no formula.`;
    }
  }
  return null;
}

/**
 * The refusals of an app's named formulas the Builder changed (`before`, its draft as it was): a choice's looks or a
 * date's words written out by hand.
 */
export function refuseFormulaBodges(definition, before, { tables, icons, report }) {
  const formulas = isObject(definition?.formulas) ? definition.formulas : {};
  for (const [name, entry] of Object.entries(formulas)) {
    if (JSON.stringify(entry) === JSON.stringify(before?.formulas?.[name])) continue;
    const said = handMadeLooks(entry, tables, icons) ?? handMadeDates(entry?.formula);
    if (said) report(`formulas.${name}`, said);
  }
}

/** The query a part's `"=data.<name>"` names on a screen, or undefined. */
const queryOf = (screen, reference) => screen?.data?.[/^=data\.(\w+)$/u.exec(String(reference || ""))?.[1]];

/** Whether a part shows a script's rows, whose steps can't open a dialog with their row. */
const scriptRows = (screen, node) => isObject(node.rows) || fromScript(queryOf(screen, node.rows));

/**
 * A list of steps setting a screen value to the row's id and opening a dialog: what openDialog with its row does.
 * Answers [index of the set step, its state's name, the dialog's key], or null.
 */
function heldRow(steps) {
  const opens = steps.find((step) => isObject(step) && step.openDialog !== undefined && !isObject(step.openDialog));
  if (!opens) return null;
  const index = steps.findIndex((step) => isObject(step?.set) && String(step.set.value ?? "").replace(/\s+/gu, "") === "=row.id");
  return index < 0 ? null : [index, steps[index].set.state, String(opens.openDialog)];
}

/** `=<record>.<field> + <amount>` or `- <amount>`: [record, field, sign, amount], or null. */
const STEPPED = /^=\s*([\w.]+)\.(\w+)\s*([+-])\s*(\d+(?:\.\d+)?)\s*$/u;

/** What a button does when it only adds or takes away a fixed amount of one field: { key, record, field, sign, amount }. */
function steppedBy(button) {
  const steps = Array.isArray(button?.do) ? button.do : [];
  const update = steps.length === 1 && isObject(steps[0]?.update) ? steps[0].update : null;
  const set = isObject(update?.set) ? Object.entries(update.set) : [];
  if (set.length !== 1 || typeof update.record !== "string") return null;
  const [name, value] = set[0];
  const [, record, field, sign, amount] = STEPPED.exec(String(value)) || [];
  if (field !== name || `=${record}` !== update.record) return null;
  return { key: `${update.record}|${name}|${Number(amount)}`, record: update.record, field: name, sign, amount: Number(amount) };
}

/** The refusal of buttons side by side that add and take away the same amount of one field, or null. */
function steppers(buttons, screen, tableNamed) {
  const found = buttons.map(steppedBy).filter(Boolean);
  const pair = found.find((one) => found.some((other) => other.key === one.key && other.sign !== one.sign));
  if (!pair) return null;
  const table = tableNamed(queryOf(screen, pair.record)?.record);
  const money = table?.fields.find((field) => field.key === pair.field)?.type === "money";
  const [field, record] = [JSON.stringify(pair.field), JSON.stringify(pair.record)];
  const written = `{ "type": "input", "label": ${field}, "inputType": "${money ? "money" : "number"}", "value": ${JSON.stringify(`${pair.record}.${pair.field}`)}, ` +
    `"step": ${pair.amount}, "onSave": [{ "update": { "record": ${record}, "set": { ${field}: "=input.value" } } }] }`;
  return `adds ${pair.amount} to ${pair.field} and takes ${pair.amount} away with two buttons: a box saving ${pair.field} has both, its − and +, with "step": ${pair.amount}: ${written}.`;
}

// A toggle written as a pair: what a value compared to one of these is set by (`== ""` holds when it isn't).
const UNSET = new Set(["false", '""', "''", "null", "0"]);

/**
 * What a showIf reads and which way: `=row.done` or `=!row.done`, `=<value> == <what>` or `!=`, as { key, subject, on,
 * set, said }: `on` false for its negation, `set` when it holds as the value is set. Null for any other, and for a
 * comparison to a choice's words, which are its moves (pieceMoves.js).
 */
function shownWhen(showIf) {
  if (typeof showIf !== "string" || !showIf.startsWith("=")) return null;
  const said = showIf.slice(1).trim();
  if (/&&|\|\||\?/u.test(said)) return null;
  const compared = /^([\w.]+)\s*(==|!=)\s*(.+)$/su.exec(said);
  if (compared) {
    const [, subject, sign, what] = compared;
    if (/^(["']).+\1$/su.test(what.trim())) return null;
    const on = sign === "==";
    return { key: `${subject}|${what.trim()}`, subject, on, set: on !== UNSET.has(what.trim()), said };
  }
  const [, negated, subject] = /^(!?)\s*\(?\s*([\w.]+)\s*\)?$/u.exec(said) || [];
  return subject ? { key: subject, subject, on: !negated, set: !negated, said } : null;
}

/**
 * Whether a button's steps only flip the value its showIf reads: none of its updates sets another field (Start and
 * Finish, shown before and after a start, each set their own, and are two actions).
 */
function flipsOnly(button, subject) {
  const field = subject.split(".").at(-1);
  const steps = Array.isArray(button.do) ? button.do : [];
  const own = (update) => isObject(update.set) && Object.keys(update.set).every((key) => key === field);
  return steps.every((step) => !isObject(step?.update) || own(step.update));
}

const asFormula = (said, set, unset) => `=${said} ? ${JSON.stringify(set)} : ${JSON.stringify(unset)}`;
/** What each place's pair is instead, given the item shown when the value is set and the other. */
const ONE_CONTROL = {
  row: (set) => ` Tick it with the row's leading checkbox (a list piece's "tick", a list part's "leading": { "checkbox": { "checked": ${JSON.stringify(`=${set.said}`)}, "do": [steps], "undo": [steps] } }) or turn it on and off with its switch, never two buttons.`,
  record: () => " Let the record's form keep it, a yes/no field it shows as a checkbox, never two actions.",
  button: (set, unset) => ` Make it one button whose label is a formula, { "label": ${JSON.stringify(asFormula(set.said, set.words, unset.words))}, "do": [{ "if": { "when": ${JSON.stringify(`=${set.said}`)}, "then": [the steps of "${set.words}"], "else": [the steps of "${unset.words}"] } }] }, or leave it to its record's form, where a yes/no field is a checkbox, never two buttons.`,
  chip: (set, unset) => ` Show one chip whose value is a formula, { "type": "chip", "value": ${JSON.stringify(asFormula(set.said, set.words, unset.words))} }, its "tone" a formula too, never two chips.`,
  pageChip: (set, unset) => ` Show one chip whose value is a formula, { "value": ${JSON.stringify(asFormula(set.said, set.words, unset.words))} }, its "tone" a formula too, never two chips.`
};

const CHIPS = new Set(["chip", "pageChip"]);

/**
 * The refusals of a toggle written as a pair: two buttons, or two chips, of one part (side by side, a row's menu, cards'
 * or a table's row buttons, a record page's actions or chips), shown by opposite showIfs over one value, each refused
 * where they sit and pointed to the one control that does it there.
 */
function refuseTogglePairs(base, screen, report) {
  const group = (at, items, place, wordsOf) => {
    const shown = (Array.isArray(items) ? items : []).filter(isObject).map((item) => ({ ...shownWhen(item.showIf), item, words: String(wordsOf(item) ?? "") }))
      .filter((one) => one.key && (CHIPS.has(place) || flipsOnly(one.item, one.subject)));
    const first = shown.find((one) => shown.some((other) => other.key === one.key && other.on !== one.on));
    if (!first) return;
    const second = shown.find((other) => other.key === first.key && other.on !== first.on);
    const [set, unset] = first.set ? [first, second] : [second, first];
    report(at, `shows "${first.words}" and "${second.words}" by opposite showIfs over ${first.subject}: a pair shown by opposite showIfs is one control.${ONE_CONTROL[place](set, unset)}`);
  };
  const walk = (at, list, bar = false) => {
    const parts = Array.isArray(list) ? list : [];
    group(at, parts.filter((part) => part?.type === "button"), bar ? "record" : "button", (part) => part.label);
    group(at, parts.filter((part) => part?.type === "chip"), "chip", (part) => part.value);
    parts.forEach((node, index) => walkPart(`${at}[${index}]`, node));
  };
  const walkPart = (at, node) => {
    if (!isObject(node)) return;
    const label = (item) => item.label;
    if (isObject(node.trailing)) group(`${at}.trailing.menu`, node.trailing.menu, "row", label);
    if (["cards", "records"].includes(node.type)) group(`${at}.actions`, node.actions, "row", label);
    if (node.type === "record") {
      group(`${at}.actions`, node.actions, "record", label);
      group(`${at}.chips`, node.chips, "pageChip", (chip) => chip.value);
    }
    group(`${at}.rowActions`, node.rowActions, "row", label);
    walk(`${at}.content`, node.content, node.type === "actions");
    (Array.isArray(node.tabs) ? node.tabs : []).forEach((tab, index) => walk(`${at}.tabs[${index}].content`, tab?.content));
  };
  walk(`${base}.content`, screen?.content);
}

/**
 * The refusals of a screen the Builder changed: formulas working out a date's words or band against today(), a screen
 * value holding a row's id to open a dialog, two buttons adding and taking away a fixed amount, and a toggle written as
 * two buttons or chips shown by opposite showIfs.
 * @param {string} base the screen's path
 * @param {object} screen by names
 * @param {{ tableNamed: (key: unknown) => object | null, report: (path: string, message: string) => void, freed?: (node: object) => boolean }} parts
 *   `freed`: a free part already refused for the records piece it should be, whose tap the piece opens itself
 */
export function refuseScreenBodges(base, screen, { tableNamed, report, freed = () => false }) {
  // `rows`: under a part whose rows a dialog can't take (a script's), or one already refused for its piece.
  const walk = (path, value, { key = "", rows = false } = {}) => {
    if (typeof value === "string") {
      const said = handMadeDates(value, { grouping: key === "groupBy" });
      if (said) report(path, said);
      return;
    }
    if (Array.isArray(value)) {
      const held = rows ? null : heldRow(value);
      if (held) report(`${path}[${held[0]}]`, `holds the row's id in state.${held[1]} to open the dialog "${held[2]}": open it with its row, { "openDialog": { "key": "${held[2]}", "row": "=row" } }, and the dialog's parts read row, never a screen value.`);
      const stepped = key === "content" ? steppers(value.filter((part) => part?.type === "button"), screen, tableNamed) : null;
      if (stepped) report(path, stepped);
      value.forEach((item, index) => walk(`${path}[${index}]`, item, { rows }));
      return;
    }
    if (!isObject(value)) return;
    const own = rows || scriptRows(screen, value) || freed(value);
    for (const [name, item] of Object.entries(value)) {
      if (name === "data" || name === "state" || name === "params") continue;
      walk(`${path}.${name}`, item, { key: name, rows: own });
    }
  };
  walk(`${base}.content`, screen?.content, { key: "content" });
  refuseTogglePairs(base, screen, report);
}

// What makes a box of a text: its padding, background and border (its margins come along, listed with them).
const BOX = /^(?:padding|background|border)(?:-.+)?$/iu;
const AROUND = /^margin(?:-.+)?$/iu;

/** The class names an app gives its text parts, which its style may not box (a callout does). */
export function textClasses(definition) {
  const classes = new Set();
  const walk = (value) => {
    if (Array.isArray(value)) return value.forEach(walk);
    if (!isObject(value)) return;
    if (value.type === "text" && typeof value.class === "string") for (const name of value.class.trim().split(/\s+/u)) classes.add(name);
    for (const [key, item] of Object.entries(value)) if (key === "screens" ? isObject(item) : key !== "data" && key !== "state") walk(key === "screens" ? Object.values(item) : item);
  };
  walk(definition);
  return classes;
}

/**
 * The refusal of a style rule boxing one of the app's text classes (`texts`): what its padding, background or border
 * and margins make, in the rule's properties' order, or null.
 * @param {string} selector
 * @param {string[]} properties the rule's
 * @param {Set<string>} texts
 */
export function boxedText(selector, properties, texts) {
  if (![...selector.matchAll(/\.x-([a-z][a-z0-9-]*)/gu)].some(([, name]) => texts.has(name))) return null;
  if (!properties.some((property) => BOX.test(property))) return null;
  const listed = properties.filter((property) => BOX.test(property) || AROUND.test(property));
  return `"${selector.trim()}" puts a box round a text (${listed.join(", ")}): a callout is that box, tinted from the theme in light and dark, { "type": "callout", "tone": "primary", "icon": "idea", "value": "…" }: leave the text's box out.`;
}

/**
 * A rule script that copies a field of the record one of its table's links points to into a field of its own: what a
 * lookup shows, always the linked record's value now. Answers the refusal, or null: read as the code says it,
 * `const client = await records.get("clients", …task.client…)` then `client_email: client.email` (or `set.client_email =`),
 * the value as it is: one worked out from it (`client.name.trim()`) is no lookup's.
 * @param {{ kind: string, settings?: object, code: string }} script
 * @param {object[]} tables the home's live tables
 */
export function copiedLinkField(script, tables) {
  if (script?.kind !== "rule" || typeof script.code !== "string") return null;
  const table = tables.find((each) => each.key === script.settings?.table);
  if (!table) return null;
  const own = new Map(table.fields.filter((field) => !field.obsolete).map((field) => [field.key, field]));
  for (const [, name, , target, id] of script.code.matchAll(/(?:const|let|var)\s+(\w+)\s*=\s*await\s+records\.get\(\s*(["'])(\w+)\2\s*,([^;\n]*)\)/gu)) {
    const linked = tables.find((each) => each.key === target);
    const link = [...own.values()].find((field) => field.type === "link" && field.options?.target === linked?.id && new RegExp(`\\.${field.key}\\b`, "u").test(id));
    if (!link) continue;
    const copies = new RegExp(`(?:\\bset\\.(\\w+)\\s*=|(\\w+)\\s*:)\\s*(?:${name}\\s*(?:&&|\\?)\\s*)?${name}\\??\\.(\\w+)\\b(?!\\s*[.([])`, "gu");
    for (const [, assigned, keyed, shown] of script.code.matchAll(copies)) {
      const into = own.get(assigned ?? keyed);
      if (!into || into.type === "link" || !linked.fields.some((field) => !field.obsolete && field.key === shown)) continue;
      return `copies ${whose(linked.key)} ${shown} into ${into.key} from the record ${link.key} links to: make ${into.key} a lookup instead, field_add { "type": "lookup", "link": "${link.key}", "field": "${shown}" }, always the linked record's value now, never a copy a rule keeps.`;
    }
  }
  return null;
}
