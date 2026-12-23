import { likeLiteral } from "@local/account/like-literal";
import { evaluateFormula } from "../shared/formulas.js";
import { GateError } from "./validate.js";

/**
 * Applies a compiled `where` plan (shared/where.js) to a Knex builder. Parts that don't mention
 * fields, such as `state.search == ""`, are evaluated first and folded through the whole plan, so an
 * always-true branch makes its OR true and an always-false one makes its AND false; only the rest
 * becomes SQL. `column` maps a field id to its SQL column (AnyAPI's slot). A plan's field may be
 * `lower` (from `lowerAscii()`) and, in plans the server makes itself, `trim`: an import matches a
 * link cell to the linked records' titles as the sheet reads them, trimmed and lowercased.
 */
export function applyPlan(builder, plan, context, column, knex) {
  const value = (source) => {
    const result = evaluateFormula(context.variables, `=${source}`, context.values);
    if (Array.isArray(result)) return result.map((item) => (typeof item === "bigint" ? Number(item) : item));
    return typeof result === "bigint" ? Number(result) : result;
  };
  const folded = fold(plan, value);
  if (folded.kind === "true") return;
  if (folded.kind === "false") {
    builder.whereRaw("false");
    return;
  }
  build(builder, folded, value, column, knex);
}

/** Two `where`s (a plan with its variables and values) that must both hold; either may be null. */
export function bothWhere(first, second) {
  if (!first || !second) return first || second;
  return {
    plan: { kind: "and", items: [first.plan, second.plan] },
    variables: { ...first.variables, ...second.variables },
    values: { ...first.values, ...second.values }
  };
}

// What JavaScript's trim() removes, so `trim` matches the titles a spreadsheet cell's trim() would.
const BLANKS = " \t\n\v\f\r\u00a0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a" +
  "\u2028\u2029\u202f\u205f\u3000\ufeff";

// A record's id is a whole number; `id in` takes at most this many (D-166).
const MAX_IDS = 100;
const isRecordId = (value) => /^[1-9]\d{0,17}$/u.test(String(value ?? "")) && ["string", "number"].includes(typeof value);

// What an empty field reads as in formulas (formulaValue), by its slot's kind.
const emptyIn = (slot) => (/(?:^|\.)number_\d+$/u.test(String(slot)) ? 0 : /(?:^|\.)boolean_\d+$/u.test(String(slot)) ? false : "");

/**
 * The slot of a plan part's field when a record whose field is empty doesn't match the part as formulas read it (so its
 * negation keeps the record), else null: an `in` list without the empty value, a contains, starts or ends with
 * something, a tag, or any order comparison (an empty field is neither before nor after anything, D-205 amended). A
 * record's id is never empty; arithmetic over fields (compareExpr) matches an empty one neither way.
 */
function emptyKept(item, value, column) {
  if (!item.field || item.field.name === "id" || item.field.trim) return null;
  const slot = column(item.field.name);
  const empty = emptyIn(slot);
  if (item.kind === "has") return slot;
  if (item.kind === "like") return String(value(item.value) ?? "") === "" ? null : slot;
  if (item.kind === "in") {
    const list = value(item.value);
    return Array.isArray(list) && list.length && !list.includes(empty) ? slot : null;
  }
  return item.kind === "compare" && ORDER.has(item.op) ? slot : null;
}

const ORDER = new Set(["<", "<=", ">", ">="]);

const TRUE = { kind: "true" };
const FALSE = { kind: "false" };

function fold(plan, value) {
  switch (plan.kind) {
    case "value":
      return value(plan.source) ? TRUE : FALSE;
    case "and": {
      const items = plan.items.map((item) => fold(item, value)).filter((item) => item.kind !== "true");
      if (items.some((item) => item.kind === "false")) return FALSE;
      return items.length ? (items.length === 1 ? items[0] : { kind: "and", items }) : TRUE;
    }
    case "or": {
      const items = plan.items.map((item) => fold(item, value)).filter((item) => item.kind !== "false");
      if (items.some((item) => item.kind === "true")) return TRUE;
      return items.length ? (items.length === 1 ? items[0] : { kind: "or", items }) : FALSE;
    }
    case "not": {
      const item = fold(plan.item, value);
      if (item.kind === "true") return FALSE;
      if (item.kind === "false") return TRUE;
      return { kind: "not", item };
    }
    default:
      return plan;
  }
}

