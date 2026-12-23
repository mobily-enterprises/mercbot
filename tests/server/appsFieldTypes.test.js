import assert from "node:assert/strict";
import test from "node:test";
import knexLib from "knex";
import { checkApp } from "../../packages/apps/src/shared/check.js";
import { celSchema, evaluateFormula, formulaValue, showValue } from "../../packages/apps/src/shared/formulas.js";
import { compileWhere } from "../../packages/apps/src/shared/where.js";
import { applyPlan } from "../../packages/apps/src/server/sqlPlan.js";
import { cleanRecord, TAG_MAX, TAGS_MAX } from "../../packages/apps/src/server/validate.js";

// The field types shared tables need (D-130): a person in the home, tags, a web address, long notes and a date and
// time. Each value is checked by type before anything is written (validate.js); tags are filtered with CEL's own
// `"x" in tags`, which becomes SQL; a member's screens read who they are as `me`.
const table = {
  label: "Tasks",
  fields: [
    { id: "f_owner", key: "owner", label: "Owner", type: "person" },
    { id: "f_site", key: "site", label: "Site", type: "url" },
    { id: "f_notes", key: "notes", label: "Notes", type: "longtext" },
    { id: "f_tags", key: "tags", label: "Tags", type: "tags" },
    { id: "f_kind", key: "kind", label: "Kind", type: "tags", options: { choices: ["Home", "Work"] } },
    { id: "f_due", key: "due", label: "Due", type: "datetime" }
  ]
};
const refused = (input, code) => assert.throws(() => cleanRecord(table, input), (error) => error.code === code, JSON.stringify(input));

// The query builder a where's plan is applied to; nothing connects.
const knex = knexLib({ client: "pg" });
/**
 * The SQL and its values that a where's formula over `variables` becomes, on records whose fields are kept in `slots`
 * (AnyAPI's), with `given` the variables and values a screen hands its query.
 */
const sqlOf = (variables, slots, given = { variables: {}, values: {} }) => (where) => knex("records")
  .where((builder) => applyPlan(builder, compileWhere(variables, where), given, (field) => `records.${slots[field]}`, knex))
  .toSQL().toNative();
/** A record with each of `types`' fields empty, as a formula reads it. */
const emptyRecord = (types) => Object.fromEntries(Object.entries(types).map(([key, type]) => [key, formulaValue({ type }, null)]));

test("each new type keeps a good value as it should be stored, and refuses a bad one by its own code", () => {
  assert.deepEqual(cleanRecord(table, {
    owner: { id: "12", label: "Ana" },
    site: " https://example.com/page ",
    notes: "x".repeat(15000),
    tags: " urgent, home ,urgent,, ",
    kind: ["Work"],
    due: "2026-11-24T09:30:00+01:00"
  }), {
    f_owner: "12",
    f_site: "https://example.com/page",
    f_notes: "x".repeat(15000),
    f_tags: ["urgent", "home"],
    f_kind: ["Work"],
    f_due: "2026-11-24T08:30:00.000Z"
  });
  assert.deepEqual(cleanRecord(table, { tags: [], due: "" }), { f_tags: null, f_due: null }, "empty is nothing");
  refused({ owner: "Ana" }, "apps_value_person_invalid");
  refused({ site: "example.com" }, "apps_value_url_invalid");
  refused({ site: "javascript:alert(1)" }, "apps_value_url_invalid");
  refused({ notes: "x".repeat(20001) }, "apps_value_too_long");
  refused({ tags: Array.from({ length: TAGS_MAX + 1 }, (_, at) => `t${at}`) }, "apps_value_tags_too_many");
  refused({ tags: ["x".repeat(TAG_MAX + 1)] }, "apps_value_tag_too_long");
  refused({ kind: ["Play"] }, "apps_value_tag_unknown");
  refused({ due: "2026-11-24 09:30" }, "apps_value_datetime_invalid");
  refused({ due: "2026-02-30T09:30:00Z" }, "apps_value_datetime_invalid");
});

