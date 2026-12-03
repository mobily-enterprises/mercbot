import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { GUIDE_LIMIT, appGuide } from "../../packages/apps/src/shared/appGuide.js";

// The app guide (D-147): everything about an app in plain labelled text, written by Mercbot the same way for every app
// from the app itself (no AI, no clock), so its bot knows it fully from the cached start of its prompt.

const template = (key) => JSON.parse(readFileSync(new URL(`../../packages/apps/templates/${key}.json`, import.meta.url), "utf8"));

/** A template's tables as the registry hands them out (ids, labels, options), its personal ones with their Whose. */
function registryTables({ tables }) {
  return tables.map((table) => ({
    id: `t_${table.key}`,
    key: table.key,
    label: table.label || table.key.replace(/_/gu, " "),
    obsolete: false,
    fields: [...(table.personal ? [{ key: "whose", type: "person", label: "Whose", owner: true }] : []), ...table.fields].map(({ key, label, type, target, rollup, owner, ...options }) => ({
      id: `f_${table.key}_${key}`,
      key,
      label,
      type,
      obsolete: false,
      options: {
        ...options,
        ...(target ? { target: `t_${target}` } : {}),
        ...(owner ? { owner: true } : {}),
        ...(rollup ? { rollup: { ...rollup, from: `t_${rollup.from}`, link: `f_${rollup.from}_${rollup.link}`, ...(rollup.field ? { field: `f_${rollup.from}_${rollup.field}` } : {}) } } : {})
      }
    }))
  }));
}

const guideOf = (key, change = (definition) => definition) => {
  const app = template(key);
  return appGuide({ name: app.name, description: app.description, definition: change(app.definition), tables: registryTables(app), scripts: app.scripts || [] });
};

test("Learn to program's guide names its screens, what each reads, its buttons and forms, its tables and fields, and its scripts", () => {
  const lines = guideOf("learn_to_program").split("\n");
  for (const line of [
    "# The app guide of \"Learn to program\"",
    "It opens on Courses (screen learn).",
    "Its navigation (a bottom bar on a phone, a rail wider): Courses (learn), Make an LLM (llm).",
    "### lesson (screen lesson)",
    "Opened with: id, mine",
    "- attempts: records of prog attempts (prog_attempts), where =lesson == params.id, sorted by -at, at most 1",
    "- mine: one record of prog progress (prog_progress) (the one =params.mine)",
    "- form on =data.mine: Your code (code)",
    "  - button Check my answer: runs the script check",
    "  - in its ⋮ menu, button Next lesson: runs the script open (shown when =data.mine.done)",
    "  - tapping an item opens the screen course with {\"id\":\"=row.id\"}",
    "### prog progress (prog_progress), each person's own: everyone sees and changes only their own records",
    "- Whose (whose): person, whose record it is: each person sees only their own",
    "- Lesson (lesson): link, required, links to prog lessons (prog_lessons)",
    "- Status (status): choice, one of Writing, Fixing, New, Problem, Put away",
    "- Questions (questions): number, roll-up: the count of prog questions (prog_questions) by lesson",
    "- check (action, a button runs it): Runs the person's code with the lesson's tests on the computer, keeps the attempt, celebrates a pass, and has the bot explain a failure in plain words.",
    "- write_lessons (job, when prog_lessons records change (any), if =row.status == \"Writing\" && \"status\" in changed): Has the app's bot write each new lesson: its explanation, quiz, and an exercise with starting code, a solution and tests."
  ]) assert.ok(lines.includes(line), `the guide has the line: ${line}`);
});

test("the same app gives the same guide byte for byte, whatever order its definition's keys come back in", () => {
  // The database keeps an object's keys in its own order, never the order they were written in.
  const reversed = (value) => {
    if (Array.isArray(value)) return value.map(reversed);
    if (!value || typeof value !== "object") return value;
    return Object.fromEntries(Object.entries(value).reverse().map(([key, inner]) => [key, reversed(inner)]));
  };
  const first = guideOf("study");
  assert.equal(guideOf("study"), first);
  assert.equal(guideOf("study", reversed), first);
  assert.ok(first.includes("Its navigation (a bottom bar on a phone, a rail wider): Learn (learn), Books (books), Progress (progress)."), "Study's navigation, in its order");
});