function build(builder, plan, value, column, knex) {
  const target = (field) => {
    if (field.trim && field.lower) return knex.raw("lower(btrim(??, ?))", [column(field.name), BLANKS]);
    if (field.trim) return knex.raw("btrim(??, ?)", [column(field.name), BLANKS]);
    return field.lower ? knex.raw("lower(??)", [column(field.name)]) : knex.ref(column(field.name));
  };

  switch (plan.kind) {
    case "and":
      for (const item of plan.items) builder.where((inner) => build(inner, item, value, column, knex));
      return;
    case "or":
      builder.where((outer) => {
        for (const item of plan.items) outer.orWhere((inner) => build(inner, item, value, column, knex));
      });
      return;
    case "not": {
      const { item } = plan;
      // A negated and or or is each part negated (and a double negation none), so each part finds an empty field as
      // formulas read it, which SQL's NOT of a part that is null for it would hide.
      if (item.kind === "not") return build(builder, item.item, value, column, knex);
      if (item.kind === "and" || item.kind === "or") {
        const items = item.items.map((part) => ({ kind: "not", item: part }));
        return build(builder, { kind: item.kind === "and" ? "or" : "and", items }, value, column, knex);
      }
      // Not equal, as != is: an empty field reads as "" in formulas, which SQL's NOT of a null comparison would hide.
      if (item.kind === "compare" && ["=", "<>"].includes(item.op)) {
        build(builder, { ...item, op: item.op === "=" ? "<>" : "=" }, value, column, knex);
        return;
      }
      // Any other part: a field whose empty value ("", 0, no tags) the part doesn't match is kept by its negation, as
      // in formulas (`!(status in ["New"])`, `!status.contains("x")`, `!(hours > 5.0)`), though its slot holds null.
      const slot = emptyKept(item, value, column);
      if (slot) {
        builder.where((negated) => negated.whereNot((inner) => build(inner, item, value, column, knex)).orWhereNull(slot));
        return;
      }
      builder.whereNot((inner) => build(inner, item, value, column, knex));
      return;
    }
    case "compare": {
      const operand = value(plan.value);
      // A record's own id (D-166, scripts' reads): a whole number, so any other value matches no record.
      if (plan.field.name === "id") {
        const valid = isRecordId(operand);
        if (plan.op === "=" && valid) builder.where(target(plan.field), "=", String(operand));
        else if (plan.op === "<>" && valid) builder.where(target(plan.field), "<>", String(operand));
        else if (plan.op !== "<>") builder.whereRaw("false");
        return;
      }
      // In formulas an empty field reads as "" (a text, a link, a date and time, D-130), and its slot holds null, or ""
      // for a text; a date and time's, a number's and a yes/no's slot holds a timestamp, a number or a boolean, which
      // "" can't be (PostgreSQL refuses the comparison). Only a "" written in the formula asks for empty fields: an
      // empty value it reads (a signed-out visitor's email, a missing `params.id`) matches none, so
      // `owner == visitor.email` never gives someone signed out every record nobody owns.
      if (/^\s*(?:""|'')\s*$/u.test(String(plan.value)) && ["=", "<>"].includes(plan.op)) {
        const nullOnly = /(?:^|\.)(?:date|number|boolean)_\d+$/u.test(String(column(plan.field.name)));
        const slot = target(plan.field);
        if (plan.op === "=") {
          builder.where((blank) => (nullOnly ? blank.whereNull(slot) : blank.whereNull(slot).orWhere(slot, "=", "")));
        } else {
          builder.where((filled) => (nullOnly ? filled.whereNotNull(slot) : filled.whereNotNull(slot).andWhere(slot, "<>", "")));
        }
        return;
      }
      // An empty yes/no reads as No in formulas (formulas.js), so asking for No (`== false`, `!= true`) finds it too.
      const asksNo = (plan.op === "=" && operand === false) || (plan.op === "<>" && operand === true);
      if (asksNo && /(?:^|\.)boolean_\d+$/u.test(String(column(plan.field.name)))) {
        const slot = target(plan.field);
        builder.where((no) => no.whereNull(slot).orWhere(slot, "=", false));
        return;
      }
      // An empty number reads as 0 in formulas (formulaValue), so asking for 0 finds it too.
      if (plan.op === "=" && operand === 0 && /(?:^|\.)number_\d+$/u.test(String(column(plan.field.name)))) {
        const slot = target(plan.field);
        builder.where((zero) => zero.whereNull(slot).orWhere(slot, "=", 0));
        return;
      }
      if (operand === null || operand === undefined) {
        if (plan.op === "=") {
          builder.whereNull(target(plan.field));
        } else if (plan.op === "<>") {
          builder.whereNotNull(target(plan.field));
        } else {
          builder.whereRaw("false");
        }
        return;
      }
      // Text without case is folded by the database on both sides, so it matches whatever the database's locale folds.
      const given = plan.field.lower && typeof operand === "string" ? knex.raw("lower(?)", [operand]) : operand;
      // An empty field reads as "" in formulas (0 for a number, No for a yes/no), so it differs from any other value:
      // `status != "Resolved"` keeps a record with no status, whose slot holds null.
      if (plan.op === "<>" && operand !== emptyIn(column(plan.field.name))) {
        builder.where((differs) => differs.where(target(plan.field), "<>", given).orWhereNull(target(plan.field)));
        return;
      }
      builder.where(target(plan.field), plan.op, given);
      return;
    }
    case "compareExpr": {
      // Arithmetic over the record's own fields, or two of them: a record with an empty one matches neither way, as SQL
      // compares, and dividing by zero gives no value rather than an error.
      const left = exprSql(plan.left, column, knex);
      if (plan.right) {
        builder.where(left, plan.op, exprSql(plan.right, column, knex));
        return;
      }
      const operand = value(plan.value);
      if (operand === null || operand === undefined || operand === "") builder.whereRaw("false");
      else builder.where(left, plan.op, operand);
      return;
    }
    case "in": {
      const given = value(plan.value);
      // A refusal the person or script is told, whatever sent the list (a screen value, a script's params).
      if (plan.field.name === "id" && Array.isArray(given) && given.length > MAX_IDS) {
        throw new GateError(400, `id in takes at most ${MAX_IDS} ids.`, { code: "apps_ids_too_many", params: { max: MAX_IDS } });
      }
      const list = plan.field.name === "id" && Array.isArray(given) ? given.filter(isRecordId).map(String) : given;
      if (!Array.isArray(list) || !list.length) {
        builder.whereRaw("false");
      } else {
        // Text without case: the list folded by the database too, as a compare's value is.
        if (plan.field.lower && list.every((item) => typeof item === "string")) {
          builder.whereIn(target(plan.field), list.map((item) => knex.raw("lower(?)", [item])));
        } else {
          builder.whereIn(target(plan.field), list);
        }
      }
      return;
    }
    case "has": {
      // A tags field holds a JSON list: whether it holds this value (PostgreSQL's jsonb ? operator, by name).
      const item = value(plan.value);
      if (item === null || item === undefined || item === "") builder.whereRaw("false");
      else builder.whereRaw("jsonb_exists(??::jsonb, ?)", [column(plan.field.name), String(item)]);
      return;
    }
    case "like": {
      const text = likeLiteral(value(plan.value) ?? "");
      const pattern = plan.mode === "contains" ? `%${text}%` : plan.mode === "starts" ? `${text}%` : `%${text}`;
      builder.where(target(plan.field), "like", pattern);
      return;
    }
    default:
      throw new Error(`Unknown plan part ${plan.kind}`);
  }
}

