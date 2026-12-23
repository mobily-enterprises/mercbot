import assert from "node:assert/strict";
import test from "node:test";
import { CATALOG, catalogTablesUsed } from "../../packages/apps/src/server/tableCatalog.js";
import { __testables } from "../../packages/apps/src/server/templates.js";
import { buttonPairs as buttonPairsOf, dateWordFormulas, linkedCopies, pageLoops, toneFormulas } from "../support/appBodges.mjs";

// The ready-made apps use the platform's parts for the jobs Builders used to improvise (D-334): no named formula
// mapping a choice's values to tones or colours (the choice's looks), none putting a date in words or bands by hand
// (dateWords, dateBand), no buttons side by side setting one choice field (its moves), no CSS boxing a text in padding,
// a background, a margin or a border (a callout or a code part), no rule copying a field of a linked record onto the
// record (a lookup), and no source script reading a table page by page (the screen's own query, with roll-ups and
// lookups). Each finding names the template, where it is, the bodge and the part to use. The detectors are tried first on
// small cases of each, those they must find and those they must leave alone; all but the CSS one are shared with the
// Builder evals' judges (tests/support/appBodges.mjs).
const { TEMPLATES } = __testables;

// ---- Buttons side by side setting one choice field ----

/** A template's tables, its own and the shared ones it uses, each as its key and its fields. */
function tablesOf(template) {
  const shared = [...catalogTablesUsed(template)].map((key) => CATALOG.get(key)).filter(Boolean);
  const own = (template.tables || []).filter((table) => !shared.some((entry) => entry.key === table.key));
  return [...shared, ...own].map((table) => ({ key: table.key, fields: table.fields || [] }));
}

/** Buttons side by side setting one choice field (appBodges.mjs), on a template's definition and its tables. */
const buttonPairs = (template) => buttonPairsOf(template.definition, tablesOf(template));

// ---- CSS boxing a text ----

// The declarations that draw a box: what a callout or a code part draws.
const BOX = /^(?:padding|margin|background|border)(?:-[\w-]+)?$/u;

/** Each class name a text part of the definition wears (`"class": "hero card"`). */
function textClasses(definition) {
  const names = new Set();
  const walk = (node) => {
    if (Array.isArray(node)) return node.forEach(walk);
    if (!node || typeof node !== "object") return undefined;
    if (node.type === "text" && typeof node.class === "string") node.class.split(/\s+/u).filter(Boolean).forEach((name) => names.add(name));
    return Object.values(node).forEach(walk);
  };
  walk(definition?.screens);
  return names;
}

/** An app's `style` rules that give a text part's class padding, a background, a margin or a border. */
function boxedText(definition) {
  const style = typeof definition?.style === "string" ? definition.style.replace(/\/\*[\s\S]*?\*\//gu, "") : "";
  const texts = textClasses(definition);
  return [...style.matchAll(/([^{}]+)\{([^}]*)\}/gu)].flatMap(([, selector, body]) => {
    const declared = body.split(";").map((line) => line.split(":")[0].trim().toLowerCase()).filter(Boolean);
    const boxing = declared.filter((property) => BOX.test(property));
    const classes = [...new Set([...selector.matchAll(/\.x-([a-z0-9-]+)/gu)].map((match) => match[1]))].filter((name) => texts.has(name));
    if (!boxing.length || !classes.length) return [];
    const code = /monospace|white-space\s*:\s*pre(?![\w-])/iu.test(body);
    return [{
      where: `style ${selector.trim()}`,
      bodge: `gives the text ${classes.map((name) => `.x-${name}`).join(", ")} ${boxing.join(", ")}`,
      use: code ? "a code part" : "a callout"
    }];
  });
}

/** Every bodge in a template, each as "<where>: <bodge>; use <part>". */
function bodgesOf(template) {
  const { definition = {}, scripts = [] } = template;
  return [
    ...toneFormulas(definition.formulas),
    ...dateWordFormulas(definition.formulas),
    ...buttonPairs(template),
    ...boxedText(definition),
    ...linkedCopies(scripts),
    ...pageLoops(scripts)
  ].map(({ where, bodge, use }) => `${where}: ${bodge}; use ${use}`);
}

// ---- The detectors, tried on small cases ----

const formulaOf = (params, formula) => ({ params, formula });

test("a named formula giving a choice's tone or colour by its words is found", () => {
  const formulas = {
    status_tone: formulaOf(["status"], '=status == "Done" ? "success" : (status == "Late" ? "danger" : "neutral")'),
    kind_colour: formulaOf(["kind"], '=kind == "Needs" ? "blue" : "grey"'),
    many: formulaOf(["status"], '=status in ["Cancelled", "No show"] ? "danger" : "primary"')
  };
  assert.deepEqual(toneFormulas(formulas).map((found) => found.where), ["formulas.status_tone", "formulas.kind_colour", "formulas.many"]);
});