test("tags are filtered with CEL's own list test, which becomes one jsonb_exists per tag", () => {
  const variables = { tags: "list<string>", state: { tag: "string" }, params: {} };
  const sql = (where, state) => {
    const plan = compileWhere(variables, where);
    const query = knex("records").where((builder) => applyPlan(builder, plan, { variables: { state: variables.state, params: {} }, values: { state, params: {} } }, (field) => `records.${field}`, knex));
    return query.toSQL().toNative();
  };
  assert.deepEqual(sql('="urgent" in tags', {}), { sql: 'select * from "records" where (jsonb_exists("records"."tags"::jsonb, $1))', bindings: ["urgent"] });
  assert.deepEqual(sql('="a" in tags || state.tag in tags', { tag: "b" }), {
    sql: 'select * from "records" where (((jsonb_exists("records"."tags"::jsonb, $1)) or (jsonb_exists("records"."tags"::jsonb, $2))))',
    bindings: ["a", "b"]
  });
  assert.deepEqual(sql('=state.tag in tags', { tag: "" }), { sql: 'select * from "records" where (false)', bindings: [] }, "no tag chosen matches nothing");
});

test("an empty field is \"\" in formulas: == \"\" finds no value, != \"\" a value, and a date and time's is only ever null", () => {
  // AnyAPI's slots: a link in a string slot, a date and time in a date slot.
  const sql = sqlOf({ parent: "string", due: "string", state: {}, params: {} }, { parent: "string_3", due: "date_2" });
  assert.deepEqual(sql('=parent == ""'), { sql: 'select * from "records" where (("records"."string_3" is null or "records"."string_3" = $1))', bindings: [""] });
  assert.deepEqual(sql('=parent != ""'), { sql: 'select * from "records" where (("records"."string_3" is not null and "records"."string_3" <> $1))', bindings: [""] });
  assert.deepEqual(sql('=due == ""'), { sql: 'select * from "records" where (("records"."date_2" is null))', bindings: [] });
  assert.deepEqual(sql('=due != "" && due < "2026-01-01T00:00:00Z"'), {
    sql: 'select * from "records" where ((("records"."date_2" is not null)) and ("records"."date_2" < $1))',
    bindings: ["2026-01-01T00:00:00Z"]
  });
});

test("a filter asks only what its field's slot can answer: a number's or a yes/no's empty is null, and only a list holds a tag", () => {
  const variables = { hours: "double", done: "bool", title: "string", tags: "list<string>", state: {}, params: {} };
  // A number's slot is a double and a yes/no's a boolean: neither can be compared with "", which PostgreSQL refuses.
  const sql = sqlOf(variables, { hours: "number_2", done: "boolean_1", title: "string_1", tags: "json_1" });
  assert.deepEqual(sql('=hours == ""'), { sql: 'select * from "records" where (("records"."number_2" is null))', bindings: [] });
  assert.deepEqual(sql('=done != ""'), { sql: 'select * from "records" where (("records"."boolean_1" is not null))', bindings: [] });
  // An empty yes/no reads as No, as formulas read it: asking for No finds it, asking for Yes doesn't.
  const no = { sql: 'select * from "records" where (("records"."boolean_1" is null or "records"."boolean_1" = $1))', bindings: [false] };
  assert.deepEqual([sql("=done != true"), sql("=done == false")], [no, no]);
  assert.deepEqual(sql("=done == true"), { sql: 'select * from "records" where ("records"."boolean_1" = $1)', bindings: [true] });
  // `"x" in title` would cast a text to JSON in the database; a text field holds no tags, so it's no database query.
  assert.throws(() => compileWhere(variables, '="urgent" in title'), { message: '""urgent" in title" can\'t be turned into a database query' });
  assert.deepEqual(sql('="urgent" in tags'), { sql: 'select * from "records" where (jsonb_exists("records"."json_1"::jsonb, $1))', bindings: ["urgent"] });
});