test("a guide longer than its limit lists only what acts on each screen first, then is cut with a note", () => {
  const long = (definition) => ({ ...definition, screens: Object.fromEntries(Array.from({ length: 30 }, (_, at) => [`page_${String(at).padStart(2, "0")}`, { content: Array.from({ length: 30 }, () => ({ type: "text", value: "A long paragraph. ".repeat(20) })) }])), home: "page_00" });
  const shortened = guideOf("todos", long);
  assert.ok(shortened.length <= GUIDE_LIMIT, `${shortened.length} characters`);
  assert.ok(shortened.includes("(The screens are shortened: only what acts on them is listed, as the whole guide is long.)"));
  assert.ok(!shortened.includes("A long paragraph."), "the screens' texts go first");
  const huge = (definition) => ({ ...definition, home: "page_000", screens: Object.fromEntries(Array.from({ length: 400 }, (_, at) => [`page_${String(at).padStart(3, "0")}`, { content: [{ type: "button", label: "Go on ".repeat(20), do: [{ go: { screen: "page_000" } }] }] }])) });
  const cut = guideOf("todos", huge);
  assert.equal(cut.length, GUIDE_LIMIT);
  assert.ok(cut.endsWith("\n(The rest of this guide is left out: it's longer than Mercbot keeps.)"));
});

// A checkbox's tick that only sets its done field is unticked by the platform (D-173): the guide says so, so the app's bot
// knows unticking works without the definition saying it.
test("a checkbox whose tick only sets its done field says unticking puts that field back", () => {
  const withTick = (definition) => {
    const [screenKey] = Object.keys(definition.screens);
    const screen = definition.screens[screenKey];
    return {
      ...definition,
      screens: {
        ...definition.screens,
        [screenKey]: { ...screen, content: [{ type: "list", rows: "=data.all", title: "=row.title", empty: "None.", leading: { checkbox: { checked: "=row.done", do: [{ update: { record: "=row", set: { done: true } } }] } } }, ...screen.content] }
      }
    };
  };
  const guide = guideOf("todos", withTick);
  assert.ok(guide.includes("its checkbox, ticked when =row.done: ticking it changes =row (done); unticking it changes =row (done)"), guide);
});

// The guide is one text for everyone who talks to the app's bot (D-147), so a private table (D-138) is never described
// in it: one the app doesn't name is left out, and one it names is listed by its name only, with no fields, choices or
// formulas, and a roll-up adding one up says what it adds up, not which of its fields.
test("a guide leaves out private tables its app doesn't name and lists only the names of those it does", () => {
  const field = (table, key, label, type, options = {}) => ({ id: `f_${table}_${key}`, key, label, type, obsolete: false, options });
  const tables = [
    {
      id: "t_staff", key: "staff", label: "Staff", obsolete: false,
      fields: [
        field("staff", "name", "Name", "text"),
        field("staff", "review", "Review", "link", { target: "t_reviews_private" }),
        field("staff", "paid", "Paid", "number", { rollup: { measure: "sum", from: "t_pay_private", link: "f_pay_private_staff", field: "f_pay_private_salary" } })
      ]
    },
    {
      id: "t_pay_private", key: "pay_private", label: "Pay", obsolete: false, access: { read: "managers", change: "managers" },
      fields: [
        field("pay_private", "staff", "Staff", "link", { target: "t_staff" }),
        field("pay_private", "salary", "Salary", "number"),
        field("pay_private", "band", "Band", "choice", { choices: ["Junior", "Senior"] }),
        field("pay_private", "bonus", "Bonus", "number", { formula: "=salary * 0.1" })
      ]
    },
    {
      id: "t_reviews_private", key: "reviews_private", label: "Reviews", obsolete: false, access: { read: "people", change: "people", people: ["7"] },
      fields: [field("reviews_private", "notes", "Notes", "longtext")]
    }
  ];
  const definition = { home: "main", screens: { main: { data: { staff: { from: "staff" }, pay: { from: "pay_private" } }, content: [{ type: "text", value: "Staff" }] } } };
  const guide = appGuide({ name: "Staff", definition, tables });
  assert.equal(guide.slice(guide.indexOf("## Tables")), [
    "## Tables",
    "",
    "### Pay (pay_private), private: only some people may see it, so its fields aren't described here",
    "",
    "### Staff (staff)",
    "- Name (name): text",
    "- Review (review): link, links to Reviews (reviews_private)",
    "- Paid (paid): number, roll-up: the sum of Pay (pay_private), a private table"
  ].join("\n"));
});
