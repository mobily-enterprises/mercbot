import assert from "node:assert/strict";
import test from "node:test";
import knexLib from "knex";
import { checkFormula, evaluateFormula, useDaySource } from "../../packages/apps/src/shared/formulas.js";
import { compileWhere } from "../../packages/apps/src/shared/where.js";
import { applyPlan } from "../../packages/apps/src/server/sqlPlan.js";
import { planFields } from "../../packages/apps/src/server/visitorAccess.js";

// Apps formulas (D-35): CEL `where` formulas become a plan, and the plan becomes SQL. Fields are
// plain variables; `state` and `params` are worked out before the query runs.
const knex = knexLib({ client: "pg" });
const fields = { name: "string", email: "string", status: "string", amount: "double" };
const variables = { ...fields, state: { search: "string", min: "double" }, params: {} };
const pageVariables = { state: variables.state, params: {} };

function sql(where, state = {}) {
  const plan = compileWhere(variables, where);
  const query = knex("records").where((builder) => applyPlan(builder, plan, { variables: pageVariables, values: { state, params: {} } }, (field) => `records.${field}`, knex));
  const { sql: text, bindings } = query.toSQL().toNative();
  // The helper's own where() adds one outer group; drop it.
  const condition = text.replace(/^select \* from "records" where /u, "").replace(/^\((.*)\)$/su, "$1");
  return { text: condition, bindings };
}

test("a search box that is empty matches everything, and a filled one becomes LIKE", () => {
  const where = '=state.search == "" || name.lowerAscii().contains(state.search.lowerAscii()) || email.contains(state.search)';
  assert.deepEqual(sql(where, { search: "" }).bindings, []);
  const filled = sql(where, { search: "AN" });
  assert.equal(filled.text, '((lower("records"."name") like $1) or ("records"."email" like $2))');
  assert.deepEqual(filled.bindings, ["%an%", "%AN%"]);
});

test("LIKE patterns escape the person's own % and _", () => {
  assert.deepEqual(sql("=name.startsWith(state.search)", { search: "50%_off" }).bindings, ["50\\%\\_off%"]);
});

test("comparisons, lists, not, and literals on either side", () => {
  assert.equal(sql('=status in ["New", "Proposal"] && amount >= state.min', { min: 100 }).text, '("records"."status" in ($1, $2)) and ("records"."amount" >= $3)');
  assert.equal(sql("=1000.0 < amount", {}).text, '"records"."amount" > $1');
  // An empty amount is neither under 5 nor not (D-205, amended): its negation finds it.
  assert.equal(sql('=!(amount < 5.0)', {}).text, '(not ("records"."amount" < $1) or "records"."amount" is null)');
  // Not equal is !=, which keeps a record with no value (appsFieldTypes.test.js).
  assert.equal(sql('=!(status == "Lost")', {}).text, '("records"."status" <> $1 or "records"."status" is null)');
});

test("field-free parts fold through the whole formula", () => {
  assert.equal(sql('=state.search == "x" || state.search == "y"', { search: "z" }).text, "false");
  assert.equal(sql('=(state.search == "" || name == "a") && status == "Won"', { search: "" }).text, '"records"."status" = $1');
  assert.equal(sql('=state.search == "x" && name == "a"', { search: "z" }).text, "false");
  assert.equal(sql('=!(state.search == "") || name == "a"', { search: "" }).text, '"records"."name" = $1');
  // Brackets inside quoted text don't confuse the slicing.
  const quoted = sql('=!(state.search == "a)(b") && name == "x"', { search: "z" });
  assert.equal(quoted.text, '"records"."name" = $1');
});

test("matches() in a filter runs on RE2's linear-time engine: a look-ahead, which only a backtracking engine has, is refused", () => {
  // JavaScript's own RegExp takes it, and backtracks for about 34 seconds on the stacked repeat below.
  assert.throws(() => sql('=state.search.matches("(?=a)a") || name == "a"', { search: "aa" }), {
    name: "EvaluationError",
    message: 'Invalid regular expression: (?=a)a\n\n>    1 | state.search.matches("(?=a)a")\n         ^'
  });
});

test("matches() in a filter answers a stacked repeat on 800 characters, and ordinary patterns match as before", () => {
  assert.equal(sql('=state.search.matches("^[0-9]*[0-9]*[0-9]*[0-9]*x$") || name == "a"', { search: "1".repeat(800) }).text, '"records"."name" = $1');
  assert.equal(sql('=state.search.matches("^[0-9]{4}$") || name == "a"', { search: "6000" }).text, 'select * from "records"', "every record");
  assert.equal(sql('=state.search.matches("[0-9]{4}") && name == "a"', { search: "PO 6000 WA" }).text, '"records"."name" = $1', "anywhere in the text, as CEL's matches() finds it");
  assert.equal(sql('=state.search.matches("^[0-9]{4}$") && name == "a"', { search: "600" }).text, "false");
});

test("comparing with an empty value uses IS NULL", () => {
  const nullVariables = { ...variables, state: { ...variables.state, maybe: "dyn" } };
  const plan = compileWhere(nullVariables, "=status == state.maybe");
  const query = knex("records").where((builder) => applyPlan(builder, plan, { variables: { state: nullVariables.state, params: {} }, values: { state: { maybe: null }, params: {} } }, (field) => field, knex));
  assert.deepEqual(query.toSQL().toNative(), { sql: 'select * from "records" where ("status" is null)', bindings: [] });
});