test("!= finds an empty field as formulas read it: \"\" or 0 differs from any other value, and not from itself", () => {
  const variables = { status: "string", hours: "double", done: "bool", contact: "string", state: { pick: "string" }, params: {} };
  const values = { state: { pick: "" }, params: {} };
  const sql = sqlOf(variables, { status: "string_1", hours: "number_2", done: "boolean_1", contact: "string_3" }, { variables, values });
  // What the same formula says of a record with every field empty, as scripts' tests and watches work it out.
  const empty = emptyRecord({ status: "text", hours: "number", done: "yesno", contact: "link" });
  const ofEmpty = (where) => evaluateFormula(variables, where, { ...values, ...empty });

  // A record with no status shows as New or Pending: `status != "Resolved"` keeps it, as the formula does.
  assert.deepEqual(sql('=status != "Resolved"'), { sql: 'select * from "records" where (("records"."string_1" <> $1 or "records"."string_1" is null))', bindings: ["Resolved"] });
  assert.equal(ofEmpty('=status != "Resolved"'), true);
  assert.deepEqual(sql('=status.lowerAscii() != "resolved"').sql, 'select * from "records" where ((lower("records"."string_1") <> lower($1) or lower("records"."string_1") is null))');
  assert.deepEqual(sql('="Resolved" != status').sql, 'select * from "records" where (("records"."string_1" <> $1 or "records"."string_1" is null))');
  assert.deepEqual(sql("=hours != 3.0"), { sql: 'select * from "records" where (("records"."number_2" <> $1 or "records"."number_2" is null))', bindings: [3] });
  assert.equal(ofEmpty("=hours != 3.0"), true);
  // A link, held in an indexed text slot (anyapi.js fieldStorage), reads as "" when empty: a record linked to nobody
  // differs from any record's id.
  assert.deepEqual(sql('=contact != "12"'), { sql: 'select * from "records" where (("records"."string_3" <> $1 or "records"."string_3" is null))', bindings: ["12"] });
  assert.equal(ofEmpty('=contact != "12"'), true);
  // An empty field reads as the empty value itself ("" read from a value, 0, No), which it doesn't differ from.
  assert.deepEqual(sql("=status != state.pick"), { sql: 'select * from "records" where ("records"."string_1" <> $1)', bindings: [""] });
  assert.equal(ofEmpty("=status != state.pick"), false);
  assert.deepEqual(sql("=hours != 0.0"), { sql: 'select * from "records" where ("records"."number_2" <> $1)', bindings: [0] });
  assert.equal(ofEmpty("=hours != 0.0"), false);
  assert.deepEqual(sql("=done != false"), { sql: 'select * from "records" where ("records"."boolean_1" <> $1)', bindings: [false] });
  assert.equal(ofEmpty("=done != false"), false);
  // Written as not equal, the same.
  assert.deepEqual(sql('=!(status == "Resolved")'), sql('=status != "Resolved"'));
  assert.equal(ofEmpty('=!(status == "Resolved")'), true);
  assert.deepEqual(sql('=!(status != "Resolved")').sql, 'select * from "records" where ("records"."string_1" = $1)');
  assert.equal(ofEmpty('=!(status != "Resolved")'), false);
});