test("a named formula of a date's tone, of words, or giving a tone only for an empty value is left alone", () => {
  const formulas = {
    due_tone: formulaOf(["d"], '=d == "" ? "neutral" : daysBetween(d, today()) > 0 ? "danger" : "primary"'),
    status_of: formulaOf(["status"], '=status == "" ? "Requested" : status'),
    over: formulaOf(["spent", "limit"], '=spent > limit ? "danger" : "success"'),
    label: formulaOf(["kind"], '=kind == "Needs" ? "Must have" : "Nice to have"')
  };
  assert.deepEqual(toneFormulas(formulas), []);
});

test("a named formula saying a date in words or bands by hand is found, with the part for each", () => {
  const formulas = {
    due_words: formulaOf(["d"], '=d == "" ? "No date" : daysBetween(today(), d) == 0 ? "Today" : "In " + string(daysBetween(today(), d)) + " days"'),
    due_group: formulaOf(["d"], '=daysBetween(d, today()) > 0 ? "Overdue" : daysBetween(today(), d) <= 7 ? "This week" : "Later"'),
    when_group: formulaOf(["d"], '=d == "" ? "Some day" : daysBetween(today(), d) < 0 ? "Already past" : "Later"')
  };
  assert.deepEqual(dateWordFormulas(formulas).map((found) => [found.where, found.use]), [
    ["formulas.due_words", "dateWords(date)"],
    ["formulas.due_group", "dateBand(date)"],
    ["formulas.when_group", "dateBand(date)"]
  ]);
});

test("a named formula of dates that says no words of a date's distance, or an age, is left alone", () => {
  const formulas = {
    next_after: formulaOf(["months"], '=months > 0.0 ? addMonths(today(), int(months)) : ""'),
    late: formulaOf(["status", "t"], '=(status == "Queued" || status == "Typed in") && t != "" && daysBetween(t, today()) > 0'),
    due_tone: formulaOf(["d"], '=d == "" ? "neutral" : daysBetween(d, today()) > 0 ? "danger" : "primary"'),
    ago: formulaOf(["d"], '=formatDate(d, "d MMM yyyy") + " later"'),
    age: formulaOf(["born"], '=yearsSince(born) >= 1 ? string(yearsSince(born)) + " years old" : string(daysBetween(born, today())) + " days old"')
  };
  assert.deepEqual(dateWordFormulas(formulas), []);
});

/** A template of one table, `tasks`, whose `status` is a choice and `done` a yes/no, with one screen of `content`. */
const oneScreen = (content, data = {}) => ({
  key: "fixture",
  tables: [{ key: "tasks", fields: [{ key: "title", type: "text" }, { key: "status", type: "choice", choices: ["To do", "Doing", "Done"] }, { key: "done", type: "boolean" }] }],
  definition: { home: "main", screens: { main: { data, content } } }
});
const setting = (label, set, record = "=data.task") => ({ type: "button", label, do: [{ update: { record, set } }] });

test("buttons side by side each setting one choice field to fixed words are found, with a notice and a date, in a menu too", () => {
  const finish = { ...setting("Finish", { status: "Done", done_on: "=today()" }), showIf: '=row.status == "Doing"' };
  const bar = oneScreen([setting("Start", { status: "Doing" }), { ...finish, do: [...finish.do, { notify: "Done" }] }], { task: { record: "tasks", id: "=params.id" } });
  assert.deepEqual(buttonPairs(bar).map((found) => [found.where, found.bodge]), [["screens.main.content", "buttons side by side set status to Doing, Done"]]);
  const menu = oneScreen([{ type: "records", from: "tasks", trailing: { menu: [setting("Start", { status: "Doing" }, "=row"), setting("Finish", { status: "Done" }, "=row")] } }]);
  assert.deepEqual(buttonPairs(menu).map((found) => [found.where, found.bodge]), [["screens.main.content[0].trailing.menu", "buttons side by side set status to Doing, Done"]]);
});

test("one such button, one setting it twice in its steps, a yes/no's pair or a choice set by a formula is left alone", () => {
  const data = { task: { record: "tasks", id: "=params.id" } };
  assert.deepEqual(buttonPairs(oneScreen([setting("Finish", { status: "Done" })], data)), []);
  const again = { type: "button", label: "Start again", do: [{ update: { record: "=data.task", set: { status: "Done" } } }, { update: { record: "=data.task", set: { status: "To do" } } }] };
  assert.deepEqual(buttonPairs(oneScreen([again], data)), []);
  assert.deepEqual(buttonPairs(oneScreen([setting("Done", { done: true }), setting("Not done", { done: false })], data)), []);
  assert.deepEqual(buttonPairs(oneScreen([setting("Next", { status: "=next(row.status)" }), setting("Finish", { status: "=\"Done\"" })], data)), []);
});

