import { CHIP_TONES } from "../../packages/apps/src/shared/listParts.js";

// The bodge detectors (D-334): what a Builder improvises where the apps have a part for the job, found in an app's
// definition by names, its scripts and its tables. One copy for the ready-made apps' scan
// (tests/server/appsTemplatesNoBodges.test.js, which tries each on small cases) and the Builder evals' judges
// (tests/agent-evals/mercbot/helpers.mjs), so both call the same thing a bodge.

/** The text of each quoted literal in a formula or code, in order. */
export const literalsIn = (text) => [...String(text).matchAll(/"((?:[^"\\]|\\.)*)"/gu)].map((match) => match[1]);
/** A formula's words with every comparison of a value to a literal (`x == "A"`, `x in ["A", "B"]`) taken out. */
export const withoutComparisons = (formula) => String(formula)
  .replace(/(?:==|!=)\s*"(?:[^"\\]|\\.)*"/gu, " ")
  .replace(/"(?:[^"\\]|\\.)*"\s*(?:==|!=)/gu, " ")
  .replace(/\bin\s*\[[^\]]*\]/gu, " ");
export const measuresToday = (formula) => /\btoday\(\)/u.test(formula) && /\b(?:daysBetween|daysFromToday)\(/u.test(formula);

// ---- Named formulas giving a choice's tone or colour ----

/**
 * A named formula that compares one of its params to a choice's words (`status == "Done"`) and gives only tones or
 * colours: the choice field's looks. A formula of a date (it measures today) or one comparing only to "" isn't one.
 */
export function toneFormulas(formulas) {
  return Object.entries(formulas || {}).flatMap(([name, entry]) => {
    const formula = String(entry?.formula || "");
    if (measuresToday(formula)) return [];
    const compared = (entry?.params || []).some((param) => new RegExp(`\\b${param}\\s*(?:(?:==|!=)\\s*"[^"]+"|in\\s*\\[\\s*")`, "u").test(formula));
    const given = literalsIn(withoutComparisons(formula));
    if (!compared || !given.length || !given.every((word) => CHIP_TONES.includes(word))) return [];
    return [{
      where: `formulas.${name}`,
      bodge: "maps a choice's values to tones or colours",
      use: "the choice field's looks (its choices as { value, tone, colour })"
    }];
  });
}

// ---- Named formulas putting a date in words or bands ----

// The words a date's distance from today is told in, in a formula's literals, and the headings of a date's band, each a
// literal of its own. An age ("3 years old") is a birthday's, which neither says.
export const DATE_WORDS = /\b(?:today|tomorrow|yesterday|overdue|this week|this month|later|earlier|late|ago|days?)\b/iu;
export const DATE_BANDS = ["overdue", "today", "this week", "this month", "later", "earlier", "coming up", "past", "already past", "running late"];
export const AGE = /\bold\b/iu;

/** Each named formula of a definition's `formulas`, with where it is. */
export const namedFormulas = (formulas) => Object.entries(formulas || {}).map(([name, entry]) => ({ where: `formulas.${name}`, formula: String(entry?.formula || "") }));

/** Every formula string in a definition (named formulas' and every "=…" value), each with where it is. */
export function formulasIn(definition) {
  const found = namedFormulas(definition?.formulas);
  const walk = (path, value) => {
    if (typeof value === "string" && value.startsWith("=")) found.push({ where: path, formula: value });
    else if (Array.isArray(value)) value.forEach((item, index) => walk(`${path}[${index}]`, item));
    else if (value && typeof value === "object") for (const [key, item] of Object.entries(value)) walk(`${path}.${key}`, item);
  };
  walk("screens", definition?.screens || {});
  return found;
}

/** Of formulas (each with where it is), those measuring a date against today and saying it in words or a band, as dateWords and dateBand do. */
export function dateWordsIn(found) {
  return found.flatMap(({ where, formula }) => {
    if (!measuresToday(formula)) return [];
    const words = literalsIn(withoutComparisons(formula));
    if (!words.some((word) => DATE_WORDS.test(word)) || words.some((word) => AGE.test(word))) return [];
    const headings = words.filter((word) => DATE_BANDS.includes(word.trim().toLowerCase()));
    // Headings, unless it counts the days as well ("In " + n + " days"): a date's words.
    const band = headings.length >= 2 && !words.some((word) => /^\s*in\s*$|^\s+days?\b/iu.test(word));
    return [{
      where,
      bodge: band ? "puts a date in bands by hand" : "puts a date in words by hand",
      use: band ? "dateBand(date)" : "dateWords(date)"
    }];
  });
}

/** A named formula measuring a date against today and saying it in words or a band. */
export const dateWordFormulas = (formulas) => dateWordsIn(namedFormulas(formulas));

// ---- Buttons side by side setting one choice field ----

/** The fixed words a button's updates last set each field of their record to, by the record they name. */
export function fixedSets(button) {
  const sets = [];
  for (const step of Array.isArray(button?.do) ? button.do : []) {
    const update = step?.update;
    for (const [field, value] of Object.entries(update?.set && typeof update.set === "object" ? update.set : {})) {
      if (typeof value !== "string" || value.startsWith("=")) continue;
      const known = sets.find((entry) => entry.record === update.record && entry.field === field);
      if (known) known.value = value;
      else sets.push({ record: update.record, field, value });
    }
  }
  return sets;
}

/**
 * Two or more buttons on one part (a bar's or a row's, a record's actions, a list's menu) that each set the same choice
 * field to fixed words, with a notice, an Undo or a date beside it or not: the field's moves written out by hand, which
 * a records piece offers itself. One button setting it, a yes/no's pair or a value from a formula is none.
 */
export function buttonPairs(definition, tables) {
  const isChoice = (table, field) => (table?.fields || []).some((entry) => entry.key === field && entry.type === "choice");
  const found = [];
  for (const [key, screen] of Object.entries(definition?.screens || {})) {
    const query = (reference) => screen?.data?.[/^=data\.(\w+)$/u.exec(String(reference || ""))?.[1]];
    const tableNamed = (name) => tables.find((table) => table.key === name) || null;
    // The record an update names: the row's (its piece's table) or a screen value's; else any table with such a choice.
    const choiceOf = (record, field, rowTable) => {
      const table = record === "=row" ? rowTable : tableNamed(query(record)?.record || query(record)?.from);
      return table ? isChoice(table, field) : tables.some((entry) => isChoice(entry, field));
    };
    const group = (path, list, rowTable) => {
      const byField = new Map();
      for (const button of list.filter((node) => Array.isArray(node?.do))) {
        for (const { record, field, value } of fixedSets(button)) {
          if (!choiceOf(record, field, rowTable)) continue;
          const at = `${record}.${field}`;
          byField.set(at, [...(byField.get(at) || []), value]);
        }
      }
      for (const [at, values] of byField) {
        if (values.length < 2) continue;
        const field = at.split(".").at(-1);
        found.push({ where: path, bodge: `buttons side by side set ${field} to ${values.join(", ")}`, use: `${field}'s moves, offered by a records piece ("moves": "${field}")` });
      }
    };
    const walk = (path, node, rowTable) => {
      if (Array.isArray(node)) {
        group(path, node, rowTable);
        node.forEach((item, index) => walk(`${path}[${index}]`, item, rowTable));
      } else if (node && typeof node === "object") {
        const from = ["records", "record"].includes(node.type) ? node.from : query(node.rows)?.from;
        const rows = typeof from === "string" ? tableNamed(from) || rowTable : rowTable;
        for (const [name, value] of Object.entries(node)) if (name !== "data") walk(`${path}.${name}`, value, rows);
      }
    };
    walk(`screens.${key}`, screen, null);
  }
  return found;
}

// ---- Rules copying a linked record's field ----

/** A script's code without its comments and with every quoted text emptied, so what's in words is never read as code. */
export const codeOnly = (code) => String(code).replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*|(["'`])(?:\\.|(?!\1)[^\\])*\1/gu, (match, quote) => (quote ? '""' : " "));

/** The parts of an object literal's body, split at its own commas (none inside brackets). */
function entriesOf(body) {
  const parts = [];
  let depth = 0;
  let start = 0;
  for (let at = 0; at < body.length; at += 1) {
    if ("([{".includes(body[at])) depth += 1;
    else if (")]}".includes(body[at])) depth -= 1;
    else if (body[at] === "," && depth === 0) {
      parts.push(body.slice(start, at));
      start = at + 1;
    }
  }
  return [...parts, body.slice(start)].map((part) => /^\s*(\w+)\s*:\s*([\s\S]+)$/u.exec(part)).filter(Boolean).map(([, key, value]) => [key, value]);
}

/** The body of the braces opening at `open`, or "". */
function bracedAt(text, open) {
  let depth = 0;
  for (let at = open; at < text.length; at += 1) {
    if (text[at] === "{") depth += 1;
    else if (text[at] === "}" && (depth -= 1) === 0) return text.slice(open + 1, at);
  }
  return "";
}

/** What a value copies of a linked record (`String(channel.brand)`, `kind ? kind.name : ""`): its field, or null. */
function copied(value, linked) {
  const read = linked.map((name) => new RegExp(`\\b${name}\\.(\\w+)`, "u").exec(value)).find(Boolean);
  if (!read) return null;
  // Worked out from it (arithmetic, or a call other than a plain conversion) is the rule's own work, never a copy.
  const calls = [...value.matchAll(/\b([\w.]+)\s*\(/gu)].map((match) => match[1]);
  const worked = /[+*/%]|-(?!\s*\d)/u.test(value) || calls.some((name) => !["String", "Number", "Boolean"].includes(name));
  return worked ? null : `${read[0]}`;
}

/** Each field a rule sets straight from a record it reads by a link (records.get, or a list's first), as `set` gives it. */
export function linkedCopies(scripts) {
  return (scripts || []).filter((script) => script.kind === "rule").flatMap((script) => {
    const code = codeOnly(script.code);
    const linked = [
      ...[...code.matchAll(/\b(?:const|let|var)\s+(\w+)\s*=[^;]*?\bawait\s+records\.get\(/gu)].map((match) => match[1]),
      ...[...code.matchAll(/\b(?:const|let|var)\s+\[\s*(\w+)\s*\]\s*=\s*await\s+records\.list\(/gu)].map((match) => match[1])
    ];
    if (!linked.length) return [];
    const assigned = [...code.matchAll(/\bset\.(\w+)\s*=(?!=)\s*([^;\n]+)/gu)].map((match) => [match[1], match[2]]);
    const literal = [...code.matchAll(/\bset\s*:\s*\{/gu)].flatMap((match) => entriesOf(bracedAt(code, match.index + match[0].length - 1)));
    return [...assigned, ...literal].flatMap(([field, value]) => {
      const from = copied(value, linked);
      return from ? [{
        where: `scripts.${script.key}`,
        bodge: `copies ${from} onto ${field}`,
        use: `a lookup field reading ${from} through the link`
      }] : [];
    });
  });
}

// ---- Source scripts reading a table page by page ----

/**
 * A source script (a screen's rows) reading a table a page at a time in a loop (`records.list(..., { page })`): the
 * screen's own query reads it, paging itself, with roll-ups and lookups for what's added up or read through links. A
 * job's or an action's walk over every record is its work, and a read of one fixed page is no loop.
 */
export function pageLoops(scripts) {
  return (scripts || []).filter((script) => script.kind === "source").flatMap((script) => {
    const code = codeOnly(script.code);
    const paged = /\brecords\.list\([^;]*\bpage\b(?!\s*:\s*\d)/u.test(code) && /\b(?:for|while)\s*\(/u.test(code);
    return paged ? [{
      where: `scripts.${script.key}`,
      bodge: "reads records.list page by page for a screen",
      use: "the screen's own query, with roll-ups and lookups on its table"
    }] : [];
  });
}