// An ordering comparison (<, <=, >, >=) leaves an empty field out (D-205, amended): SQL compares null with nothing, and
// a formula reads an empty field as neither before nor after anything, though it is 0 or "" to arithmetic and ==, so
// "due before" lists, scripts' tests and watches agree that an undated record isn't due.
test("an order comparison leaves an empty field out, in formulas as in SQL", () => {
  const variables = { hours: "double", due: "string", params: {} };
  const native = sqlOf(variables, { hours: "number_2", due: "date_1" }, { variables, values: { params: {} } });
  const sql = (where) => native(where).sql;
  const empty = emptyRecord({ hours: "number", due: "date" });
  const ofEmpty = (where) => evaluateFormula(variables, where, { params: {}, ...empty });
  const where = (text) => `select * from "records" where ${text}`;

  assert.equal(ofEmpty("=hours < 5.0"), false);
  assert.equal(sql("=hours < 5.0"), where('("records"."number_2" < $1)'));
  assert.equal(ofEmpty("=hours >= 0.0"), false);
  assert.equal(ofEmpty("=5.0 > hours"), false);
  assert.equal(ofEmpty('=due < "2026-12-01"'), false);
  assert.equal(sql('=due < "2026-12-01"'), where('("records"."date_1" < $1)'));
  assert.equal(ofEmpty('="2026-12-01" > due'), false);
  // As a screen's or a watch's row reads it, too.
  assert.equal(evaluateFormula({ row: { hours: "double", due: "string" } }, '=row.hours <= 5.0 || row.due <= "2026-12-01"', { row: empty }), false);
  // A filled field compares as ever, a 0 typed in included; and an empty one is still 0 to arithmetic and ==.
  assert.equal(evaluateFormula(variables, "=hours < 5.0", { params: {}, hours: formulaValue({ type: "number" }, 0), due: "" }), true);
  assert.equal(evaluateFormula(variables, '=due < "2026-12-01"', { params: {}, hours: 0, due: formulaValue({ type: "date" }, "2026-11-30") }), true);
  assert.equal(ofEmpty("=hours == 0.0 && hours + 2.0 == 2.0"), true);
});

test("a 0 typed as -0 is a 0, never an empty field: it compares as any 0 does", () => {
  const table = { id: "t", key: "timesheets", label: "Timesheets", fields: [
    { id: "f_h", key: "hours", label: "Hours", type: "number", options: {} },
    { id: "f_a", key: "amount", label: "Amount", type: "money", options: {} }
  ] };
  const cleaned = cleanRecord(table, { hours: "-0", amount: -0 });
  assert.ok(Object.is(cleaned.f_h, 0) && Object.is(cleaned.f_a, 0), `${Object.is(cleaned.f_h, -0)} ${Object.is(cleaned.f_a, -0)}`);
  const variables = { hours: "double", params: {} };
  assert.equal(evaluateFormula(variables, "=hours < 5.0", { params: {}, hours: formulaValue({ type: "number" }, -0) }), true);
});