const styled = (style, parts) => ({ style, screens: { main: { content: parts } } });

test("CSS giving a text's class padding, a background, a margin or a border is found, monospace as a code part", () => {
  const definition = styled(
    ".x-lesson > span { padding: 16px; background: rgb(var(--v-theme-surface-variant)); }\n.x-example > span { font: 13px ui-monospace, monospace; border-radius: 12px; }",
    [{ type: "text", value: "Read", class: "lesson" }, { type: "text", value: "x = 1", class: "example wide" }]
  );
  assert.deepEqual(boxedText(definition).map((found) => [found.where, found.use]), [
    ["style .x-lesson > span", "a callout"],
    ["style .x-example > span", "a code part"]
  ]);
});

test("CSS colouring a text, or boxing a part that isn't a text, is left alone", () => {
  const definition = styled(
    "/* a hint's colour { padding: 4px } */\n.x-hint > span { color: rgb(var(--v-theme-on-surface-variant)); }\n.x-code textarea { padding: 8px; font-family: monospace; }",
    [{ type: "text", value: "Tip", class: "hint" }, { type: "form", class: "code", fields: [] }]
  );
  assert.deepEqual(boxedText(definition), []);
});

const ruleOf = (code, kind = "rule") => [{ key: "copy", kind, code }];

test("a rule setting a field straight from a record it reads by a link is found, in a set object or set.<field>", () => {
  const object = 'async function main(input) { const product = await records.get("products", String(input.record.product)); return { set: { price: product ? Number(product.price) : 0 } }; }';
  assert.deepEqual(linkedCopies(ruleOf(object)).map((found) => found.bodge), ["copies product.price onto price"]);
  const assigned = 'async function main(input) { const set = {}; const [channel] = await records.list("channels", { where: "=id == params.id", params: { id: input.record.channel }, limit: 1 }); set.brand = channel && channel.brand ? String(channel.brand) : null; return { set }; }';
  assert.deepEqual(linkedCopies(ruleOf(assigned)).map((found) => found.bodge), ["copies channel.brand onto brand"]);
});

test("a rule working a value out from a linked record, a rule of the record's own fields, or a job copying, is left alone", () => {
  const worked = 'async function main(input) { const course = await records.get("courses", input.record.course); return { set: { expires_on: addMonths(input.record.done_on, course.months) } }; }';
  const own = 'function main(input) { const line = input.record || {}; return { set: { amount: Math.round(Number(line.quantity || 0) * Number(line.unit_price || 0)) } }; }';
  const sum = 'async function main(input) { const product = await records.get("products", input.record.product); return { set: { amount: input.record.quantity * product.price } }; }';
  const job = 'async function main(input) { const product = await records.get("products", input.id); return { set: { price: product.price } }; }';
  assert.deepEqual([...linkedCopies(ruleOf(worked)), ...linkedCopies(ruleOf(own)), ...linkedCopies(ruleOf(sum)), ...linkedCopies(ruleOf(job, "job"))], []);
});

test("a source script reading records.list a page at a time in a loop is found", () => {
  const code = 'async function main() { const rows = []; for (let page = 1; ; page += 1) { const some = await records.list("kids", { sort: "name", limit: 100, page }); rows.push(...some); if (some.length < 100) return rows; } }';
  assert.deepEqual(pageLoops(ruleOf(code, "source")).map((found) => found.where), ["scripts.copy"]);
});

test("a source script reading one page, or a job paging through every record, is left alone", () => {
  const one = 'async function main() { const rows = await records.list("kids", { limit: 100, page: 1 }); for (const row of rows) row.name = String(row.name); return rows; }';
  const words = 'async function main() { const said = "read records.list(x, { page }) in a loop"; for (const word of said.split(" ")) {} return []; }';
  const job = 'async function main() { for (let page = 1; ; page += 1) { const some = await records.list("kids", { limit: 100, page }); if (some.length < 100) return {}; } }';
  assert.deepEqual([...pageLoops(ruleOf(one, "source")), ...pageLoops(ruleOf(words, "source")), ...pageLoops(ruleOf(job, "job"))], []);
});

// ---- The ready-made apps ----