/**
 * An expression (where.js exprOf) as SQL: a field's slot, a number, arithmetic, a negation, each a fixed piece of SQL
 * with its parts bound; for a comparison, or a list's order by a calculated field. With `emptyAsZero`, an empty number
 * field counts as 0, as a calculated field reads it (formulaValue): a roll-up adds up a calculated amount as each record
 * shows it (D-140), where a comparison matches an empty field neither way.
 * @param {object} expr
 * @param {(name: string) => string} column a field's slot
 * @param {import("knex").Knex} knex
 * @param {{ emptyAsZero?: boolean }} [how]
 */
export function exprSql(expr, column, knex, how = {}) {
  if (expr.kind === "field") {
    if (expr.field.lower) return knex.raw("lower(??)", [column(expr.field.name)]);
    return how.emptyAsZero ? knex.raw("coalesce(??, 0)", [column(expr.field.name)]) : knex.ref(column(expr.field.name));
  }
  if (expr.kind === "num") return knex.raw("?::double precision", [expr.value]);
  // A choice field's place among its choices (runtime's choiceOrder), a value not among them empty.
  if (expr.kind === "choice") {
    const places = Object.fromEntries(expr.choices.map((choice, index) => [choice, index + 1]));
    return knex.raw("(?::jsonb ->> ??::text)::integer", [JSON.stringify(places), column(expr.field.name)]);
  }
  if (expr.kind === "neg") return knex.raw("(- ?)", [exprSql(expr.item, column, knex, how)]);
  const left = exprSql(expr.left, column, knex, how);
  const right = exprSql(expr.right, column, knex, how);
  if (expr.op === "+") return knex.raw("(? + ?)", [left, right]);
  if (expr.op === "-") return knex.raw("(? - ?)", [left, right]);
  if (expr.op === "*") return knex.raw("(? * ?)", [left, right]);
  return knex.raw("(? / nullif(?, 0))", [left, right]);
}