test("a negated in, contains, comparison or tag finds an empty field as formulas read it", () => {
  const variables = { status: "string", hours: "double", due: "string", tags: "list<string>", params: {} };
  const native = sqlOf(variables, { status: "string_1", hours: "number_2", due: "date_1", tags: "json_1" }, { variables, values: { params: {} } });
  const sql = (where) => native(where).sql;
  // What the same formula says of a record with every field empty ("", 0, no tags), as scripts' tests and watches work it out.
  const empty = emptyRecord({ status: "text", hours: "number", due: "date", tags: "tags" });
  const ofEmpty = (where) => evaluateFormula(variables, where, { params: {}, ...empty });
  const where = (text) => `select * from "records" where ${text}`;

  // "" isn't in the list, and contains no "x", so the formula keeps the empty record: so does the query.
  assert.equal(ofEmpty('=!(status in ["New", "Open"])'), true);
  assert.equal(sql('=!(status in ["New", "Open"])'), where('((not ("records"."string_1" in ($1, $2)) or "records"."string_1" is null))'));
  assert.equal(ofEmpty("=!(hours in [1.0, 2.0])"), true);
  assert.equal(sql("=!(hours in [1.0, 2.0])"), where('((not ("records"."number_2" in ($1, $2)) or "records"."number_2" is null))'));
  assert.equal(ofEmpty('=!status.contains("x")'), true);
  assert.equal(sql('=!status.contains("x")'), where('((not ("records"."string_1" like $1) or "records"."string_1" is null))'));
  assert.equal(ofEmpty('=!status.startsWith("x")'), true);
  assert.equal(sql('=!status.startsWith("x")'), where('((not ("records"."string_1" like $1) or "records"."string_1" is null))'));
  assert.equal(ofEmpty('=!("urgent" in tags)'), true);
  assert.equal(sql('=!("urgent" in tags)'), where('((not (jsonb_exists("records"."json_1"::jsonb, $1)) or "records"."json_1" is null))'));
  // An empty field is neither before nor after anything (D-205, amended), so a negated order comparison keeps it.
  assert.equal(ofEmpty("=!(hours > 5.0)"), true);
  assert.equal(sql("=!(hours > 5.0)"), where('((not ("records"."number_2" > $1) or "records"."number_2" is null))'));
  assert.equal(ofEmpty("=!(hours <= -1.0)"), true);
  assert.equal(sql("=!(hours <= -1.0)"), where('((not ("records"."number_2" <= $1) or "records"."number_2" is null))'));
  assert.equal(ofEmpty('=!(due >= "2026-12-01")'), true);
  assert.equal(sql('=!(due >= "2026-12-01")'), where('((not ("records"."date_1" >= $1) or "records"."date_1" is null))'));
  // Where the empty value itself matches ("" in the list, contains ""), the formula drops it, and so does the query.
  assert.equal(ofEmpty('=!(status in ["", "Open"])'), false);
  assert.equal(sql('=!(status in ["", "Open"])'), where('(not ("records"."string_1" in ($1, $2)))'));
  assert.equal(ofEmpty("=!(hours in [0.0, 2.0])"), false);
  assert.equal(sql("=!(hours in [0.0, 2.0])"), where('(not ("records"."number_2" in ($1, $2)))'));
  assert.equal(ofEmpty('=!status.contains("")'), false);
  assert.equal(sql('=!status.contains("")'), where('(not ("records"."string_1" like $1))'));
  assert.equal(ofEmpty("=!(hours < 5.0)"), true);
  assert.equal(sql("=!(hours < 5.0)"), where('((not ("records"."number_2" < $1) or "records"."number_2" is null))'));
  assert.equal(ofEmpty('=!(due < "2026-12-01")'), true);
  assert.equal(sql('=!(due < "2026-12-01")'), where('((not ("records"."date_1" < $1) or "records"."date_1" is null))'));
  // A negated and or or is each part negated, so each finds the empty field as the formula does.
  assert.equal(ofEmpty('=!(status == "A" || hours > 3.0)'), true);
  assert.equal(sql('=!(status == "A" || hours > 3.0)'), where('((("records"."string_1" <> $1 or "records"."string_1" is null)) and ((not ("records"."number_2" > $2) or "records"."number_2" is null)))'));
  assert.equal(ofEmpty('=!(status in ["", "A"] && hours < 3.0)'), true);
  assert.equal(sql('=!(status in ["", "A"] && hours < 3.0)'), where('(((not ("records"."string_1" in ($1, $2))) or ((not ("records"."number_2" < $3) or "records"."number_2" is null))))'));
  assert.equal(ofEmpty('=!(status in ["", "A"] && status.contains(""))'), false);
  assert.equal(ofEmpty('=!!(status == "A")'), false);
  assert.equal(sql('=!!(status == "A")'), sql('=status == "A"'));
});

test("only a \"\" written in the formula finds empty fields: an empty value it reads (a visitor not signed in) finds none", () => {
  const variables = { owner: "string", visitor: { signedIn: "bool", email: "string" }, me: { id: "string", name: "string" }, params: { id: "string" } };
  const values = { visitor: { signedIn: false, email: "" }, me: { id: "", name: "" }, params: { id: "" } };
  const sql = (where) => knex("records")
    .where((builder) => applyPlan(builder, compileWhere(variables, where), { variables, values }, () => "records.string_3", knex))
    .toSQL().toNative();
  // A visitor rule "their own rows" must never give someone signed out every row nobody owns.
  for (const where of ["=owner == visitor.email", "=visitor.email == owner", "=owner == me.id", "=owner == params.id"]) {
    const query = sql(where);
    assert.doesNotMatch(query.sql, /is null/u, `${where}: ${query.sql}`);
    assert.deepEqual(query.bindings, [""], where);
  }
  assert.deepEqual(sql("=owner == ''"), { sql: 'select * from "records" where (("records"."string_3" is null or "records"."string_3" = $1))', bindings: [""] }, "a \"\" in single quotes is written in the formula too");
});