// What the platform has no part for yet, each found where it is and kept for the reason given: an allowance names its
// template, the finding's place and its bodge exactly, so the same bodge anywhere else, or another there, is still found.
const ALLOWED = [
  // A person's own progress through a course or their habits, read for that person across a table they share: a screen's
  // query reads a table, and a roll-up adds up everyone's, so no query or roll-up says one person's (D-145).
  ["habits", "scripts.today_habits", "reads records.list page by page for a screen"],
  ["learn_to_program", "scripts.my_courses", "reads records.list page by page for a screen"],
  ["learn_to_program", "scripts.up_next", "reads records.list page by page for a screen"],
  ["study", "scripts.my_courses", "reads records.list page by page for a screen"],
  ["study", "scripts.up_next", "reads records.list page by page for a screen"],
  // A shop's route through its aisles and what's wanted from each shop, worked out across four tables at once.
  ["shopping_list", "scripts.to_buy", "reads records.list page by page for a screen"],
  ["shopping_list", "scripts.shop_run", "reads records.list page by page for a screen"],
  ["shopping_list", "scripts.shop_route", "reads records.list page by page for a screen"],
  ["shopping_list", "scripts.list_rows", "reads records.list page by page for a screen"],
  // Each category's spending this month against its limit: a roll-up is stored, so none adds up a month that moves on.
  ["budget", "scripts.month_categories", "reads records.list page by page for a screen"],
  // Today's events with the calendar each is in, read back through the calendars' links, which point at the events.
  ["calendar", "scripts.events_shown", "reads records.list page by page for a screen"],
  // A channel's week (this one or next, from the home's Monday) against its posts a week, with the days still free: a
  // roll-up is stored, so none counts a week that moves on, and the free days are read from every post in it.
  ["content_calendar", "scripts.channel_week", "reads records.list page by page for a screen"],
  // What's due is on no screen: it's the publishing bot's tool, every due post read whole with its channel's and its
  // kind's way in, so there is no screen query to page it.
  ["content_calendar", "scripts.due_now", "reads records.list page by page for a screen"],
  // A post's brand, kind and family copied from its channel, so its lists filter and group by them and its bots read
  // them: a lookup can't be filtered, sorted or grouped yet (shared/lookups.js), nor show a link (the brand).
  ["content_calendar", "scripts.publishing_post_checks", "copies channel.brand onto brand"],
  ["content_calendar", "scripts.publishing_post_checks", "copies kind.name onto kind"],
  ["content_calendar", "scripts.publishing_post_checks", "copies kind.family onto family"],
  // A post's Typed in and Failed are the publishing bot's results (publish_result), and its rule sends any changed approved
  // post back to Draft: as moves, the gate would need those steps listed, and a record's bar would offer people every
  // one of them, as a move can't be kept to scripts. So Approve and Mark as posted stay its two buttons.
  ["content_calendar", "screens.post.content[0].actions", "buttons side by side set status to Queued, Posted"],
  // Approve makes a repeating chore's next one and Mark as not done takes it away again; the table's repeat would start
  // the next one Done, as the chore was before it was approved. The status's moves keep the chore's way at the gate.
  ["chores", "screens.chore.content[0].actions", "buttons side by side set status to Done, Approved, To do"],
  // Confirm opens the event's sign-ups and Cancel event closes them, on the home's shared events.
  ["event_signups", "screens.event.content[0].actions", "buttons side by side set status to Confirmed, Cancelled"],
  // Rewrite gives the lesson's writer its new title, goal and request, and Put away goes back to the unit: a lesson's
  // status is its writer's (the app's jobs), never a step a person makes on its page.
  ["study", "screens.lesson.content[4].content[1].buttons", "buttons side by side set status to Writing, Put away"]
];
const allowed = (key, line) => ALLOWED.some(([template, where, bodge]) => template === key && line.startsWith(`${where}: ${bodge};`));

test("no ready-made app improvises a part the platform has: each bodge is named with its template and the part to use", () => {
  assert.equal(TEMPLATES.length, 60);
  const all = [...TEMPLATES].sort((a, b) => a.key.localeCompare(b.key)).map((template) => [template.key, bodgesOf(template)]);
  // Every allowance is still needed: one whose bodge is gone goes too.
  const unused = ALLOWED.filter(([template, where, bodge]) => !all.some(([key, lines]) => key === template && lines.some((line) => line.startsWith(`${where}: ${bodge};`))));
  assert.deepEqual(unused, []);
  const found = all.map(([key, bodges]) => [key, bodges.filter((line) => !allowed(key, line))]).filter(([, bodges]) => bodges.length);
  const count = found.reduce((sum, [, bodges]) => sum + bodges.length, 0);
  const said = found.map(([key, bodges]) => `${key} (${bodges.length}):\n${bodges.map((line) => `  ${line}`).join("\n")}`).join("\n");
  assert.equal(count, 0, `${count} bodges in ${found.length} ready-made apps:\n${said}`);
});