test("a field the server marks `trim` is compared trimmed as JavaScript trims, and lowercased with `lower`", () => {
  const plan = { kind: "in", field: { name: "name", lower: true, trim: true }, value: "texts" };
  const query = knex("records").where((builder) => applyPlan(builder, plan, { variables: { texts: "dyn" }, values: { texts: ["ana", "ben"] } }, (field) => `records.${field}`, knex));
  const { sql: text, bindings } = query.toSQL().toNative();
  assert.equal(text, 'select * from "records" where (lower(btrim("records"."name", $1)) in (lower($2), lower($3)))');
  const blanks = " \t\n\v\f\r\u00a0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a\u2028\u2029\u202f\u205f\u3000\ufeff";
  assert.equal(bindings[0], blanks);
  assert.equal(bindings[0].trim(), "", "only what trim() removes");
  assert.deepEqual(bindings.slice(1), ["ana", "ben"]);
});

test("formulas that can't become SQL are refused with the offending part", () => {
  assert.throws(() => compileWhere(variables, "=name.size() > 3"), { message: '"name.size() > 3" can\'t be turned into a database query' });
  assert.throws(() => compileWhere(variables, "=name.size() == amount"), { message: '"name.size() == amount" can\'t be turned into a database query' });
  // Two fields of the record compare in the database since D-140.
  assert.equal(compileWhere(variables, "=name == email").kind, "compareExpr");
});

test("a method named like an object's inherited names (constructor, toString) is refused, not run as a text method", () => {
  assert.throws(() => compileWhere(variables, '=name.constructor("a")'), { message: '"name.constructor("a")" can\'t be turned into a database query' });
  assert.throws(() => compileWhere(variables, '=name.toString("a")'), { message: '"name.toString("a")" can\'t be turned into a database query' });
});

test("the type checker catches unknown fields and wrong types", () => {
  assert.deepEqual(checkFormula(variables, '=stauts == "Won"'), { error: "Unknown variable: stauts" });
  assert.deepEqual(checkFormula(variables, "=name + 1"), { error: "no such overload: string + int" });
  assert.equal(checkFormula(variables, '=amount >= 10000.0 ? "Large" : "Small"').type, "string");
});

test("formatDate writes a date in the pattern given, and an empty date as nothing", () => {
  const dates = { started: "string" };
  assert.equal(evaluateFormula(dates, '=formatDate(started, "d MMM yyyy")', { started: "2021-03-03" }), "3 Mar 2021");
  assert.equal(evaluateFormula(dates, '=formatDate(started, "d MMM yyyy")', { started: "" }), "");
});

test("yearsSince counts whole years to today, the next one only from its day", (context) => {
  let day = "2026-03-02";
  useDaySource(() => day);
  context.after(() => useDaySource(() => null));
  const years = (started) => evaluateFormula({ started: "string" }, "=yearsSince(started)", { started });
  assert.equal(years("2021-03-03"), 4n, "the day before its fifth anniversary");
  day = "2026-03-03";
  assert.equal(years("2021-03-03"), 5n, "on it");
  assert.deepEqual([years(""), years("2027-01-01")], [0n, 0n], "none, or one still to come");
});

test("two of a record's fields, arithmetic over its numbers and a simple calculated field compare in the database (D-140)", () => {
  const stock = { item: "string", quantity: "double", reorder: "double", price: "double", value: "double", label: "string" };
  const calculated = { value: "=price * quantity", label: '=item + " (" + string(quantity) + ")"' };
  const sqlOf = (where) => {
    const plan = compileWhere({ ...stock, state: {}, params: {} }, where, { calculated });
    const query = knex("records").where((builder) => applyPlan(builder, plan, { variables: { state: {}, params: {} }, values: { state: {}, params: {} } }, (field) => `records.${field}`, knex));
    const { sql: text, bindings } = query.toSQL().toNative();
    return { text: text.replace(/^select \* from "records" where /u, "").replace(/^\((.*)\)$/su, "$1"), bindings };
  };
  assert.equal(sqlOf("=quantity <= reorder").text, '"records"."quantity" <= "records"."reorder"');
  const arithmetic = sqlOf("=price * quantity > 100.0");
  assert.equal(arithmetic.text, '("records"."price" * "records"."quantity") > $1');
  assert.deepEqual(arithmetic.bindings, [100]);
  assert.equal(sqlOf("=value >= 50.0").text, '("records"."price" * "records"."quantity") >= $1', "a calculated field stands in by its formula");
  assert.equal(sqlOf("=quantity / reorder < 1.0").text, '("records"."quantity" / nullif("records"."reorder", 0)) < $1', "never divides by zero");
  assert.equal(sqlOf("=2.0 * reorder > quantity").text, '($1::double precision * "records"."reorder") > "records"."quantity"');
  // A public app's visitor must be able to read every field a comparison works out from, a calculated one's too.
  assert.deepEqual(planFields(compileWhere({ ...stock, state: {}, params: {} }, "=value > quantity", { calculated })).sort(), ["price", "quantity", "quantity"].sort());
  assert.throws(() => compileWhere({ ...stock, state: {}, params: {} }, '=label == "x"', { calculated }), { message: '"label == "x"" can\'t be turned into a database query' }, "text worked out isn't");
  assert.throws(() => compileWhere({ ...stock, state: {}, params: {} }, '=item + "s" == "pens"', { calculated }), { message: '"item + "s" == "pens"" can\'t be turned into a database query' });
});