test("a member's screens read who they are as me; a public screen reads its visitor instead", () => {
  const field = (id, key, type) => ({ id, key, label: key, type, options: {} });
  const tables = [{ id: "t_tasks", key: "tasks", label: "Tasks", obsolete: false, fields: [field("f_title", "title", "text"), field("f_owner", "owner", "person")] }];
  const definition = (open) => ({
    home: "list",
    screens: {
      list: {
        ...(open ? { public: true } : {}),
        data: { mine: { from: "tasks", where: "=owner == me.id" } },
        content: [{ type: "text", value: "=me.name" }]
      }
    }
  });
  assert.deepEqual(checkApp(definition(false), tables), [], "a member's screen may read me");
  assert.deepEqual(checkApp(definition(true), tables).filter((error) => /\bme\b/u.test(error.message)), [
    { path: "screens.list.data.mine.where", message: "Unknown variable: me" },
    { path: "screens.list.content[0].value", message: "Unknown variable: me" }
  ], "a public screen has no me");
});

test("formulas see a person as their id and tags as a list; screens show names, tags and times", (context) => {
  const owner = table.fields[0];
  const tags = table.fields[3];
  const due = table.fields[5];
  assert.deepEqual(celSchema({ fields: table.fields }), { id: "string", owner: "string", site: "string", notes: "string", tags: "list<string>", kind: "list<string>", due: "string" });
  assert.equal(formulaValue(owner, { id: "12", label: "Ana" }), "12");
  assert.deepEqual(formulaValue(tags, null), []);
  assert.deepEqual(formulaValue(tags, ["a"]), ["a"]);
  assert.equal(showValue(owner, { id: "12", label: "Ana" }), "Ana");
  assert.equal(showValue(tags, ["a", "b"]), "a, b");
  // A moment shows in the reader's own time zone: this process's, here Sydney's, where 08:30 UTC is 19:30.
  const zone = process.env.TZ;
  context.after(() => {
    if (zone === undefined) delete process.env.TZ;
    else process.env.TZ = zone;
  });
  process.env.TZ = "Australia/Sydney";
  assert.equal(showValue(due, "2026-11-24T08:30:00.000Z"), "24 Nov 2026, 19:30", "in the reader's zone");
});

test("a number shows without the noise of its arithmetic, at most 10 significant digits after its whole part", () => {
  const number = { key: "n", label: "N", type: "number", options: {} };
  assert.equal(showValue(number, 0.1 + 0.2), "0.3", "0.30000000000000004 is 0.3");
  assert.equal(showValue(number, 1.1 * 3), "3.3");
  assert.equal(showValue(number, 2 / 3), "0.6666666667");
  assert.equal(showValue(number, 1234.5), "1234.5", "a number as it was typed stays so");
  assert.equal(showValue(number, 98765432109876), "98765432109876", "a whole number keeps every digit");
  assert.equal(showValue(number, -0.1 - 0.2), "-0.3");
});

test("a moment shows in the time zone it is given, such as the home's in a document", () => {
  const due = { key: "due", label: "Due", type: "datetime", options: {} };
  assert.equal(showValue(due, "2026-12-03T22:30:00.000Z", { timeZone: "Australia/Sydney" }), "4 Dec 2026, 09:30");
  assert.equal(showValue(due, "2026-12-03T22:30:00.000Z", { timeZone: "America/New_York" }), "3 Dec 2026, 17:30");
});

test("formulas see a file or picture by its name, and screens show its name", () => {
  const value = { path: "/files/db/tables/graphics/5/picture/poster.png", name: "poster.png", size: 9, type: "image/png" };
  for (const type of ["file", "image"]) {
    const field = { key: "f", label: "F", type, options: {} };
    assert.equal(formulaValue(field, value), "poster.png", type);
    assert.equal(formulaValue(field, null), "", type);
    assert.equal(showValue(field, value), "poster.png", type);
    assert.equal(showValue(field, {}), "—", type);
  }
});

test("an import skips a file or picture column, which holds a file's name: files go onto records by upload only", async () => {
  const { fromSheet } = await import("../../packages/apps/src/server/sheetInput.js");
  const table = { fields: [{ id: "f1", key: "title", label: "Title", type: "text" }, { id: "f2", key: "picture", label: "Picture", type: "image" }, { id: "f3", key: "source", label: "Source", type: "file" }] };
  assert.deepEqual(fromSheet(table, { f1: "Poster", f2: "poster.png", f3: "poster.psd" }, new Map()), { f1: "Poster" });
});

// An empty number reads as 0 in formulas, as an empty yes/no reads as No: asking for 0 finds it too, in SQL as in the
// formula. A field is never null in a formula, so a where comparing one with null is refused, for screens (the save
// check's types) and for scripts' and bots' wheres (compileWhere), with what to write instead.
test("== 0.0 finds an empty number as formulas read it, and a comparison with null is refused", () => {
  const variables = { hours: "double", status: "string", params: {} };
  const sql = sqlOf(variables, { hours: "number_2", status: "string_1" }, { variables, values: { params: {} } });
  const ofEmpty = (where) => evaluateFormula(variables, where, { params: {}, hours: formulaValue({ type: "number" }, null), status: "" });

  assert.equal(ofEmpty("=hours == 0.0"), true);
  assert.deepEqual(sql("=hours == 0.0"), { sql: 'select * from "records" where (("records"."number_2" is null or "records"."number_2" = $1))', bindings: [0] });
  assert.deepEqual(sql("=0.0 == hours"), sql("=hours == 0.0"));
  assert.equal(ofEmpty("=!(hours != 0.0)"), true);
  assert.deepEqual(sql("=!(hours != 0.0)"), sql("=hours == 0.0"));
  // Any other number leaves an empty one out, as the formula does.
  assert.equal(ofEmpty("=hours == 3.0"), false);
  assert.deepEqual(sql("=hours == 3.0"), { sql: 'select * from "records" where ("records"."number_2" = $1)', bindings: [3] });

  for (const where of ["=hours == null", "=status != null", "=null == hours"]) {
    assert.throws(() => compileWhere(variables, where), { message: `"${where.slice(1)}": a field is never null: compare with "", 0.0 or false, as an empty one reads` }, where);
  }
  const tables = [{ id: "t1", key: "items", label: "Items", fields: [{ id: "f1", key: "name", type: "text", label: "Name" }, { id: "f2", key: "hours", type: "number", label: "Hours" }] }];
  const screen = (where) => ({ home: "main", screens: { main: { data: { all: { from: "items", where } }, content: [{ type: "table", rows: "=data.all", columns: [{ label: "Name", value: "=row.name" }], empty: "No items yet: add one." }] } } });
  assert.deepEqual(checkApp(screen("=hours == null"), tables).map((problem) => problem.message), [
    "no such overload: double == null",
    '"hours == null": a field is never null: compare with "", 0.0 or false, as an empty one reads'
  ]);
});

// A money cell's comma is only thousands grouping ("1,250.50"): a decimal comma ("12,50", "1.250,50") or commas that
// group nothing ("1,2,3") are refused in words, never read as an amount 100 times another; a minus before or after the
// currency sign is a negative amount.
test("a sheet's money cell takes a comma only as thousands grouping, and a minus either side of its sign", async () => {
  const { fromSheet } = await import("../../packages/apps/src/server/sheetInput.js");
  const table = { fields: [{ id: "m", key: "amount", type: "money", label: "Amount", options: {} }] };
  const read = (cell) => {
    try {
      return fromSheet(table, { m: cell }).m;
    } catch (error) {
      return error.code;
    }
  };
  assert.deepEqual(["12,50", "1.250,50", "1,2,3", "1,250.50", "12.50", "-$12.50", "$-12.50"].map(read),
    ["apps_value_amount_invalid", "apps_value_amount_invalid", "apps_value_amount_invalid", 125050, 1250, -1250, -1250]);
});
